// RCC of the chip, first half (M16): docs/PRUZKUM-PERIFERII.md 5, groups A (registers), B (system clock), C (start-up times and frequencies).
// Output: RCCPROBE <case> <values>. A case that may stop the clock runs under the IWDG and ends with a reset, the next start prints it: run or stop and its values.
// Behind RCCPROBE.END come the marks for the clock of the computer (C5): RCCPROBE.MARK <n> each 24 000 000 cycles of the HSI.
#include "../probe_common/rcc.h"

// ------------------------------------------------------------------------------------------------ A: registers
static void regs(void) { /* RCC, SysTick, EXTEN at the first instruction */
	for (int i = 0; i < 10; i++) HS(i == 0 ? CAP->rcc[0] & ~CAL : CAP->rcc[i]);
	C('/'); SP(); HS(CAP->stk[0]); HS(CAP->stk[1]); HS(CAP->stk[3]);
	C('/'); SP(); H(CAP->exten); SP(); H(CAP->actlr);
}
static void dirty(void) {
	RCC->RSTSCKR = RCC_LSION;
	to_hsi(); RCC->CTLR = 1 | TRIM(20) | RCC_HSEBYP; RCC->CTLR |= RCC_PLLON | RCC_CSSON; RCC->INTR = 0x1d00; RCC->APB1PCENR = 0x10200801; RCC->AHBPCENR = 5; RCC->CFGR0 = 5u << 24 | 5u << 11 | DIV(1);
	EXTEN->EXTEN_CTR |= 1u << 16;
	SysTick->CMP = 0x12345678; SysTick->CNT = 0x1000; SysTick->CTLR = 0xf;
	Delay_Us(200);
}
/* CNT of the SysTick goes on from 0x1000 until the reset and keeps its value: 2 the value is above 0x3000, 1 below, 0 zero */
static void cnt(void) { id("reset.cnt"); D(CAP->stk[2] > 0x3000 && CAP->stk[2] < 0x1000000 ? 2 : CAP->stk[2] != 0); E(); }
static void p_cfgr(void) { id("val.first"); regs(); SP(); HS(CAP->rcc[0] & CAL); HS(CAP->stk[2]); E(); dirty(); }
static void p_sctlr(void) { id("reset.cfgr"); regs(); E(); cnt(); dirty(); flush(); K->done = 1; NVIC->SCTLR = 1u << 31; while (1) {} }
/* A6: RMVF: its value behind the write, then a reset with the bit written last as 1, then one without */
static uint32_t f0_, f1_;
static void p_rmvf(void) {
	id("reset.sctlr"); regs(); E(); cnt();
	RCC->RSTSCKR = RCC_RMVF; f0_ = RCC->RSTSCKR; RCC->RSTSCKR = 0; f1_ = RCC->RSTSCKR; RCC->RSTSCKR = RCC_RMVF | RCC_LSION; Delay_Us(1); uint32_t f2 = RCC->RSTSCKR;
	id("rmvf"); HS(f0_); HS(f1_); HS(f2); E();
}
static void p_rmvf2(void) { id("rmvf.reset"); HS(CAP->rcc[9]); E(); }

