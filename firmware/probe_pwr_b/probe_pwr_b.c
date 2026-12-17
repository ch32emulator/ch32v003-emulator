// The standby of the chip (M16): docs/PRUZKUM-PERIFERII.md 7, group D: the time of the wake-up and what stands meanwhile (-DPART=1), what wakes it and what comes behind it (-DPART=2), an event around
// the entry (-DPART=3); group E without the debug module (-DPART=4). Output as in probe_pwr_a. Behind a standby the programmer cannot talk to the chip: the results wait in the SRAM (part 4: in the flash)
// until the bench attaches a terminal, which restarts the chip.
#define LATE
#include "../probe_common/pwr.h"

#define L9 0x200u
#define WFE_ (1u << 3)
#define SEV_ (1u << 5)
#define DEEP (1u << 2)
/* the LSI runs, AWU with the window w and the prescaler code psc: an event each (w + 1) << (psc - 1) periods of the LSI */
static void awu(uint32_t w, uint32_t psc, uint32_t inten, uint32_t even) {
	RCC->RSTSCKR |= RCC_LSION; while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	PWR->AWUCSR = 0; PWR->AWUWR = w; PWR->AWUPSC = psc; EXTI->RTENR = L9; EXTI->FTENR = 0; EXTI->INTENR = inten; EXTI->EVENR = even; EXTI->INTFR = 0x3ff; PWR->AWUCSR = 2;
}
#define SHORT 63, 2   /* 128 periods, 1.1 ms */
#define LONG 63, 5    /* 1024 periods, 8.7 ms */
static void deep(int on) { if (on) { PWR->CTLR = PWR_CTLR_PDDS; NVIC->SCTLR |= DEEP; } else { NVIC->SCTLR &= ~DEEP; PWR->CTLR = 0; } }
static void awake(void) { deep(0); PWR->AWUCSR = 0; SystemInit(); }
#if PART == 1 || PART == 4
/* HCLK: 0 48 MHz (PLL), 1 24 MHz (HSI), 2 8 MHz (HSI / 3), 3 24 MHz (PLL / 2), 4 24 MHz without a wait state */
static void clk(int k) {
	RCC->CFGR0 &= ~RCC_SW; while (RCC->CFGR0 & RCC_SWS) {}
	FLASH->ACTLR = k == 4 ? 0 : 1;
	RCC->CFGR0 = (RCC->CFGR0 & ~RCC_HPRE) | (k == 2 ? RCC_HPRE_DIV3 : k == 3 ? RCC_HPRE_DIV2 : 0);
	if (k == 0 || k == 3) { RCC->CTLR |= RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {} RCC->CFGR0 |= RCC_SW_PLL; while ((RCC->CFGR0 & RCC_SWS) != 8) {} } else RCC->CTLR &= ~RCC_PLLON;
}
#endif
#define GO() asm volatile("wfi" : : : "memory")
/* one standby until the next event of the AWU; the event that is registered already goes away first */
#define NAP() do { NVIC->SCTLR |= WFE_ | SEV_; NVIC->SCTLR &= ~SEV_; GO(); GO(); } while (0)

#if PART == 1 || PART == 4
// ------------------------------------------------------------------------------------------------ D1: the time of the wake-up
/* t: the period of the AWU, cycles from the first instruction behind the wfi to the next event, SysTick, TIM2 and TIM1 over the standby */
typedef struct { uint32_t per, rest, stk, tim2, tim1; } nap_t;
#define NAPFN \
	volatile uint32_t *cnt = &SysTick->CNT; uint32_t a, b, m2, m1; \
	while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9; a = *cnt; while (!(EXTI->INTFR & L9)) {} b = *cnt; t->per = b - a; EXTI->INTFR = L9; \
	deep(1); m2 = TIM2->CNT; m1 = TIM1->CNT; a = *cnt; NAP(); b = *cnt; t->stk = b - a; t->tim2 = (TIM2->CNT - m2) & 0xffff; t->tim1 = (TIM1->CNT - m1) & 0xffff; \
	EXTI->INTFR = L9; while (!(EXTI->INTFR & L9)) {} t->rest = *cnt - b; EXTI->INTFR = L9; deep(0);
