// E4 of the core probe (M16, docs/PRUZKUM-PERIFERII.md 8): what runs while the programmer holds the core. With the startup of ch32fun (the startup of the core probes is not used here).
// One configuration per upload (-DCFG=n): DBGMCU_CR, with or without the WWDG. The loop writes its counters into the SRAM at 0x20000640 all the time (the SysTick, TIM1 at 1 kHz,
// the DMA at 1 kHz, the turns of the loop); the bench (firmware/probe_common/core_bench.sh e4) reads them when it halts the core (minichlink -kr), lets it go on (-e) a second later and reads them
// again; the wall clock of the bench goes with them. A watchdog that resets the chip during the halt shows in `starts` and the flags of RSTSCKR.
#include "ch32fun.h"
#ifndef CFG
#define CFG 0
#endif
static const uint32_t cfgs[] = { 0xffffffff, 0, 0x33, 0x3300, 0x300, 0, 0x33, 0x3300 }; /* ~0: as the programmer left it; 4 to 7 with the WWDG */
struct e4 { uint32_t magic, starts, rst[4], cfg_before, cfg_now, smp[4]; };
#define E4 ((volatile struct e4 *)0x20000640)
#define STARTED (*(volatile uint16_t *)0x08003fc0)
static uint32_t csr7c0(void) { uint32_t v; asm volatile(".option arch, +zicsr\n csrr %0, 0x7c0" : "=r"(v)); return v; }
int main(void) {
	SystemInit();
	uint32_t rst = RCC->RSTSCKR;
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1; RCC->APB1PCENR |= RCC_APB1Periph_TIM2 | RCC_APB1Periph_WWDG; RCC->APB2PCENR |= RCC_APB2Periph_TIM1;
	if (STARTED == 0xffff || E4->magic != 0x45344534u) {
		FLASH->KEYR = FLASH_KEY1; FLASH->KEYR = FLASH_KEY2; FLASH->CTLR = CR_PG_Set; STARTED = 0x5354; while (FLASH->STATR & FLASH_STATR_BSY) {} FLASH->CTLR = FLASH_CTLR_LOCK;
		E4->starts = 0; for (int i = 0; i < 4; i++) E4->rst[i] = 0; E4->magic = 0x45344534u;
	}
	E4->rst[E4->starts & 3] = rst; E4->starts++;
	RCC->RSTSCKR = RCC_RMVF; RCC->RSTSCKR = 0;
	E4->cfg_before = csr7c0();
	IWDG->CTLR = 0x5555; IWDG->PSCR = 4; IWDG->RLDR = 1000; IWDG->CTLR = 0xaaaa; IWDG->CTLR = 0xcccc; /* 0.5 s */
	if (cfgs[CFG] != 0xffffffff) asm volatile(".option arch, +zicsr\n csrw 0x7c0, %0" : : "r"(cfgs[CFG]));
	RCC->APB1PRSTR |= RCC_TIM2RST; RCC->APB1PRSTR &= ~RCC_TIM2RST; RCC->APB2PRSTR |= RCC_TIM1RST; RCC->APB2PRSTR &= ~RCC_TIM1RST;
	TIM1->PSC = 47999; TIM1->ATRLR = 0xffff; TIM1->SWEVGR = 1; TIM1->CTLR1 = 1;          /* 1 kHz */
	TIM2->PSC = 479; TIM2->ATRLR = 99; TIM2->SWEVGR = 1; TIM2->DMAINTENR = 1u << 8; TIM2->CTLR1 = 1; /* an update each ms, a DMA request each */
	static volatile uint32_t src, dst;
	DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)&dst; DMA1_Channel2->MADDR = (uint32_t)&src; DMA1_Channel2->CNTR = 0xffff;
	DMA1_Channel2->CFGR = DMA_DIR_PeripheralDST | DMA_Mode_Circular | DMA_PeripheralDataSize_Word | DMA_MemoryDataSize_Word | 1;
	if (CFG >= 4) { WWDG->CFGR = 0x1ff; WWDG->CTLR = 0xff; } /* 43 ms */
	E4->cfg_now = csr7c0();
	uint32_t n = 0;
	volatile uint32_t *m = E4->smp;
	while (1) {
		IWDG->CTLR = 0xaaaa;
		if (CFG >= 4) WWDG->CTLR = 0xff;
		m[0] = SysTick->CNT; m[1] = TIM1->CNT; m[2] = DMA1_Channel2->CNTR; m[3] = ++n;
	}
}