/* the registers of the clock are measured with SYSCLK = HSI, the programmer reads with 48 MHz: otherwise characters get lost */
static void E48(void) { to_pll(0); Delay_Ms(30); E(); flush(); }
static void hold(const char *n, volatile uint32_t *a, uint32_t can, uint32_t keep, uint32_t see) {
	static const uint32_t pat[] = { ~0u, 0, 0x55555555, 0xaaaaaaaa, 0 };
	id(cat("hold.", n));
	for (int i = 0; i < 5; i++) { *a = (pat[i] & can) | keep; HS(*a & see); }
	E48();
}
/* a byte at each address, a half word at two, each behind the value `base` */
static void narrow(const char *n, volatile uint32_t *a, uint32_t base, uint32_t v, uint32_t see) {
	id(cat("w.", n));
	for (int i = 0; i < 6; i++) { *a = base; if (i < 4) ((volatile uint8_t *)a)[i] = (uint8_t)v; else ((volatile uint16_t *)a)[i - 4] = (uint16_t)v; HS(*a & see); }
	*a = base; E48();
}
/* APB1PRSTR with all bits stops the chip: which of them? The last value is the bit */
static void p_apb1(void) { for (uint32_t b = 0; b < 32; b++) if (b != 28) { if (K->n) K->n--; put(b); RCC->APB1PRSTR = 1u << b; Delay_Us(2); RCC->APB1PRSTR = 0; } }
/* PWRRST: with the clock of the PWR and without, SYSCLK = PLL or HSI, for one cycle */
static void pwr(void) { put(1); RCC->APB1PRSTR = RCC_PWRRST; put(2); Delay_Us(2); put(3); RCC->APB1PRSTR = 0; put(4); Delay_Us(50); put(5); }
static void p_pwr1(void) { pwr(); }
static void p_pwr2(void) { RCC->APB1PCENR |= RCC_APB1Periph_PWR; pwr(); }
static void p_pwr3(void) { to_hsi(); pwr(); }
/* pulses of 1, 2, ... cycles (the store has one): the last value is the first that stops the chip */
static void p_pwr4(void) { for (int n = 0; n < 64; n++) { if (K->n) K->n--; put((uint32_t)n + 1); j_start(); j_w(&RCC->APB1PRSTR, RCC_PWRRST); j_n(n); j_w(&RCC->APB1PRSTR, 0); j_go(); Delay_Us(50); } }
#define APB1CAN ~RCC_PWRRST
/* Bits 8 to 11 stay 0 (LDOTRIM; on the larger chips all four belong to the LDO) and LKUPEN is never set by the program. Bit 15 is left out as well: once set, it stays set behind every reset
 * until the power is switched off and the bits of the amplifier cannot be written any more (found on both boards 2026-12-16). Writes by words only: a byte is copied to LDOTRIM. */
static void p_exten(void) {
	uint32_t e = EXTEN->EXTEN_CTR; put(e);
	if (e & 0x8f00) return;
	EXTEN->EXTEN_CTR = 0; put(EXTEN->EXTEN_CTR);
	EXTEN->EXTEN_CTR = ~0x8f40u; put(EXTEN->EXTEN_CTR);
	for (uint32_t i = 0; i < 4; i++) { EXTEN->EXTEN_CTR = i << 17; put(EXTEN->EXTEN_CTR); }
	EXTEN->EXTEN_CTR = 0; put(EXTEN->EXTEN_CTR);
}
static void p_hold(void) {
	id("rmvf.reset2"); HS(CAP->rcc[9]); E();
	to_hsi(); hold("ctlr", &RCC->CTLR, ~0u, 1, ~(CAL | RDYS));
	to_hsi(); hold("cfgr0", &RCC->CFGR0, ~3u, 0, ~0u);
	hold("intr", &RCC->INTR, ~0u, 0, ~0u); RCC->INTR = 0x9f0000;
	feed();
	uint32_t a1 = RCC->APB1PCENR, a2 = RCC->APB2PCENR;
	hold("apb2prstr", &RCC->APB2PRSTR, ~0u, 0, ~0u);
	hold("apb1prstr", &RCC->APB1PRSTR, APB1CAN, 0, ~0u);
	hold("ahbpcenr", &RCC->AHBPCENR, ~0u, 4, ~0u);
	hold("apb2pcenr", &RCC->APB2PCENR, ~0u, 0, ~0u); RCC->APB2PCENR = a2;
	hold("apb1pcenr", &RCC->APB1PCENR, ~0u, 0, ~0u); RCC->APB1PCENR = a1;
	hold("rstsckr", &RCC->RSTSCKR, ~1u, 0, ~0u);
	id("hole"); for (int i = 8; i < 16; i++) if (i != 9) { volatile uint32_t *a = &RCC->CTLR + i; HS(*a); *a = ~0u; HS(*a); *a = 0; } E();
	feed();
	narrow("intr", &RCC->INTR, 0, 0x1d, ~0u);
	narrow("apb2pcenr", &RCC->APB2PCENR, 0, 0x4021, ~0u); RCC->APB2PCENR = a2;
	narrow("apb1pcenr", &RCC->APB1PCENR, 0, 0x0801, ~0u); RCC->APB1PCENR = a1;
	narrow("apb2prstr", &RCC->APB2PRSTR, 0, 0x4021, ~0u);
	narrow("apb1prstr", &RCC->APB1PRSTR, 0, 0x0801, ~0u);
	narrow("rstsckr", &RCC->RSTSCKR, 0, 0x0101, ~2u); RCC->RSTSCKR = 0;
	to_hsi(); narrow("cfgr0", &RCC->CFGR0, 0, 0x0810, ~0u);
	narrow("ahbpcenr", &RCC->AHBPCENR, 4, 0x05, ~0u);
	/* the bytes have bit 0 set: HSION stays on when the byte is copied */
	to_hsi(); narrow("ctlr", &RCC->CTLR, CTLR0, 0xa1, ~(CAL | RDYS));
	to_hsi(); id("r.cfgr0"); RCC->CFGR0 = 0x05002810; for (int i = 0; i < 4; i++) HS(((volatile uint8_t *)&RCC->CFGR0)[i]); for (int i = 0; i < 2; i++) HS(((volatile uint16_t *)&RCC->CFGR0)[i]); E48();
}