RAMFN static void nap_ram(nap_t *t) { NAPFN }
__attribute__((noinline)) static void nap_flash(nap_t *t) { NAPFN }
static void count_on(void) { RCC->APB2PCENR |= RCC_APB2Periph_TIM1; timers_reset(); TIM1->ATRLR = TIM2->ATRLR = 0xffff; TIM1->CTLR1 = TIM2->CTLR1 = 1; }
/* the mean of 8: the wake-up in cycles of the HCLK behind it (its smallest and largest value), SysTick, TIM2 and TIM1 over the standby; the event comes k * div cycles of the HSI */
static void wake_time(int c_, int ram, int lng) {
	uint32_t s[4] = { 0, 0, 0, 0 }, mn = ~0u, mx = 0;
	count_on(); awu(lng == 2 ? 39 : 63, lng == 2 ? 0 : lng ? 5 : 2, L9, L9);
	for (int i = 0; i < 8; i++) {
		nap_t t; int after = c_ == 0 ? 1 : c_ == 3 ? 5 : c_; /* HCLK behind the standby: the HSI, HPRE stays */
		clk(after == 5 ? 1 : after); if (after == 5) RCC->CFGR0 |= RCC_HPRE_DIV2;
		/* the period in the same clock */
		while (!(EXTI->INTFR & L9)) {}
		EXTI->INTFR = L9; uint32_t a = now(); while (!(EXTI->INTFR & L9)) {} uint32_t p = now() - a; EXTI->INTFR = L9;
		clk(c_); if (ram) nap_ram(&t); else nap_flash(&t);
		uint32_t w = p - t.rest; s[0] += w; s[1] += t.stk; s[2] += t.tim2; s[3] += t.tim1; if (w < mn) mn = w; if (w > mx) mx = w;
		IWDG->CTLR = 0xaaaa;
	}
	awake(); put(s[0] / 8); put(mn); put(mx); for (int i = 1; i < 4; i++) put(s[i] / 8);
}
#endif

#if PART == 1
static void p_time(int k) {
	static const uint8_t v[][3] = { { 0, 1, 0 }, { 0, 0, 0 }, { 1, 1, 0 }, { 1, 0, 0 }, { 2, 1, 0 }, { 3, 1, 0 }, { 4, 0, 0 }, { 0, 1, 1 }, { 1, 1, 2 }, { 1, 0, 2 }, { 0, 0, 2 }, { 2, 1, 2 } };
	nln("val.wake", k); wake_time(v[k][0], v[k][1], v[k][2]);
}

// ------------------------------------------------------------------------------------------------ D3: peripherals over the standby
#define BR 5000u
/* until (*a & m): cycles, at most 200000 */
static uint32_t until_(volatile uint32_t *a, uint32_t m) { uint32_t t = now(); while (!(*a & m)) if (now() - t > 200000) return ~0u; return now() - t; }
static void p_periph(int k) {
	awu(SHORT, L9, L9); while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9; deep(1);
	uint32_t s0, s1, t, t0;
	switch (k) {
	case 0: /* USART1: 2.5 bits of 0x55 are out at PC0 */
		RCC->APB2PCENR |= RCC_APB2Periph_USART1; AFIO->PCFR1 = 1u << 2 | 1u << 21; set(PC_(0), 1); pin(PC_(0), AF_);
		USART1->BRR = BR; USART1->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE; Delay_Us(1200); while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9;
		(void)USART1->STATR; USART1->DATAR = 0x55; cyc(BR * 5 / 2); s0 = USART1->STATR; t0 = (uint32_t)get(PC_(0)); NAP(); s1 = USART1->STATR; t0 = t0 << 1 | (uint32_t)get(PC_(0)); t = until_((volatile uint32_t *)&USART1->STATR, USART_STATR_TC);
		awake(); nl("periph.usart"); put2(s0, s1); put(t0); nl("val.periph.usart"); put(t); break;
	case 1: /* ADC: one conversion of the reference, 32256 cycles */
		RCC->CFGR0 |= 31u << 11; RCC->APB2PCENR |= RCC_APB2Periph_ADC1; ADC1->SAMPTR2 = 7 << 24; ADC1->RSQR3 = 8; ADC1->CTLR1 = 1 << 25; ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL; Delay_Us(20);
		while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9;
		ADC1->CTLR2 |= ADC_SWSTART; cyc(4000); s0 = ADC1->STATR; NAP(); s1 = ADC1->STATR; t = until_(&ADC1->STATR, ADC_EOC); t0 = ADC1->RDATAR;
		awake(); nl("periph.adc"); put2(s0 & 2, s1 & 2); nl("val.periph.adc"); put(t); put(t0); break;
	case 2: /* SPI1 without pins, / 256 */
		RCC->APB2PCENR |= RCC_APB2Periph_SPI1; SPI1->CTLR1 = SPI_CTLR1_MSTR | SPI_CTLR1_SSM | SPI_CTLR1_SSI | 7 << 3 | SPI_CTLR1_SPE; SPI1->DATAR = 0x5a; cyc(500); s0 = SPI1->STATR; NAP(); s1 = SPI1->STATR; t = until_((volatile uint32_t *)&SPI1->STATR, SPI_STATR_RXNE);
		awake(); nl("periph.spi"); put2(s0, s1); nl("val.periph.spi"); put(t); break;
	case 3: case 4: { /* DMA: memory to memory, then requests of TIM2 */
		static uint32_t to[2];
		DMA1_Channel2->PADDR = (uint32_t)&to[0]; DMA1_Channel2->MADDR = (uint32_t)&to[1]; DMA1_Channel2->CNTR = 1000;
		if (k == 4) { timers_reset(); TIM2->ATRLR = 999; TIM2->DMAINTENR = TIM_UDE; TIM2->CTLR1 = 1; }
		DMA1_Channel2->CFGR = k == 3 ? DMA_CFGR1_MEM2MEM | 0xa01 : 0xa11; cyc(200); s0 = DMA1_Channel2->CNTR; NAP(); s1 = DMA1_Channel2->CNTR; cyc(6000); t = DMA1_Channel2->CNTR;
		DMA1_Channel2->CFGR = 0; awake(); nln("val.periph.dma", k - 3); put(1000 - s0); put(s0 - s1); put(s1 - t); break; }
	case 5: case 6: /* WWDG: 10 and 60 steps over 1.1 and 8.7 ms */
		awu(k == 5 ? 63 : 63, k == 5 ? 2 : 5, L9, L9); while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9;
		RCC->APB1PCENR |= RCC_WWDGEN; WWDG->CTLR = 0xca; s0 = WWDG->CTLR; NAP(); s1 = WWDG->CTLR; RCC->APB1PRSTR = RCC_WWDGRST; RCC->APB1PRSTR = 0;
		awake(); nln("periph.wwdg", k - 5); put2(s0, s1); break;
	case 7: /* TIM2 with a prescaler in the middle of its period, up to 3 updates */
		timers_reset(); TIM2->PSC = 9999; TIM2->ATRLR = 0xffff; TIM2->SWEVGR = 1; TIM2->INTFR = 0; TIM2->CTLR1 = 1; cyc(5000); s0 = TIM2->CNT; NAP(); s1 = TIM2->CNT; t = now(); while (TIM2->CNT == s1) {} t = now() - t;
		awake(); nl("periph.psc"); put2(s0, s1); nl("val.periph.psc"); put(t); break;
	}
}

