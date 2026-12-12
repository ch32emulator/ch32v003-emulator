// How long does the CH32V003 take to wake from wfi, and what does the programmer change? (docs/PROGRAMATOR.md)
//
// The firmware measures itself on every boot. When no debugger has touched the debug module since power-on it cannot print, so it
// keeps the result in the last pages of the flash; a later boot with a debugger prints that COLD result and its own ATTACHED one.
#include "ch32fun.h"
#include <stdio.h>
#include <string.h>

extern uint32_t wp_seq(uint32_t delta, uint32_t busy);
extern const char wp_handler[], wp_end[];

#define STORE ((volatile uint32_t *)0x08003C00)
#define MAGIC 0x57414b34u
#define REPS 8

typedef struct { uint16_t min, max; } span_t;
typedef struct {
	uint32_t magic;
	uint32_t rstsckr, cfgr0, ctlr, sentinel, dmdata0, dmdata1, dmdata0_after_write, dbgmcu, dcsr, obr, statr, ramsum, ram[4];
	span_t t[3][2][5];      // [48 / 24 / 8 MHz][flash / SRAM][busy 2000, wfi 200, 2000, 20000, 200000 cycles]
	span_t cr0, cr1;        // 48 MHz, flash, wfi 2000 with DBGMCU_CR = 0 and 1
	uint32_t cr1_read;
} result_t;

static result_t r;

/* The standby: SysTick counts on when the clocks are not really stopped. One record per way of starting. */
typedef struct { uint32_t magic, boots, ticks, cfgr0, ctlr, rstsckr; } standby_t;
#define STANDBY(attached) ((volatile uint32_t *)(0x08003E00 + ((attached) ? 64 : 0)))
/* behind .bss and below the checked RAM: survives every reset, random after power-on */
#define BOOTS ((volatile uint32_t *)0x200003F0)
static uint32_t ram_block[32] __attribute__((aligned(4)));
static const uint32_t DELTA[5] = { 2000, 200, 2000, 20000, 200000 };

#define CSR_READ(n) ({ uint32_t v_; asm volatile(".option arch, +zicsr\ncsrr %0, " #n : "=r"(v_)); v_; })

static void clock_to(int k) {
	RCC->CFGR0 &= ~RCC_SW;                       // HSI
	while (RCC->CFGR0 & RCC_SWS) {}
	FLASH->ACTLR = FLASH_ACTLR_LATENCY_1;
	RCC->CFGR0 = (RCC->CFGR0 & ~RCC_HPRE) | (k == 2 ? RCC_HPRE_DIV3 : RCC_HPRE_DIV1);
	if (k == 0) {
		RCC->CFGR0 |= RCC_SW_PLL;
		while ((RCC->CFGR0 & RCC_SWS) != 0x08) {}
	}
}

static span_t measure(int in_ram, uint32_t delta, uint32_t busy) {
	uint32_t seq = (uint32_t)wp_seq, handler = (uint32_t)wp_handler;
	if (in_ram) {
		handler = (uint32_t)ram_block + (handler - seq);
		seq = (uint32_t)ram_block;
	}
	NVIC->VTFIDR[0] = 12;
	NVIC->VTFADDR[0] = handler | 1;
	span_t s = { 0xffff, 0 };
	for (int i = 0; i < REPS; i++) {
		uint32_t v = ((uint32_t (*)(uint32_t, uint32_t))seq)(delta + (uint32_t)i, busy);
		if (v > 0xffff) v = 0xffff;
		if (v < s.min) s.min = (uint16_t)v;
		if (v > s.max) s.max = (uint16_t)v;
	}
	NVIC->VTFADDR[0] = 0;
	return s;
}

static void store(const void *from, uint32_t size, volatile uint32_t *to) {
	FLASH->KEYR = FLASH_KEY1;
	FLASH->KEYR = FLASH_KEY2;
	FLASH->MODEKEYR = FLASH_KEY1;
	FLASH->MODEKEYR = FLASH_KEY2;
	const uint32_t *src = (const uint32_t *)from;
	for (uint32_t page = 0; page < (size + 63) / 64; page++) {
		uint32_t addr = (uint32_t)to + 64 * page;
		FLASH->CTLR = CR_PAGE_ER;
		FLASH->ADDR = addr;
		FLASH->CTLR = CR_STRT_Set | CR_PAGE_ER;
		while (FLASH->STATR & FLASH_STATR_BSY) {}
		FLASH->CTLR = CR_PAGE_PG;
		FLASH->CTLR = CR_BUF_RST | CR_PAGE_PG;
		while (FLASH->STATR & FLASH_STATR_BSY) {}
		for (int i = 0; i < 16; i++) {
			uint32_t k = 16 * page + (uint32_t)i;
			((volatile uint32_t *)addr)[i] = k < size / 4 ? src[k] : 0;
			FLASH->CTLR = CR_PAGE_PG | FLASH_CTLR_BUF_LOAD;
			while (FLASH->STATR & FLASH_STATR_BSY) {}
		}
		FLASH->ADDR = addr;
		FLASH->CTLR = CR_PAGE_PG | CR_STRT_Set;
		while (FLASH->STATR & FLASH_STATR_BSY) {}
	}
	FLASH->CTLR = FLASH_CTLR_LOCK;
}