/* A4: SRAMEN = 0 with the code in the flash, the registers only */
static uint32_t mem_[2];
__attribute__((noinline)) static void sram_off(uint32_t *res) {
	register uint32_t a asm("a0") = (uint32_t)mem_, b asm("a1") = 0x40021000, x asm("a2"), y asm("a3"), z asm("a4");
	asm volatile("li a5, 1\n sw a5, 0x14(a1)\n lw a2, 0(a0)\n li a5, 0x77\n sw a5, 4(a0)\n lw a3, 4(a0)\n li a5, 5\n sw a5, 0x14(a1)\n lw a4, 4(a0)" : "=r"(x), "=r"(y), "=r"(z), "+r"(a), "+r"(b) : : "a5", "memory");
	res[0] = x; res[1] = y; res[2] = z;
}
static void p_sram(void) { uint32_t v[3]; mem_[0] = 0x1234; mem_[1] = 0x55; sram_off(v); put(v[0]); put(v[1]); put(v[2]); put(RCC->AHBPCENR); }
static volatile uint8_t tick_;
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->CTLR &= ~2u; SysTick->SR = 0; tick_ = 1; }
/* TIM2 asks for a word each 100 us for 2 ms, DMA channel 2. m: 1 SRAMEN = 0, 2 the core sleeps (wfi), 4 it sleeps with wfe, 8 the source is the flash, 16 from the timer into the SRAM.
 * The transfers when the core is awake again, 100 us later, the updates of the timer (TIM1 counts them). */
static const uint32_t word_ = 0x1234;
static uint16_t to_[2];
static void p_sleep(void) {
	static const uint8_t ms[] = { 0, 1, 2, 3, 4, 10, 18 };
	NVIC_EnableIRQ(SysTick_IRQn);
	for (unsigned i = 0; i < sizeof(ms); i++) {
		int m = ms[i];
		timers_reset(); mem_[0] = 0x1234;
		TIM1->SMCFGR = 1 << 4 | 7; TIM1->CTLR1 = 1; /* ITR1 = TIM2 TRGO */
		RCC->AHBPCENR = 5; DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)(m & 16 ? (volatile void *)&TIM2->ATRLR : (volatile void *)&TIM2->CH4CVR); DMA1_Channel2->MADDR = (uint32_t)(m & 16 ? (const void *)to_ : m & 8 ? (const void *)&word_ : (const void *)mem_);
		DMA1_Channel2->CNTR = 1000; DMA1_Channel2->CFGR = m & 16 ? 0x501 : 0x511;
		TIM2->PSC = 47; TIM2->ATRLR = 99; TIM2->CTLR2 = 2 << 4; TIM2->SWEVGR = 1; TIM2->DMAINTENR = TIM_UDE; TIM1->CNT = 0; TIM2->CTLR1 = 1;
		RCC->AHBPCENR = m & 1 ? 1 : 5; tick_ = 0;
		SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 98000; SysTick->CTLR |= 2;
		if (m & 4) { NVIC->SCTLR |= 1 << 5 | 1 << 3; asm volatile("wfi\n nop\n wfi"); NVIC->SCTLR &= ~(1u << 3); } else if (m & 30) asm volatile("wfi");
		while (!tick_) {}
		uint32_t n = DMA1_Channel2->CNTR; RCC->AHBPCENR = 5; Delay_Us(100); uint32_t n2 = DMA1_Channel2->CNTR; DMA1_Channel2->CFGR = 0; put((1000 - n) << 16 | (1000 - n2) << 8 | TIM1->CNT);
	}
}