// ------------------------------------------------------------------------------------------------ D4: the RCC behind the standby
static void p_rcc(int k) {
	RCC->RSTSCKR |= RCC_LSION; awu(SHORT, L9, L9); while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9; deep(1);
	if (k == 1) { clk(1); RCC->CTLR = 0x81 + (4 << 3); RCC->CFGR0 = RCC_HPRE_DIV2 | 31u << 11 | 4u << 24; }
	if (k == 2) { clk(1); RCC->CFGR0 = 1u << 16; }
	if (k == 3) { clk(1); RCC->CTLR = 0x81 | RCC_HSEON | RCC_CSSON; }
	if (k == 4) { clk(1); RCC->CTLR = 0x81 | RCC_PLLON; Delay_Us(50); }
	if (k == 5) { clk(1); RCC->CTLR = 0x81 | RCC_HSEBYP; FLASH->ACTLR = 0; }
	uint32_t a = RCC->CTLR, b = RCC->CFGR0, c_ = FLASH->ACTLR, d, e, f, g = 0, h = 0, t = 0;
	NAP();
	d = RCC->CTLR; e = RCC->CFGR0; f = FLASH->ACTLR;
	if (k == 0) { t = now(); RCC->CTLR |= RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {} t = now() - t; RCC->CFGR0 |= RCC_SW_PLL; g = RCC->CFGR0; h = RCC->CFGR0; }
	uint32_t i = RCC->INTR, r_ = RCC->RSTSCKR;
	awake(); nln("rcc", k); put2(a & ~0xff00u, b); put(c_); put2(d & ~0xff00u, e); put(f); put(i); put(r_);
	if (k == 0) { put2(g, h); nl("val.rcc.pll"); put(t); }
}
static const phase_t ph[] = { { p_time, 0, 12, 10, 0 }, { p_periph, 0, 8, 5, 0 }, { p_rcc, 0, 6, 5, 0 } };