static void print(const char *name, const result_t *p) {
	static const char *clk[3] = { "48MHz", "24MHz", "8MHz" };
	if (p->magic != MAGIC) { printf("%s none\n", name); return; }
	printf("%s rstsckr=%08lx cfgr0=%08lx ctlr=%08lx obr=%08lx statr=%08lx\n", name, p->rstsckr, p->cfgr0, p->ctlr, p->obr, p->statr);
	printf("%s sentinel=%08lx dmdata0=%08lx dmdata1=%08lx dmdata0-after-write-0x42=%08lx dbgmcu_cr=%08lx dcsr=%08lx\n", name, p->sentinel, p->dmdata0, p->dmdata1, p->dmdata0_after_write, p->dbgmcu, p->dcsr);
	printf("%s ramsum=%08lx ram=%08lx %08lx %08lx %08lx\n", name, p->ramsum, p->ram[0], p->ram[1], p->ram[2], p->ram[3]);
	for (int c = 0; c < 3; c++) for (int m = 0; m < 2; m++) {
		printf("%s %s %s busy", name, clk[c], m ? "SRAM" : "FLASH");
		for (int d = 0; d < 5; d++) printf("%s %u..%u", d == 1 ? " | wfi 200/2000/20000/200000:" : "", p->t[c][m][d].min, p->t[c][m][d].max);
		printf("\n");
	}
	printf("%s DBGMCU_CR=0: %u..%u  DBGMCU_CR=1 (reads %lx): %u..%u\n", name, p->cr0.min, p->cr0.max, p->cr1_read, p->cr1.min, p->cr1.max);
}

/* 64 ms of standby, woken by the AWU (LSI); the clocks and SysTick say whether it was one */
static void standby(int attached) {
	standby_t s = { MAGIC, BOOTS[1], 0, 0, 0, r.rstsckr };
	RCC->APB1PCENR |= RCC_APB1Periph_PWR;
	RCC->RSTSCKR |= RCC_LSION;
	while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	EXTI->EVENR |= EXTI_Line9;
	EXTI->FTENR |= EXTI_Line9;
	PWR->AWUPSC = PWR_AWU_Prescaler_128;
	PWR->AWUWR = 63;
	PWR->AWUCSR |= 1 << 1;
	PWR->CTLR |= PWR_CTLR_PDDS;
	PFIC->SCTLR |= 1 << 2;
	uint32_t before = SysTick->CNT;
	__WFE();
	s.ticks = SysTick->CNT - before;
	s.cfgr0 = RCC->CFGR0;
	s.ctlr = RCC->CTLR;
	PFIC->SCTLR &= ~(1u << 2);
	PWR->CTLR &= ~PWR_CTLR_PDDS;
	PWR->AWUCSR = 0;
	SystemInit();
	store(&s, sizeof(s), STANDBY(attached));
}

static void print_standby(const char *name, const standby_t *s) {
	if (s->magic != MAGIC) { printf("%s standby none\n", name); return; }
	printf("%s standby: boots=%lu ticks=%lu cfgr0=%08lx ctlr=%08lx\n", name, s->boots, s->ticks, s->cfgr0, s->ctlr);
}

int main(void) {
	// before SystemInit: the state the reset left
	r.rstsckr = RCC->RSTSCKR;
	r.cfgr0 = RCC->CFGR0;
	r.ctlr = RCC->CTLR;
	r.obr = FLASH->OBR;
	r.statr = FLASH->STATR;
	r.sentinel = *DMSTATUS_SENTINEL;
	r.dmdata0 = *DMDATA0;
	r.dmdata1 = *DMDATA1;
	r.dbgmcu = CSR_READ(0x7c0);
	r.dcsr = CSR_READ(0x7b0);
	const volatile uint32_t *ram = (const volatile uint32_t *)0x20000400; // behind .bss, below the stack: nobody wrote it
	for (int i = 0; i < 4; i++) r.ram[i] = ram[i];
	for (int i = 0; i < 128; i++) r.ramsum += ram[i] * (uint32_t)(i + 1);
	if (BOOTS[0] != MAGIC) { BOOTS[0] = MAGIC; BOOTS[1] = 0; }
	BOOTS[1]++;
	RCC->RSTSCKR |= RCC_RMVF;
	SystemInit();
	if (r.sentinel) { *DMDATA0 = 0x42; r.dmdata0_after_write = *DMDATA0; }

	Delay_Ms(300); // let a programmer that comes with the power settle
	memcpy(ram_block, (const void *)wp_seq, (uint32_t)wp_end - (uint32_t)wp_seq);
	SysTick->CTLR = 5;
	NVIC_EnableIRQ(SysTick_IRQn);
	for (int c = 0; c < 3; c++) {
		clock_to(c);
		for (int m = 0; m < 2; m++) for (int d = 0; d < 5; d++) r.t[c][m][d] = measure(m, DELTA[d], d == 0);
	}
	clock_to(0);
	asm volatile(".option arch, +zicsr\ncsrw 0x7c0, zero");
	r.cr0 = measure(0, 2000, 0);
	asm volatile(".option arch, +zicsr\ncsrwi 0x7c0, 1");
	r.cr1_read = CSR_READ(0x7c0);
	r.cr1 = measure(0, 2000, 0);
	asm volatile(".option arch, +zicsr\ncsrw 0x7c0, %0" :: "r"(r.dbgmcu));
	NVIC_DisableIRQ(SysTick_IRQn);
	r.magic = MAGIC;

	if (r.sentinel) store(&r, sizeof(r), STORE);                     // no debugger since power-on
	if (r.sentinel) standby(0);
	while (!DidDebuggerAttach()) {}              // it may attach without a reset
	print("COLD", (const result_t *)STORE);
	print(r.sentinel ? "COLD-LIVE" : "ATTACHED", &r);
	printf("boots since power-on: %lu\n", BOOTS[1]);
	print_standby("COLD", (const standby_t *)STANDBY(0));
	print_standby("ATTACHED (previous boot)", (const standby_t *)STANDBY(1));
	printf("wake_probe done\n");
	Delay_Ms(200);
	if (!r.sentinel) standby(1);
	for (;;) {}
}