// ------------------------------------------------------------------------------------------------ B: the system clock
/* B1: cycles of HCLK in the same time for the 16 codes of HPRE: 128 periods of the LSI on TIM1, behind that the auto-wakeup (EXTI line 9) for the codes whose HCLK is too slow for TIM1 */
static uint32_t awu(void) {
	uint32_t t = 0;
	EXTI->INTFR = 0x200;
	for (int i = 0; i < 2; i++) { while (!(EXTI->INTFR & 0x200)) {} uint32_t n = SysTick->CNT; EXTI->INTFR = 0x200; t = n - t; }
	return t;
}
static void divs(const char *n, uint32_t (*f)(void), int from, int to) {
	uint32_t x[16]; flush();
	for (int d = from - 1; d < to; d++) { int i = d < from ? 0 : d; RCC->CFGR0 = DIV(i) | SW(2); f(); x[i] = f(); RCC->CFGR0 = SW(2); feed(); if (d < from) x[from - 1] = x[0]; }
	Delay_Ms(200); C('\n'); E(); flush(); Delay_Ms(200); id(n); /* at a low HCLK the programmer repeats what it read before: a line of its own */
	for (int i = from; i < to; i++) { uint32_t b = x[from - 1], r_ = (b + x[i] / 2) / x[i], e = b > r_ * x[i] ? b - r_ * x[i] : r_ * x[i] - b; D((int)r_); if (e > b / 25) { C('~'); D((int)(b / (x[i] / 100 + 1))); } SP(); }
	E();
}
static uint32_t lsi16(void) { return lsi_cyc(16); }
static void p_hpre(void) {
	lsi_on(); divs("hpre.lsi", lsi16, 1, 13);
	RCC->APB1PCENR |= RCC_APB1Periph_PWR; EXTI->INTENR = EXTI->RTENR = 0x200; PWR->AWUWR = 63; PWR->AWUPSC = 6; PWR->AWUCSR = 2; /* 64 counts of 4 kHz */
	divs("val.hpre.awu", awu, 12, 16);
}
/* B2: CFGR0 10:8 against TIM1, TIM2, SysTick */
static void p_ppre(void) {
	TIM1->ATRLR = TIM2->ATRLR = 0xffff; TIM1->CTLR1 = TIM2->CTLR1 = 1;
	id("ppre");
	for (uint32_t p = 0; p < 8; p++) {
		uint16_t a[3], b[3], c_[3];
		RCC->CFGR0 = (RCC->CFGR0 & ~0x700u) | p << 8; Delay_Us(10);
		for (int i = 0; i < 3; i++) { a[i] = (uint16_t)TIM1->CNT; b[i] = (uint16_t)TIM2->CNT; c_[i] = (uint16_t)SysTick->CNT; for (volatile int w = 0; w < 100; w++) {} }
		uint16_t s = (uint16_t)(c_[2] - c_[1]); D((int16_t)(a[2] - a[1] - s)); C('/'); D((int16_t)(b[2] - b[1] - s)); SP();
	}
	RCC->CFGR0 = SW(2); E();
}
/* B3: SW to a source that is not ready. Each time the changes of (PLLRDY HSERDY HSIRDY SWS) with their times */
static void sw_early(uint32_t len) { /* PLLON and SW = 2 right behind each other */
	to_hsi(); Delay_Us(50); ref_now(); RCC->CTLR = CTLR0 | RCC_PLLON; RCC->CFGR0 = SW(2); watch(len); put(0xee); put(rel()); put(RCC->CFGR0);
}
static void p_early(void) { lsi_on(); sw_early(24000); }
static void p_never(void) { /* the PLL is off for 1 ms, then it is switched on */
	lsi_on(); to_hsi(); Delay_Us(50); ref_now(); RCC->CFGR0 = SW(2); watch(24000); put(0xee); put(rel()); RCC->CTLR = CTLR0 | RCC_PLLON; watch(24000); put(0xee); put(rel()); put(RCC->CFGR0);
}
static void p_back(void) { /* SW = 2 without a PLL, then SW = 0, then the PLL */
	lsi_on(); to_hsi(); Delay_Us(50); ref_now(); RCC->CFGR0 = SW(2); Delay_Us(50); put(RCC->CFGR0); RCC->CFGR0 = 0; put(RCC->CFGR0); RCC->CTLR = CTLR0 | RCC_PLLON; watch(24000); put(0xee); put(rel()); put(RCC->CFGR0);
}
static void p_sw1(void) { /* the HSE is off, then on without a clock */
	lsi_on(); to_hsi(); Delay_Us(50); ref_now(); RCC->CFGR0 = SW(1); watch(2400); put(0xee); put(rel()); RCC->CTLR = CTLR0 | RCC_HSEON; watch(24000); put(0xee); put(rel()); put(RCC->CFGR0); RCC->CFGR0 = 0; put(RCC->CFGR0); put(rel());
}
static void p_sw3(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); RCC->CFGR0 = SW(3); watch(2400); put(0xee); put(rel()); put(RCC->CFGR0); RCC->CFGR0 = 0; put(RCC->CFGR0); put(rel()); }
static void p_sw3pll(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); to_pll(0); put(rel()); RCC->CFGR0 = SW(3); watch(2400); put(0xee); put(rel()); put(RCC->CFGR0); }