#elif PART == 2
// ------------------------------------------------------------------------------------------------ D2: what wakes it
static volatile uint32_t irqs, seq;
void AWU_IRQHandler(void) __attribute__((interrupt));
void AWU_IRQHandler(void) { EXTI->INTFR = L9; K->x[1] = ++irqs; seq = seq << 4 | 1; }
void EXTI7_0_IRQHandler(void) __attribute__((interrupt));
void EXTI7_0_IRQHandler(void) { EXTI->INTFR = 0xff; irqs++; seq = seq << 4 | 2; }
static void mie(int on) { if (on) asm volatile(".option arch, +zicsr\n csrsi mstatus, 8"); else asm volatile(".option arch, +zicsr\n csrci mstatus, 8"); }
enum { INT = 1, EVT = 2, NV = 4, NOMIE = 8, WE = 16, SP = 32, NOEDGE = 64, FALL = 128 };
static uint32_t s_, d_, f_;
/* falls asleep with the settings m; irq 21 or 20. Behind it: handlers so far, INTFR, the SysTick over the sleep: 0 less than 2000 cycles, 1 up to 60000 (a standby, its clocks stood), 2 more, handlers with MIE = 1 */
static void sleep_(int m, int irq) {
	NVIC->IPRR[0] = 1u << irq; if (m & NV) NVIC->IENR[0] = 1u << irq;
	NVIC->SCTLR &= ~(WFE_ | SEV_ | 1u << 4); if (m & SP) NVIC->SCTLR |= 1 << 4;
	if (m & NOMIE) mie(0);
	irqs = seq = 0;
	if (m & WE) { uint32_t t = now(); NAP(); d_ = now() - t; } else { uint32_t t = now(); GO(); d_ = now() - t; }
	s_ = irqs; f_ = EXTI->INTFR; seq = seq << 4 | 8; mie(1);
}
static void told(void) { put(s_); put(f_); put(d_ > 60000 ? 2 : d_ > 2000); put(irqs); put(NVIC->IPR[0] >> 20 & 3); }
static const uint8_t ws[] = { 0, WE, EVT, EVT | WE, INT, INT | WE, INT | NV, INT | NV | WE, INT | NV | NOMIE, INT | NV | NOMIE | WE, INT | NOMIE | WE | SP, INT | SP | NOMIE, INT | EVT | NV | NOEDGE, EVT | WE | FALL, INT | EVT | NV | NOMIE };
static void p_wake(int k) {
	int m = ws[k];
	nln("wake.awu", k); awu(LONG, m & INT ? L9 : 0, m & EVT ? L9 : 0); if (m & NOEDGE) EXTI->RTENR = 0; if (m & FALL) { EXTI->RTENR = 0; EXTI->FTENR = L9; }
	deep(1); sleep_(m, AWU_IRQn); awake(); told();
}
/* a pin that was charged and let go falls to 0 by itself behind about a second (PA1, docs/GPIO.md); the flag of the AWU (without NVIC it does not wake) tells that more than 8.7 ms went by */
static void charge(void) { set(PA_(1), 1); pin(PA_(1), OUT_); Delay_Us(20); pin(PA_(1), FLOAT_); }
static const uint8_t wp[] = { EVT | WE, INT | NV, INT, INT | WE, EVT, INT | NV | NOMIE };
static void p_pin(int k) {
	int m = wp[k];
	nln("wake.pin", k); awu(LONG, L9, 0); charge(); EXTI->INTENR = L9 | (m & INT ? 2 : 0); EXTI->EVENR = m & EVT ? 2 : 0; EXTI->FTENR = 2; EXTI->INTFR = 0x3ff; put((uint32_t)get(PA_(1)));
	deep(1); sleep_(m, EXTI7_0_IRQn); awake(); told(); put((uint32_t)get(PA_(1))); nln("val.wake.pin", k); put(d_);
}
/* The flag or the event of the AWU that does not wake the core: does it start the clocks? TIM2 asks for an interrupt behind 20000 cycles of HCLK, which it cannot count while the clocks stand. */
void TIM2_IRQHandler(void) __attribute__((interrupt));
void TIM2_IRQHandler(void) { d_ = TIM2->CNT; TIM2->INTFR = 0; irqs++; seq = seq << 4 | 2; }
static const uint8_t wh[] = { 0, EVT, INT, INT | NOEDGE, EVT | FALL };
static void half_awake(int m, uint32_t n) {
	awu(LONG, m & INT ? L9 : 0, m & EVT ? L9 : 0); if (m & NOEDGE) EXTI->RTENR = 0; if (m & FALL) { EXTI->RTENR = 0; EXTI->FTENR = L9; }
	timers_reset(); TIM2->ATRLR = (uint16_t)n; TIM2->SWEVGR = 1; TIM2->INTFR = 0; TIM2->DMAINTENR = 1; NVIC->IENR[1] = 1u << (TIM2_IRQn - 32);
	deep(1); irqs = seq = 0; TIM2->CTLR1 = 1; GO(); f_ = EXTI->INTFR; awake(); NVIC->IRER[1] = ~0u;
}
static void p_clock(int k) { nln("wake.clock", k); half_awake(wh[k], 20000); put2(irqs, f_); }
/* the cycles of the HSI from the request of TIM2 to its handler when it comes in that state */
static void p_late(int k) { if (k == 0) nl("val.wake.late"); half_awake(INT, 10000 + 100 * (uint32_t)k); put(d_); }
/* D5 without a race: something waits already when the core is to fall asleep */
static void p_before(int k) {
	nln("before", k); awu(LONG, L9, L9); while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9; deep(1);
	int m = NV | INT;
	if (k == 0) { m = NV | INT | NOMIE; mie(0); EXTI->INTENR |= 2; EXTI->RTENR |= 2; NVIC->IENR[0] = 1u << EXTI7_0_IRQn; EXTI->SWIEVR = 2; Delay_Us(1); }        /* an enabled interrupt waits, MIE = 0, wfi */
	if (k == 1) { m = NV | INT; EXTI->INTENR |= 2; EXTI->RTENR |= 2; EXTI->SWIEVR = 2; Delay_Us(1); }                                                                 /* a flag of the EXTI without NVIC, wfi */
	if (k == 2) { m = WE | EVT | INT; EXTI->INTENR |= 2; EXTI->RTENR |= 2; EXTI->SWIEVR = 2; Delay_Us(1); }                                                             /* the same with wfe */
	if (k == 3) { m = NV | INT; timers_reset(); TIM2->SWEVGR = 1; TIM2->DMAINTENR = 1; Delay_Us(1); }                                                                    /* an interrupt of TIM2 without NVIC */
	if (k == 4) { m = NV | INT | NOMIE; mie(0); NVIC->IENR[0] = 1u << AWU_IRQn; EXTI->SWIEVR = L9; Delay_Us(1); }                                                       /* the line of the AWU itself waits, MIE = 0 */
	sleep_(m, AWU_IRQn); NVIC->IRER[0] = ~0u; awake(); told();
}
// ------------------------------------------------------------------------------------------------ D6: behind the wake-up
static void p_after(int k) {
	nln("after", k);
	if (k == 0) { awu(LONG, L9, 0); deep(1); sleep_(INT | NV, AWU_IRQn); awake(); put(seq); } /* the handler (1) or the program (8) first */
	if (k == 1) { awu(LONG, L9, L9); deep(1); NAP(); uint32_t t = now(); GO(); t = now() - t; awake(); put(t > 2000); } /* is the event used up? */
	if (k == 2) { awu(SHORT, L9, L9); deep(1); NAP(); uint32_t n = 0; for (int i = 0; i < 20; i++) { uint32_t t = now(); GO(); if (now() - t > 2000) n++; } awake(); put(n); } /* wfe again and again */
	if (k == 3) { awu(SHORT, L9, 0); deep(1); NVIC->SCTLR |= 1 << 1; lsi_count(); NVIC->IENR[0] = 1u << AWU_IRQn; uint32_t t = now(); GO(); put(irqs); put(now() - t > 2000); } /* SLEEPONEXIT: the handler goes to sleep again; here the program never comes */
}
static void q_after(int k) { if (k == 3) put((K->x[1] + 5) / 10); }
// ------------------------------------------------------------------------------------------------ D7: LSI and IWDG
static void dog(uint32_t pr, uint32_t rl) { IWDG->CTLR = 0x5555; IWDG->PSCR = pr; IWDG->RLDR = rl; IWDG->CTLR = 0xaaaa; IWDG->CTLR = 0xcccc; while (IWDG->STATR) {} }
static void p_dog(int k) {
	if (k == 0) { awu(SHORT, L9, L9); while (!(EXTI->INTFR & L9)) {} dog(2, 99); deep(1); NAP(); while (1) { K->x[1]++; GO(); } }         /* 1600 periods of the LSI = 12.5 naps */
	if (k == 1) { awu(SHORT, L9, L9); while (!(EXTI->INTFR & L9)) {} dog(2, 99); deep(1); NAP(); K->x[2] = IWDG->PSCR; K->x[3] = IWDG->RLDR; K->x[1] = IWDG->STATR; awake(); lsi_count(); IWDG->CTLR = 0xaaaa; while (1) K->x[0] = LC; }
	if (k == 2) { awu(LONG, L9, L9); dog(6, 99); RCC->RSTSCKR &= ~RCC_LSION; deep(1); NAP(); K->x[1] = RCC->RSTSCKR & 3; awake(); } /* the watchdog keeps the LSI for the AWU */
}
static void q_dog(int k) {
	if (k == 0) { nl("dog.naps"); put(K->x[1]); }
	if (k == 1) { nl("dog.regs"); put2(K->x[2], K->x[3]); put(K->x[1]); nl("val.dog.left"); put(K->x[0]); }
	if (k == 2) { nl("dog.lsion"); put(K->x[1]); }
}
// ------------------------------------------------------------------------------------------------ D8: pins
static void p_pins(int k) {
	(void)k;
	awu(LONG, L9, L9); while (!(EXTI->INTFR & L9)) {}
	/* PD4 PWM of TIM2 CH1, high for 1.4 ms, PD3 0, PD2 1, PA1 pull-up; every edge sets a flag */
	set(PD_(3), 0); pin(PD_(3), OUT_); set(PD_(2), 1); pin(PD_(2), OUT_); set(PA_(1), 1); pin(PA_(1), PULL_);
	timers_reset(); TIM2->PSC = 47; TIM2->ATRLR = 2799; TIM2->CH1CVR = 1400; TIM2->CHCTLR1 = 6 << 4; TIM2->CCER = 1; TIM2->SWEVGR = 1; pin(PD_(4), AF_); TIM2->CTLR1 = 1;
	AFIO->EXTICR = 3u << 4 | 3u << 6 | 3u << 8; Delay_Us(100);
	EXTI->INTENR = 0x21e; EXTI->FTENR = 0x1e; EXTI->RTENR = 0x21e; EXTI->INTFR = 0x3ff; deep(1);
	uint32_t a = GPIOD->INDR >> 2 & 7, b = (uint32_t)get(PA_(1)), c0 = TIM2->CNT; NAP(); uint32_t f = EXTI->INTFR, c_ = GPIOD->INDR >> 2 & 7, d = (uint32_t)get(PA_(1)), c1 = TIM2->CNT;
	awake(); pins_off(); nl("pins"); put2(a, b); put2(c_, d); put(f); nl("val.pins"); put(c1 - c0);
}
// ------------------------------------------------------------------------------------------------ D9: half of the settings
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->CTLR &= ~2u; SysTick->SR = 0; }
/* bits 0 SLEEPDEEP, 1 PDDS, 2 PDDS written without the clock of the PWR, 3 the SysTick wakes it behind 400 cycles of HCLK, otherwise behind 20000. One of them ends with a reset without any flag. */
static const uint8_t hs[] = { 0, 2, 1, 1 | 8, 1 | 4 };
static void p_half(int k) {
	int m = hs[k];
	if (m & 4) RCC->APB1PCENR &= ~RCC_APB1Periph_PWR;
	if (m & 6) PWR->CTLR = PWR_CTLR_PDDS;
	if (m & 1) NVIC->SCTLR |= DEEP;
	NVIC_EnableIRQ(SysTick_IRQn); uint32_t t = now(); SysTick->SR = 0; SysTick->CMP = t + (m & 8 ? 400 : 20000); SysTick->CTLR |= 2; K->x[0] = t; GO(); K->x[1] = now() - t; K->x[2] = RCC->CTLR & ~0xff00u; K->x[3] = RCC->CFGR0;
}
static void q_half(int k) {
	nln("half", k); put(K->done ? 1 : 0x100 | CAP->rst >> 24); if (K->done) put2(K->x[2], K->x[3]); /* 1 it went on and the clocks are still the same; 100 a reset and its flags */
	nln("val.half", k); put(K->done ? K->x[1] : CAP->cnt - K->x[0]);
}
// ------------------------------------------------------------------------------------------------ D10: falling asleep while a page of the flash is erased
#define PAGE_ 0x08003c00u
RAMFN static void nap_flash(uint32_t *r_) {
	volatile uint32_t *cnt = &SysTick->CNT; uint32_t a;
	NVIC->SCTLR |= WFE_ | SEV_; NVIC->SCTLR &= ~SEV_; GO();
	a = *cnt; FLASH->CTLR = CR_PAGE_ER | CR_STRT_Set; GO(); r_[0] = *cnt - a; r_[1] = FLASH->STATR; while (*cnt - a < 400000) {}
}
static void p_flash(int k) {
	(void)k;
	uint32_t r_[2]; FLASH->KEYR = FLASH_KEY1; FLASH->KEYR = FLASH_KEY2; FLASH->MODEKEYR = FLASH_KEY1; FLASH->MODEKEYR = FLASH_KEY2;
	FLASH->CTLR = CR_PG_Set; *(volatile uint16_t *)PAGE_ = 0x1234; while (FLASH->STATR & 1) {} FLASH->CTLR = 0; FLASH->STATR = 0x30; uint32_t w = *(volatile uint32_t *)PAGE_;
	awu(LONG, L9, L9); while (!(EXTI->INTFR & L9)) {} EXTI->INTFR = L9; FLASH->ADDR = PAGE_; FLASH->CTLR = CR_PAGE_ER; deep(1); nap_flash(r_); FLASH->CTLR = 0; FLASH->CTLR = 0x80;
	awake(); nl("flash.erase"); put2(w, *(volatile uint32_t *)PAGE_); put(r_[1]); nl("val.flash.erase"); put(r_[0]);
}
/* D7, the last one: no IWDG, the LSI off: does the AWU wake it? The pin does, behind about a second; when nothing does, the bench has to switch the power off. */
static void p_nolsi(int k) {
	(void)k;
	nl("nolsi"); charge(); RCC->RSTSCKR &= ~RCC_LSION; while (RCC->RSTSCKR & RCC_LSIRDY) {}
	PWR->AWUWR = 63; PWR->AWUPSC = 5; EXTI->RTENR = L9; EXTI->FTENR = 2; EXTI->INTENR = L9 | 2; EXTI->EVENR = L9 | 2; EXTI->INTFR = 0x3ff; PWR->AWUCSR = 2;
	deep(1); NAP(); uint32_t f = EXTI->INTFR, l = RCC->RSTSCKR & 3; awake(); put2(f, l);
}
static const phase_t ph[] = {
	{ p_wake, 0, sizeof(ws), 3, ANY }, { p_clock, 0, sizeof(wh), 3, ANY }, { p_late, 0, 14, 3, ANY }, { p_before, 0, 5, 3, ANY }, { p_after, q_after, 4, 3, ANY }, { p_dog, q_dog, 3, 0, IW | ANY }, { p_half, q_half, sizeof(hs), 3, ANY | MUTE }, { p_pins, 0, 1, 3, 0 }, { p_flash, 0, 1, 10, 0 }, { p_pin, 0, sizeof(wp), 78, ANY }, { p_nolsi, 0, 1, 0, 0 },
};
#endif