/* B5, B6: the source that runs the chip is switched off */
static void off(uint32_t ctlr) { RCC->CTLR = ctlr; put(RCC->CTLR & ~CAL); watch(4800); put(RCC->CTLR & ~CAL); put(rel()); }
static void p_hsioff(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); off(TRIM(16)); }
static void p_hsioff_pll(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); to_pll(0); put(rel()); off(TRIM(16) | RCC_PLLON); }
static void p_hsioff_pllon(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); RCC->CTLR = CTLR0 | RCC_PLLON; Delay_Us(500); off(TRIM(16) | RCC_PLLON); }
static void p_plloff(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); to_pll(0); put(rel()); off(CTLR0); }
static void p_pllsrc(void) { /* the PLL is on, but SYSCLK is the HSI */
	lsi_on(); to_hsi(); Delay_Us(50); ref_now(); RCC->CTLR = CTLR0 | RCC_PLLON; Delay_Us(500); put(RCC->CTLR & ~CAL); RCC->CFGR0 = 1u << 16; put(RCC->CFGR0); put(RCC->CTLR & ~CAL); watch(2400); RCC->CFGR0 = 0; put(RCC->CFGR0); watch(24000); put(0xee);
	RCC->CFGR0 = 1u << 16; RCC->CFGR0 = 1u << 16 | SW(2); watch(2400); put(0xee); put(rel()); put(RCC->CFGR0);
}
static void p_pllsrc_pll(void) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); to_pll(0); put(rel()); RCC->CFGR0 = 1u << 16 | SW(2); put(RCC->CFGR0); watch(2400); put(0xee); put(rel()); put(RCC->CFGR0); }

/* B4: SWS k cycles behind SW, the PLL runs, HCLK 24 MHz on both sides */
static uint32_t sw_;
static void s_sw(void) { if ((sw_ & 3) == 2) { RCC->CFGR0 = 0; RCC->CTLR = CTLR0 | RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {} } else to_pll(1); Delay_Us(2); }
static void p_sw(void) { j_w(&RCC->CFGR0, sw_); }
/* cycles of HCLK in 8192 periods of the LSI while the program writes x and y to CFGR0 in turns, 100 cycles between: what is lost per pair, in ns */
RAMFN static uint32_t pairs(uint32_t x, uint32_t y, uint32_t *cyc) {
	uint32_t n = 0, e = 0, t = 0;
	while (e < 1026) {
		RCC->CFGR0 = x; for (int i = 0; i < 12; i++) asm volatile("nop");
		RCC->CFGR0 = y; for (int i = 0; i < 12; i++) asm volatile("nop");
		n++;
		if (TIM1->INTFR & 2) { TIM1->INTFR = (uint16_t)~2; if (e++ == 1) { t = SysTick->CNT; n = 0; } }
	}
	*cyc = SysTick->CNT - t;
	return n;
}
static void lost(const char *what, uint32_t x, uint32_t y, uint32_t ref) {
	uint32_t c0, c1, c2; to_pll(1); feed();
	pairs(ref, ref, &c0); feed(); uint32_t n = pairs(x, y, &c1); feed(); pairs(ref, ref, &c2); feed();
	id(what); int lost_ = (int)((c0 + c2) / 2 - c1); /* cycles of 41.67 ns */
	D(lost_ * 125 / 3 * 10 / (int)n); C('/'); D((int)n); E(); /* tenths of ns */
}
static void p_cost(void) {
	lsi_on();
	setup_ = s_sw; sw_ = DIV(1) | SW(2); trace("sw.up.sws", p_sw, &RCC->CFGR0, 2, 3, 12); sw_ = 0; trace("sw.down.sws", p_sw, &RCC->CFGR0, 2, 3, 12);
	lost("val.sw.cost.pair", DIV(1) | SW(2), SW(0), DIV(1) | SW(2));
	lost("val.sw.cost.pair2", DIV(1) | SW(2), SW(0), DIV(1) | SW(2));
	lost("val.sw.cost.hpre", DIV(1) | SW(2), DIV(8) | SW(2), DIV(1) | SW(2));
}
/* B7: HPRE while TIM2 counts and SysTick count HCLK: CNT of both k cycles behind the write; h: without a write, from / to the divider 1 and others */
static uint32_t from_, to2_;
static void s_hpre(void) { timers_reset(); TIM2->ATRLR = 0xffff; RCC->CFGR0 = from_; Delay_Us(1); }
static void p_hpre2(void) { j_w(&SysTick->CTLR, 0); j_w(&SysTick->CNT, 0); j_w(&SysTick->CTLR, 5); j_w(&TIM2->CTLR1, 1); j_n(9); if (to2_ != ~0u) j_w(&RCC->CFGR0, to2_); else j_n(1); }
static void twice(const char *n) { for (int i = 0; i < 2; i++) { setup_ = s_hpre; trace(nm(n, i), p_hpre2, i ? (volatile void *)&SysTick->CNT : (volatile void *)&TIM2->CNT, 0, 0xff, 12); } RCC->CFGR0 = SW(2); Delay_Us(2); }
static void p_change(void) {
	from_ = SW(2); to2_ = ~0u; twice("div.none.");
	from_ = SW(2); to2_ = DIV(1) | SW(2); twice("div.1-2.");
	from_ = DIV(1) | SW(2); to2_ = SW(2); twice("div.2-1.");
	from_ = SW(2); to2_ = DIV(2) | SW(2); twice("div.1-3.");
	from_ = DIV(10) | SW(2); to2_ = DIV(9) | SW(2); twice("div.8-4.");
}