#if PART == 3
// ------------------------------------------------------------------------------------------------ D5: an event around the entry, one cycle apart
/* Sources: 0 the update of TIM2, 1 the SysTick, 2 an edge at PD4 (TIM2 CH1 makes it) as interrupt, 3 the same as event with wfe. The interrupt or event of the AWU (8.7 ms) wakes what went past it.
 * n: cycles from the start of the timer to the request; the wfi comes behind 40 nops. */
static volatile uint32_t own, other;
void TIM2_IRQHandler(void) __attribute__((interrupt));
void TIM2_IRQHandler(void) { TIM2->INTFR = 0; own++; }
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->CTLR = 5; SysTick->SR = 0; own++; }
void EXTI7_0_IRQHandler(void) __attribute__((interrupt));
void EXTI7_0_IRQHandler(void) { EXTI->INTFR = 0xff; own++; }
void AWU_IRQHandler(void) __attribute__((interrupt));
void AWU_IRQHandler(void) { EXTI->INTFR = L9; other++; }
#define NFINE 40 /* 40 + 24 = 64 positions */
#define NCOARSE 24
static void p_race(int k) {
	int src = k < 256 ? k / 64 : 4 + (k - 256) / NCOARSE, q = k < 256 ? k % 64 : NFINE + (k - 256) % NCOARSE;
	uint32_t n = q < NFINE ? 24 + (uint32_t)q : 100 + 100 * (uint32_t)(q - NFINE);
	uint32_t tcr = TIM_CEN;
	if (src > 3) { /* 4, 5: where the sleep turns into the standby, SysTick, 48 MHz and the HSI; 6, 7: where the clocks stop */
		static const uint16_t from[] = { 1166, 602, 1472, 756 };
		n = from[src - 4] + (uint32_t)(q - NFINE); if (q == NFINE) nln("val.race", src);
		if (src & 1) { RCC->CFGR0 = 0; while (RCC->CFGR0 & RCC_SWS) {} }
		src = 1;
	} else if (q == 0) nln("race", src);
	else if (q == NFINE) nln("val.race", src);
	awu(LONG, src == 3 ? 0 : L9, src == 3 ? L9 : 0);
	timers_reset(); TIM2->ATRLR = (uint16_t)n; TIM2->SWEVGR = 1; TIM2->INTFR = 0; if (src == 0) { tcr = TIM_CEN | TIM_OPM; TIM2->DMAINTENR = 1; NVIC->IENR[1] = 1u << (TIM2_IRQn - 32); }
	if (src == 1) { SysTick->CTLR = 0; SysTick->SR = 0; SysTick->CNT = 0; SysTick->CMP = n; NVIC->IENR[0] = 1u << SysTick_IRQn; }
	if (src >= 2) { TIM2->ATRLR = 0xffff; TIM2->CH1CVR = (uint16_t)n; TIM2->CHCTLR1 = 7 << 4; TIM2->CCER = 1; TIM2->SWEVGR = 1; TIM2->INTFR = 0; pin(PD_(4), AF_); Delay_Us(5); AFIO->EXTICR = 3u << 8; EXTI->RTENR |= 0x10; if (src == 2) EXTI->INTENR |= 0x10; else EXTI->EVENR |= 0x10; EXTI->INTFR = 0x3ff; NVIC->IENR[0] = 1u << EXTI7_0_IRQn; }
	if (src != 3) NVIC->IENR[0] = 1u << AWU_IRQn;
	deep(1); NVIC->SCTLR |= WFE_ | SEV_; NVIC->SCTLR &= ~SEV_; GO(); if (src != 3) NVIC->SCTLR &= ~WFE_; /* no event is left */
	own = other = 0; uint32_t *tim = (uint32_t *)&TIM2->CTLR1;
	j_start(); j_r(&SysTick->CNT); j_w(src == 1 ? (volatile void *)&SysTick->CTLR : (volatile void *)tim, src == 1 ? 7 : tcr); j_n(40); op_(0x10500073); j_r(&SysTick->CNT); j_go();
	uint32_t d = r[1] - r[0], o = own, w = other; 
	if (src == 3) { o = 1; w = 0; } /* nothing tells which event it was: see the time */
	awake(); pin(PD_(4), FLOAT_);
	/* 1 served without sleep, 2 an early wake-up, 3 the whole way through the standby, + 4 the AWU woke it */
	K->x[0] = (d < 600 ? 1u : d < 6000 ? 2u : 3u) + (w ? 4u : 0u) + (o ? 0u : 8u); K->x[1] = d;
}
static void q_race(int k) {
	int q = k < 256 ? k % 64 : NFINE; uint32_t v = K->done ? K->x[0] : 0;
	if (q < NFINE) { K->x[4] = K->x[4] << 4 | v; if ((q & 7) == 7) put(K->x[4]); } else put(K->done ? K->x[1] : 0);
}
static const phase_t ph[] = { { p_race, q_race, 256 + 4 * NCOARSE, 1, ANY | IW } };
#endif