// ------------------------------------------------------------------------------------------------ C: start-up times, frequencies
static uint32_t pll_up(void) { uint32_t t = until(&RCC->CTLR, (RCC->CTLR & ~(CAL | RDYS)) | RCC_PLLON, &RCC->CTLR, RCC_PLLRDY, RCC_PLLRDY, 2000000); RCC->CTLR &= ~RCC_PLLON; return t; }
static void plls(const char *n, uint32_t ctlr, uint32_t cfgr, int us) { RCC->CTLR = ctlr; RCC->CFGR0 = cfgr; Delay_Us(200); id(n); for (int i = 0; i < 32; i++) { if (us) Delay_Us(us); ts_[i] = pll_up(); } stat(32); E(); RCC->CFGR0 = 0; RCC->CTLR = CTLR0; feed(); }
static void p_pll(void) {
	uint32_t c0 = until(&RCC->CTLR, CTLR0 | RCC_PLLON, &RCC->CTLR, RCC_PLLRDY, RCC_PLLRDY, 2000000); /* main switched it on already: SystemInit */
	to_hsi(); Delay_Us(100); (void)c0;
	plls("val.pll.hsi", CTLR0, 0, 100);
	plls("val.pll.hsi3", CTLR0, DIV(2), 100);      /* HCLK 8 MHz */
	plls("val.pll.trim0", 1, 0, 100);
	plls("val.pll.trim31", 1 | TRIM(31), 0, 100);
	plls("val.pll.ms", CTLR0, 0, 3000);
	plls("val.pll.now", CTLR0, 0, 0);             /* on again at once */
}
/* HCLK behind the switch to a PLL that was just started: cycles of the first periods of the LSI, the mean of 64 times; the last value: a PLL that has been running */
RAMFN static void periods(uint32_t *s, int n) {
	uint16_t l = 0;
	for (int k = -1; k < n; k++) { while (!(TIM1->INTFR & 2)) {} uint16_t v = (uint16_t)TIM1->CH1CVR; if (k >= 0) s[k] += (uint16_t)(v - l); l = v; }
}
static void p_settle(void) {
	lsi_on(); TIM1->CHCTLR1 = 1; uint32_t s[9] = { 0, 0, 0, 0, 0, 0, 0, 0, 0 };
	for (int i = 0; i < 64; i++) { to_hsi(); Delay_Us(100 + 3 * i); RCC->CTLR = CTLR0 | RCC_PLLON; RCC->CFGR0 = SW(2); (void)TIM1->CH1CVR; periods(s, 8); Delay_Ms(1); (void)TIM1->CH1CVR; periods(s + 8, 1); feed(); }
	id("val.pll.settle"); for (int k = 0; k < 9; k++) DS(s[k] / 64); E();
}
static uint32_t lsi_up(void) { uint32_t t = until(&RCC->RSTSCKR, RCC_LSION, &RCC->RSTSCKR, RCC_LSIRDY, RCC_LSIRDY, 2000000); RCC->RSTSCKR = 0; return t; }
static void p_lsi(void) { /* no watchdog here: it keeps the LSI on */
	to_hsi();
	id("val.lsi.on"); for (int i = 0; i < 32; i++) { Delay_Ms(1); ts_[i] = lsi_up(); } stat(32); E();
	/* off: how long LSIRDY stays */
	id("val.lsi.off"); for (int i = 0; i < 32; i++) { RCC->RSTSCKR = RCC_LSION; Delay_Us(400 + 7 * i); ts_[i] = until(&RCC->RSTSCKR, 0, &RCC->RSTSCKR, RCC_LSIRDY, 0, 200000); } stat(32); E();
	/* off and on again n us later: LSIRDY then, and how long it takes until it is 1 */
	for (int n = 0; n < 50; n = n ? n * 2 : 5) { RCC->RSTSCKR = RCC_LSION; Delay_Us(500); RCC->RSTSCKR = 0; if (n) Delay_Us(n); uint32_t f = RCC->RSTSCKR; uint32_t t = until(&RCC->RSTSCKR, RCC_LSION, &RCC->RSTSCKR, RCC_LSIRDY, RCC_LSIRDY, 200000); id(nm("val.lsi.again.", n)); HS(f); DS(t); Delay_Us(100); HS(RCC->RSTSCKR); E(); }
}
static void s_pllon(void) { RCC->CTLR = CTLR0 | RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {} Delay_Us(5); }
static void s_plloff(void) { RCC->CTLR = CTLR0; Delay_Us(20); }
static void p_pllon(void) { j_w(&RCC->CTLR, CTLR0 | RCC_PLLON); }
static void p_plloff2(void) { j_w(&RCC->CTLR, CTLR0); }
static void p_pllcyc(void) { j_w(&RCC->CTLR, CTLR0); j_w(&RCC->CTLR, CTLR0 | RCC_PLLON); }
static void p_off(void) {
	to_hsi(); setup_ = s_pllon;
	setup_ = s_plloff; trace("pll.on", p_pllon, &RCC->CTLR, 25, 1, 16);
	RCC->CFGR0 = DIV(1); trace("pll.on.2", p_pllon, &RCC->CTLR, 25, 1, 16); RCC->CFGR0 = DIV(3); trace("pll.on.4", p_pllon, &RCC->CTLR, 25, 1, 16); RCC->CFGR0 = DIV(10); trace("pll.on.8", p_pllon, &RCC->CTLR, 25, 1, 16); RCC->CFGR0 = 0; setup_ = s_pllon;
	trace("pll.off", p_plloff2, &RCC->CTLR, 25, 1, 12);
	trace("pll.off-on", p_pllcyc, &RCC->CTLR, 25, 1, 12);
}
/* C4: the period of the LSI in cycles of HSI for each trim, against the trim 16 before and behind: per mille times 10 */
static void p_trim(void) {
	lsi_on(); to_hsi(); id("val.trim"); uint32_t a = 0;
	for (uint32_t t = 0; t < 32; t++) { RCC->CTLR = CTLR0; a = lsi_cyc(32); RCC->CTLR = 1 | TRIM(t); uint32_t b = lsi_cyc(64); RCC->CTLR = CTLR0; a += lsi_cyc(32); feed(); D((int)((b * 1000 / (a / 100) + 5) / 10) - 10000); SP(); }
	E();
	/* when it holds: the first periods (8 of the LSI) behind the write of the trim 31, the mean of 32 times */
	uint32_t s[6] = { 0, 0, 0, 0, 0, 0 };
	for (int i = 0; i < 32; i++) { RCC->CTLR = CTLR0; lsi_cyc(2); lsi_edge(); uint32_t l = SysTick->CNT; RCC->CTLR = 1 | TRIM(31); for (int k = 0; k < 6; k++) { lsi_edge(); uint32_t n = SysTick->CNT; s[k] += n - l; l = n; } }
	RCC->CTLR = CTLR0; a = lsi_cyc(32) / 32; id("val.trim.step"); DS(a); for (int k = 0; k < 6; k++) DS(s[k] / 32); E();
}

static const phase_t ph[] = {
	{ 0, p_cfgr, 0 }, { 0, p_sctlr, 0 }, { 0, p_rmvf, 0 }, { 0, p_rmvf2, 0 }, { 0, p_hold, 8000 }, { "exten", p_exten, 250 }, { "apb1prstr.bits", p_apb1, 250 }, { "pwrrst.pll", p_pwr1, 250 }, { "pwrrst.clock", p_pwr2, 250 }, { "pwrrst.hsi", p_pwr3, 250 }, { "pwrrst.pulse", p_pwr4, 250 },
	{ "sramen.run", p_sram, 250 }, { "sramen.sleep", p_sleep, 250 },
	{ 0, p_hpre, 8000 }, { 0, p_ppre, 8000 },
	{ "sw.early", p_early, 250 }, { "sw.never", p_never, 250 }, { "sw.back", p_back, 250 }, { "sw.hse", p_sw1, 250 }, { "sw.3", p_sw3, 250 }, { "sw.3-pll", p_sw3pll, 250 },
	{ "off.hsi", p_hsioff, 250 }, { "off.hsi-pll", p_hsioff_pll, 250 }, { "off.hsi-pllon", p_hsioff_pllon, 250 }, { "off.pll", p_plloff, 250 }, { "pllsrc.hsi", p_pllsrc, 250 }, { "pllsrc.pll", p_pllsrc_pll, 250 },
	{ 0, p_cost, 8000 }, { 0, p_change, 8000 },
	{ 0, p_pll, 8000 }, { 0, p_settle, 8000 }, { 0, p_lsi, 0 }, { 0, p_off, 8000 }, { 0, p_trim, 8000 },
};

int main(void) {
	phases(ph, sizeof(ph) / sizeof(ph[0]));
	S(PROBE_NAME ".END"); E();
	/* C5: marks; the LSI in cycles of HCLK beside them. SYSCLK is the HSI without the PLL */
	lsi_on(); to_hsi();
	uint32_t t = SysTick->CNT;
	for (int n = 0;; n++) { while ((int32_t)(SysTick->CNT - t) < 0) {} t += 24000000; S(PROBE_NAME ".MARK "); DS((uint32_t)n); D((int)lsi_cyc(1024)); E(); }
}