#if PART == 4
#define DS_(v) do { D((int)(v)); C(' '); } while (0)
// ------------------------------------------------------------------------------------------------ E: with and without the debug module
/* The first start, behind the programmer, measures and keeps the results in the flash (line 0). A start behind power-on that no debugger has touched (DMSTATUS_SENTINEL) does the same (line 1). The next
 * start from the programmer prints both. */
static void rec(int p, int i, uint32_t v) { volatile uint16_t *h = (volatile uint16_t *)(0x08003c00u + 64 * (uint32_t)p + 4 * (uint32_t)i); FLASH->KEYR = FLASH_KEY1; FLASH->KEYR = FLASH_KEY2; FLASH->CTLR = CR_PG_Set; h[0] = (uint16_t)v; while (FLASH->STATR & 1) {} h[1] = (uint16_t)(v >> 16); while (FLASH->STATR & 1) {} FLASH->CTLR = 0x80; }
#define REC(p, i) (((volatile uint32_t *)(0x08003c00u + 64 * (p)))[i])
static volatile uint32_t tick_;
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->CTLR &= ~2u; SysTick->SR = 0; tick_ = 1; }
/* E2: TIM2 asks for a word each 100 us, the core sleeps (wfi) for 2 ms: the transfers right behind it */
static uint32_t dma_sleep(void) {
	static uint32_t w_; timers_reset();
	DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)&TIM2->CH4CVR; DMA1_Channel2->MADDR = (uint32_t)&w_; DMA1_Channel2->CNTR = 1000; DMA1_Channel2->CFGR = 0x511;
	TIM2->PSC = 47; TIM2->ATRLR = 99; TIM2->SWEVGR = 1; TIM2->DMAINTENR = TIM_UDE; TIM2->CTLR1 = 1;
	NVIC_EnableIRQ(SysTick_IRQn); NVIC->SCTLR &= ~WFE_; tick_ = 0; SysTick->SR = 0; SysTick->CMP = now() + 98000; SysTick->CTLR |= 2; GO(); uint32_t n = 1000 - DMA1_Channel2->CNTR; while (!tick_) {} DMA1_Channel2->CFGR = 0; return n;
}
int main(void) {
	uint32_t cold = *DMSTATUS_SENTINEL, cr; asm volatile(".option arch, +zicsr\n csrr %0, 0x7c0" : "=r"(cr));
	for (volatile uint32_t i = 0; i < 600000; i++) {}
	probe_start(); clocks_on();
	int p = cold != 0;
	if (REC(p, 0) == ~0u) {
		rec(p, 0, 0x1234); guard(20);
		K->n = 0; wake_time(0, 0, 0); wake_time(1, 1, 2); clocks_on(); put(dma_sleep()); put(cold); put(cr);
		for (int i = 0; i < (int)K->n; i++) rec(p, i + 1, K->log[i]);
		NVIC->CFGR = 0xbeef0080; while (1) {}
	}
	if (cold) while (1) {}
	for (int k = 0; k < 2; k++) { id(k ? "val.cold" : "val.attached"); for (int i = 1; i < 13; i++) DS_(REC(k, i)); E(); id(k ? "cold" : "attached"); for (int i = 13; i < 16; i++) { H(REC(k, i)); C(' '); } E(); }
	S(PROBE_NAME ".END"); E(); while (1) {}
}
#else
int main(void) { phases(ph, sizeof(ph) / sizeof(ph[0])); }
#endif
