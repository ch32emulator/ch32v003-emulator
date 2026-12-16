// RCC of the chip, second half (M16): docs/PRUZKUM-PERIFERII.md 5, groups D (interrupts of the RCC, HSE, clock security system), E (SysTick), F (MCO).
// Output: RCCPROBE <case> <values>. There is no crystal on the boards: the HSE takes its clock from TIM1 CH2 of the same chip on PA1 = OSC_IN (P10 a), without a wire. A case that may stop the
// clock runs under the IWDG and ends with a reset, the next start prints it: run or stop and its values.
#include "../probe_common/rcc.h"

static char fl(uint32_t v) { return v ? '1' : '0'; }
#define CSSC_ (1u << 23)
#define CLR 0x9f0000u
static volatile uint32_t nmi_, n19_, n12_, keep_; /* entries; the handler clears its flag only behind `keep_` entries */
static volatile uint32_t tn_, brk_, mark_; /* time of the first NMI; mark_: each one is written down */
void NMI_Handler(void) __attribute__((interrupt));
void NMI_Handler(void) { if (!nmi_) tn_ = SysTick->CNT; if (mark_) put(0xaaaa); if (++nmi_ > keep_) RCC->INTR = CSSC_; }
void RCC_IRQHandler(void) __attribute__((interrupt));
void RCC_IRQHandler(void) { if (++n19_ > keep_) RCC->INTR = (RCC->INTR & 0x1f00) | CLR; if (n19_ > 20) RCC->INTR = 0; }
void TIM1_BRK_IRQHandler(void) __attribute__((interrupt));
void TIM1_BRK_IRQHandler(void) { brk_++; TIM1->INTFR = (uint16_t)~TIM_BIF; }

// ------------------------------------------------------------------------------------------------ the clock at OSC_IN
/* TIM1 CH2: HCLK / (arr + 1), high for half of it */
static void clk(int arr) {
	timers_reset(); TIM1->ATRLR = (uint16_t)arr; TIM1->CH2CVR = (uint32_t)(arr + 1) / 2; TIM1->CHCTLR1 = 0x6000; TIM1->CCER = TIM_CC2E; TIM1->BDTR = TIM_MOE; TIM1->SWEVGR = 1; TIM1->INTFR = 0; TIM1->CTLR1 = 1;
	pin(PA_(1), AF_);
}
static void clk_off_(void) { set(PA_(1), 0); pin(PA_(1), OUT_); }
static void hse_off(void) { RCC->CTLR = CTLR0; Delay_Us(20); RCC->INTR = CLR; }
static uint32_t hse_up(uint32_t w) { return until(&RCC->CTLR, CTLR0 | RCC_HSEON | w, &RCC->CTLR, RCC_HSERDY, RCC_HSERDY, 400000); }
/* CTLR without HSICAL, CFGR0, INTR */
static void clocks(void) { put(RCC->CTLR & ~CAL); put(RCC->CFGR0); put(RCC->INTR); }

// ------------------------------------------------------------------------------------------------ D1, D2: flags and the interrupt 19
static const uint8_t bit_[3] = { 0, 4, 3 }; /* LSI, PLL, HSE */
#define IE(i) (0x100u << bit_[i])
static void on(int i) { if (i == 0) RCC->RSTSCKR = RCC_LSION; else if (i == 1) RCC->CTLR |= RCC_PLLON; else RCC->CTLR |= RCC_HSEON; Delay_Us(1100); }
static void offs(void) { RCC->RSTSCKR = 0; RCC->CTLR = CTLR0; Delay_Us(100); RCC->INTR = CLR; n19_ = 0; keep_ = 0; NVIC->IPRR[0] = 1u << 19; }
static char p19(void) { Delay_Us(1); return fl(NVIC->IPR[0] >> 19 & 1); }
/* no watchdog here: it keeps the LSI on */
static void p_flags(void) {
	to_hsi(); clk(5); offs();
	/* the source starts with IE = 0, IE = 1 comes later; IE = 1 and the source starts; IE = 0 with the flag */
	id("flag.ie"); for (int i = 0; i < 3; i++) { on(i); HS(RCC->INTR); RCC->INTR = IE(i); Delay_Us(5); HS(RCC->INTR); offs(); RCC->INTR = IE(i); on(i); HS(RCC->INTR); RCC->INTR = 0; HS(RCC->INTR); offs(); C('/'); SP(); } E();
	/* a set flag: 0 and 1 written to the flags, the clear bits of all the others, its own, again 100 us later with the source still running; the source goes off and on */
	id("flag.clear"); for (int i = 0; i < 3; i++) { uint32_t e = IE(i); RCC->INTR = e; on(i); RCC->INTR = e | 0x9d; HS(RCC->INTR); RCC->INTR = e; HS(RCC->INTR); RCC->INTR = e | (CLR & ~(0x10000u << bit_[i])); HS(RCC->INTR); RCC->INTR = e | 0x10000u << bit_[i]; HS(RCC->INTR); Delay_Us(100); HS(RCC->INTR); RCC->RSTSCKR = 0; RCC->CTLR = CTLR0; Delay_Us(200); HS(RCC->INTR); on(i); HS(RCC->INTR); offs(); C('/'); SP(); } E();
	NVIC_EnableIRQ(RCC_IRQn);
	id("flag.irq"); for (int i = 0; i < 3; i++) { RCC->INTR = IE(i); on(i); DS(n19_); HS(RCC->INTR); offs(); } E();
	id("flag.level"); for (int i = 0; i < 3; i++) { keep_ = 5; RCC->INTR = IE(i); on(i); DS(n19_); HS(RCC->INTR); offs(); } E();
	NVIC_DisableIRQ(RCC_IRQn);
	/* the PFIC with the interrupt disabled: pending behind the flag; behind IPRR while the flag stands; behind IE = 0; behind IPRR; IE = 1 again; behind the clear of the flag; behind IPRR */
	id("flag.pend"); for (int i = 0; i < 3; i++) { uint32_t e = IE(i); RCC->INTR = e; on(i); C(p19()); NVIC->IPRR[0] = 1u << 19; C(p19()); RCC->INTR = 0; C(p19()); NVIC->IPRR[0] = 1u << 19; C(p19()); RCC->INTR = e; C(p19()); RCC->INTR = e | CLR; C(p19()); NVIC->IPRR[0] = 1u << 19; C(p19()); offs(); SP(); } E();
}

// ------------------------------------------------------------------------------------------------ D3 to D8: HSE
/* PA1 and PA2 as GPIO, b: HSEBYP, o: HSEON. PA1 drives 0, 1 (INDR of PA1 and PA2), PA1 with a pull down, up. PA2 is only an input with a pull while the oscillator runs. */
static void p_pins(void) {
	to_hsi();
	for (int m = 0; m < 4; m++) {
		RCC->CTLR = CTLR0; Delay_Us(20); RCC->CTLR = CTLR0 | (m & 2 ? RCC_HSEBYP : 0); RCC->CTLR = CTLR0 | (m & 2 ? RCC_HSEBYP : 0) | (m & 1 ? RCC_HSEON : 0); Delay_Us(20);
		id(nm(m & 2 ? "hse.pins.byp." : "hse.pins.", m & 1));
		for (int q = 0; q < 2; q++) { set(PA_(2), q); pin(PA_(2), PULL_); for (int l = 0; l < 2; l++) { set(PA_(1), l); pin(PA_(1), OUT_); Delay_Us(50); C(fl(get(PA_(1)))); C(fl(get(PA_(2)))); SP(); } }
		pin(PA_(2), FLOAT_);
		for (int l = 0; l < 2; l++) { set(PA_(1), l); pin(PA_(1), PULL_); Delay_Us(200); C(fl(get(PA_(1)))); SP(); }
		C(fl(RCC->CTLR & RCC_HSERDY)); pin(PA_(1), FLOAT_); E();
	}
}
static void p_ready(void) {
	static const uint8_t arr[] = { 1, 3, 5, 11, 23 };
	to_hsi();
	id("val.hse.up"); for (unsigned i = 0; i < 5; i++) { hse_off(); clk(arr[i]); DS(hse_up(0)); } E();
	id("val.hse.up.byp"); for (unsigned i = 0; i < 5; i++) { hse_off(); clk(arr[i]); RCC->CTLR = CTLR0 | RCC_HSEBYP; DS(hse_up(RCC_HSEBYP)); } E();
	/* against HCLK 12 MHz, HSITRIM 0 and 31 */
	id("val.hse.up.by"); RCC->CFGR0 = DIV(1); hse_off(); clk(3); DS(hse_up(0)); RCC->CFGR0 = 0; for (int i = 0; i < 2; i++) { hse_off(); clk(5); uint32_t w = 1 | TRIM(i ? 31 : 0); RCC->CTLR = w; DS(until(&RCC->CTLR, w | RCC_HSEON, &RCC->CTLR, RCC_HSERDY, RCC_HSERDY, 400000)); } RCC->CTLR = CTLR0; E();
	/* the clock comes 1 ms behind HSEON: the time from the clock on */
	id("val.hse.up.late"); hse_off(); clk(5); clk_off_(); RCC->CTLR = CTLR0 | RCC_HSEON; Delay_Us(1000); HS(RCC->CTLR & RDYS); { uint32_t g = (GPIOA->CFGLR & ~0xf0u) | 0xb0; DS(until(&GPIOA->CFGLR, g, &RCC->CTLR, RCC_HSERDY, RCC_HSERDY, 400000)); } E();
	/* 150 us behind HSEON the clock stops for 50 us */
	id("val.hse.up.gap"); hse_off(); clk(5); RCC->CTLR = CTLR0 | RCC_HSEON; Delay_Us(150); clk_off_(); Delay_Us(50); { uint32_t g = (GPIOA->CFGLR & ~0xf0u) | 0xb0; DS(until(&GPIOA->CFGLR, g, &RCC->CTLR, RCC_HSERDY, RCC_HSERDY, 400000)); } E();
	/* HSEBYP while HSEON = 1: read back, set and cleared; HSEBYP and HSEON in one write */
	id("hse.byp"); hse_off(); clk(5); hse_up(0); RCC->CTLR = CTLR0 | RCC_HSEON | RCC_HSEBYP; HS(RCC->CTLR & ~CAL); RCC->CTLR = CTLR0 | RCC_HSEON; HS(RCC->CTLR & ~CAL); hse_off(); RCC->CTLR = CTLR0 | RCC_HSEON | RCC_HSEBYP; Delay_Us(2000); HS(RCC->CTLR & ~CAL); RCC->CTLR = CTLR0 | RCC_HSEON; Delay_Us(1); HS(RCC->CTLR & ~CAL); E();
	/* the clock goes without the security system: HSERDY; the clock comes back; HSEON = 0 without a clock */
	id("hse.gone"); hse_off(); clk(5); hse_up(0); RCC->INTR = CLR; HS(RCC->CTLR & ~CAL); clk_off_(); Delay_Us(2000); HS(RCC->CTLR & ~CAL); pin(PA_(1), AF_); Delay_Us(100); HS(RCC->CTLR & ~CAL); HS(RCC->INTR); clk_off_(); Delay_Us(100); RCC->CTLR = CTLR0; Delay_Us(10); HS(RCC->CTLR & ~CAL); E();
}
static void s_hse(void) { hse_off(); clk(5); hse_up(0); }
static void p_hseoff(void) { j_w(&RCC->CTLR, CTLR0); }
static void p_hsecyc(void) { j_w(&RCC->CTLR, CTLR0); j_w(&RCC->CTLR, CTLR0 | RCC_HSEON); }

/* the period of PC4 in cycles of HCLK times 100: TIM1 CH4 captures each 8th edge, the DMA counts them. 0: fewer than 10 in the window */
static uint32_t period(void) {
	TIM1->CHCTLR2 = (1 | 3 << 2) << 8; TIM1->CCER |= 0x1000; TIM1->DMAINTENR = TIM_CC4DE; TIM1->CTLR1 |= 1;
	RCC->AHBPCENR = 5; DMA1_Channel4->CFGR = 0; DMA1_Channel4->PADDR = (uint32_t)&TIM1->CNT; DMA1_Channel4->MADDR = (uint32_t)&ts_[0]; DMA1_Channel4->CNTR = 60000; DMA1_Channel4->CFGR = 0x501;
	uint32_t t = SysTick->CNT, a = DMA1_Channel4->CNTR; while (SysTick->CNT - t < 100000) {} uint32_t d = SysTick->CNT - t, n = a - DMA1_Channel4->CNTR;
	DMA1_Channel4->CFGR = 0; TIM1->DMAINTENR = 0; TIM1->CCER &= (uint16_t)~0x1000;
	return n < 10 ? 0 : (d * 25 + n) / (n * 2); /* 100 d / 8 n */
}
static void mco(uint32_t m) { RCC->CFGR0 = (RCC->CFGR0 & ~(7u << 24)) | m << 24; }
static void s_shape(void) { Delay_Us(1); }
static void p_shape(void) { j_w(&TIM1->CNT, 0); }
static void p_freq(void) {
	to_hsi(); pin(PC_(4), AF_);
	/* HSE = HCLK / 6 and / 12 on the MCO, the PLL from it; then the state of the PLL */
	id("mco.hse"); for (int i = 0; i < 2; i++) { hse_off(); RCC->CFGR0 = 1u << 16; clk(i ? 11 : 5); hse_up(0); mco(6); DS(period()); RCC->CTLR |= RCC_PLLON; Delay_Us(500); HS(RCC->CTLR & ~CAL); mco(7); DS(period()); HS(RCC->CFGR0); RCC->CTLR &= ~RCC_PLLON; } E();
	/* the PLL from an HSE without a clock: PLLRDY; what the MCO shows */
	id("pll.dead-hse"); hse_off(); RCC->CFGR0 = 1u << 16; clk(5); hse_up(0); clk_off_(); Delay_Us(100); RCC->CTLR |= RCC_PLLON; Delay_Us(1000); HS(RCC->CTLR & ~CAL); RCC->CTLR = CTLR0; RCC->CTLR = CTLR0 | RCC_PLLON; Delay_Us(1000); HS(RCC->CTLR & ~CAL); E();
	id("val.pll.dead-hse"); for (int i = 0; i < 2; i++) { hse_off(); RCC->CFGR0 = 1u << 16; clk(5); hse_up(0); RCC->CTLR |= RCC_PLLON; Delay_Us(500); if (i) clk_off_(); Delay_Us(200); mco(7); DS(period()); mco(0); } E();
	/* the shape of the output of the PLL from a slow HSE (HCLK / 24), with and without HSEBYP, beside the HSE itself; CNT = 0 at the start */
	for (int i = 0; i < 2; i++) { uint32_t y = i ? RCC_HSEBYP : 0; hse_off(); RCC->CFGR0 = 1u << 16; clk(23); RCC->CTLR = CTLR0 | y; hse_up(y); RCC->CTLR |= RCC_PLLON; Delay_Us(10); setup_ = s_shape; for (uint32_t m = 6; m < 8; m++) { mco(m); Delay_Us(2); trace(nm(nm(i ? "mco.shape.byp." : "mco.shape.", (int)m), 0), p_shape, &GPIOC->INDR, 4, 1, 30); } }
	pin(PC_(4), FLOAT_);
}
/* The failure of the HSE: the clock goes at t, then the time of the NMI and of CSSF; k: entries without a clear. */
static void css(int src, uint32_t cfgr, uint32_t k, uint32_t wait_) {
	(void)src; to_hsi(); hse_off(); nmi_ = 0; keep_ = k; RCC->CFGR0 = cfgr & ~3u; clk(5); hse_up(0); if (cfgr & 1u << 16) RCC->CTLR |= RCC_PLLON; RCC->CTLR |= RCC_CSSON; Delay_Us(500); RCC->INTR = CLR; clocks();
	if (wait_) { RCC->CTLR &= ~RCC_CSSON; clk_off_(); Delay_Us(200); RCC->CTLR |= RCC_CSSON; } else clk_off_();
	uint32_t t = SysTick->CNT; Delay_Us(2000); put(!nmi_ ? ~0u : (int32_t)(tn_ - t) < 0 ? 0 : (tn_ - t) >> 8); put(nmi_); clocks();
}
static void p_css(void) { css(0, 0, 0, 0); }
static void p_css5(void) { css(0, 0, 5, 0); }
static void p_csspll(void) { css(0, 1u << 16, 0, 0); RCC->CTLR = CTLR0 | RCC_HSEON; clk(5); Delay_Us(2000); clocks(); }
static void p_csslate(void) { css(0, 0, 0, 1); }
/* The time from the last clock to the NMI in cycles of HCLK, the smallest and the largest of 16: HSE = 2 MHz with HCLK = HSI / 1, / 2, / 4, then HSE = HCLK / 6 with HCLK = HSI / 1, / 2, / 4.
 * The entry takes the same number of cycles each time: is the rest a number of cycles of HCLK, of the HSI, of the HSE? */
static void p_csstime(void) {
	static const uint8_t ar[] = { 11, 5, 2, 5, 5, 5 }, dv[] = { 0, 1, 3, 0, 1, 3 };
	to_hsi(); uint32_t o[6];
	for (int i = 0; i < 6; i++) {
		uint32_t lo = ~0u, hi = 0;
		for (int k = 0; k < 16; k++) { hse_off(); RCC->CFGR0 = DIV(dv[i]); clk(ar[i]); hse_up(0); nmi_ = 0; RCC->CTLR |= RCC_CSSON; for (int w = 0; w < 200 + 3 * k; w++) asm volatile("nop"); uint32_t t = SysTick->CNT; GPIOA->CFGLR = GPIOA->CFGLR & ~0xf0u; while (SysTick->CNT - t < 1000) {} uint32_t d = nmi_ ? tn_ - t : 999; if (d < lo) lo = d; if (d > hi) hi = d; }
		o[i] = lo << 16 | hi; RCC->CTLR = CTLR0; RCC->CFGR0 = 0; feed();
	}
	Delay_Ms(10); id("val.css.time"); for (int i = 0; i < 6; i++) { DS(o[i] >> 16); D((int)(o[i] & 0xffff)); C('/'); SP(); } E();
}
/* SYSCLK = HSE: the clock of TIM1 is the clock it makes, so the HSE stops at once. With the security system and without; the same through the PLL */
static void sys(uint32_t cfgr) { lsi_on(); to_hsi(); Delay_Us(50); ref_now(); nmi_ = 0; hse_off(); RCC->CFGR0 = cfgr & ~3u; clk(5); hse_up(0); RCC->CTLR |= RCC_CSSON | (cfgr & 1u << 16 ? RCC_PLLON : 0); Delay_Us(100); RCC->INTR = CLR; mark_ = 1; clocks(); RCC->CFGR0 = cfgr; watch(2000); put(nmi_); clocks(); timers_reset(); lsi_on(); put(rel()); }
static void p_syshse(void) { sys(SW(1)); }
static void p_syspll(void) { sys(1u << 16 | SW(2)); }
static void p_syshse0(void) { to_hsi(); hse_off(); clk(5); hse_up(0); clocks(); RCC->CFGR0 = SW(1); Delay_Us(200); clocks(); }
static void p_syspll0(void) { to_hsi(); hse_off(); RCC->CFGR0 = 1u << 16; clk(5); hse_up(0); RCC->CTLR |= RCC_PLLON; Delay_Us(100); clocks(); RCC->CFGR0 = 1u << 16 | SW(2); Delay_Us(20); clocks(); }
/* SYSCLK = HSE, HSERDY = 1, but the clock went long ago */
static void p_sysdead(void) { to_hsi(); hse_off(); clk(5); hse_up(0); clk_off_(); Delay_Us(100); clocks(); RCC->CFGR0 = SW(1); Delay_Us(20); clocks(); }
/* D7: the brake of TIM1: BKIN = PC2 with a weak pull up, active low. The output of CH2 goes, so the HSE stops by itself when MOE falls; BKE 0 and 1, BKP low */
static void p_brake(void) {
	to_hsi(); pin(PC_(2), PULL_); set(PC_(2), 1); NVIC_EnableIRQ(TIM1_BRK_IRQn);
	for (int i = 0; i < 2; i++) { hse_off(); nmi_ = brk_ = 0; clk(5); TIM1->BDTR = (uint16_t)(TIM_MOE | (i ? TIM_BKE : 0)); Delay_Us(5); TIM1->INTFR = 0; TIM1->DMAINTENR = TIM_BIE; hse_up(0); RCC->CTLR |= RCC_CSSON; Delay_Us(50); put(TIM1->BDTR); clk_off_(); Delay_Us(500); put(nmi_); put(TIM1->BDTR); put(brk_); }
	timers_reset(); /* the brake is off before its pin floats */
	pin(PC_(2), FLOAT_);
}

// ------------------------------------------------------------------------------------------------ E: SysTick
#define STK SysTick
static uint32_t cmp_, cnt_0, ctl_0;
static void s_stk(void) { STK->CTLR = 0; STK->SR = 0; STK->CNT = cnt_0; STK->CMP = cmp_; STK->SR = 0; }
static void p_go(void) { j_w(&STK->CTLR, ctl_0); }
static void tr(const char *n, uint32_t ctl, uint32_t cnt, uint32_t cmp, int len) {
	ctl_0 = ctl; cnt_0 = cnt; cmp_ = cmp; setup_ = s_stk;
	trace(cat(n, ".cnt"), p_go, &STK->CNT, 0, 0xff, len); trace(cat(n, ".sr"), p_go, &STK->SR, 0, 1, len);
}
static void group_e1(void) {
	tr("stk.free", 5, 0, 0x1000, 8);
	tr("stk.re3", 0xd, 0, 3, 16);
	tr("stk.re1", 0xd, 0, 1, 12);
	tr("stk.re0", 0xd, 0, 0, 12);
	tr("stk.one3", 5, 0, 3, 12);
	tr("stk.zero", 5, 0, 0, 6);          /* CMP = CNT at the start */
	tr("stk.same5", 5, 5, 5, 8); tr("stk.same5.re", 0xd, 5, 5, 16);
	tr("stk.above.re", 0xd, 9, 5, 12);   /* CNT > CMP with STRE */
	tr("stk.wrap", 5, 0xfffffffd, 1, 12);
	tr("stk.wrap.re", 0xd, 0xfffffffd, 0xffffffff, 12);
}
/* a store behind n(k) cycles of counting: the registers 1 us later */
static void after(const char *n, uint32_t ctl, uint32_t cnt, uint32_t cmp, volatile uint32_t *a, uint32_t v0, int step, int len, const volatile uint32_t *see, uint32_t mask) {
	id(n);
	for (int k = 0; k < len; k++) { cnt_0 = cnt; cmp_ = cmp; s_stk(); j_start(); j_w(&STK->CTLR, ctl); j_n(step ? 6 : k); j_w(a, v0 + (uint32_t)(step * k)); j_n(14); j_r(see); j_go(); if (mask > 15 && k) C(','); H(r[0] & mask); }
	E();
}
static void group_e2(void) {
	STK->CTLR = 0; STK->SR = 0;
	/* stopped: CMP written to the value of CNT, CNT to the value of CMP */
	id("stk.stopped"); STK->CNT = 5; STK->CMP = 9; STK->SR = 0; STK->CMP = 5; HS(STK->SR); STK->CNT = 4; STK->SR = 0; STK->CNT = 5; HS(STK->SR); STK->CTLR = 4; HS(STK->SR); STK->CTLR = 0; E();
	after("stk.cmp-to", 5, 0, 0x1000, &STK->CMP, 0, 1, 16, &STK->SR, 1);      /* running, CMP = 0 ... 15 written at one time */
	after("stk.cnt-to", 5, 0, 20, &STK->CNT, 12, 1, 12, &STK->SR, 1);         /* running, CNT = 12 ... 23 with CMP = 20 */
	after("stk.cnt-run", 5, 0, 0x1000, &STK->CNT, 0x40, 0, 6, &STK->CNT, 0xff);
	after("stk.clear", 5, 0, 10, &STK->SR, 0, 0, 16, &STK->SR, 1);            /* SR = 0 around the match */
	after("stk.clear-ff", 5, 0, 10, &STK->SR, ~1u, 0, 16, &STK->SR, 1);
	after("stk.one", 5, 0, 10, &STK->SR, 1, 0, 16, &STK->SR, 1);
	after("stk.stop", 5, 0, 0x1000, &STK->CTLR, 4, 0, 6, &STK->CNT, 0xff);
	after("stk.stop-match", 5, 0, 10, &STK->CTLR, 4, 0, 16, &STK->SR, 1);
	id("stk.sr"); s_stk(); STK->SR = 1; HS(STK->SR); STK->SR = ~0u; HS(STK->SR); cnt_0 = 0; cmp_ = 3; s_stk(); STK->CTLR = 5; HS(STK->SR); STK->SR = 1; HS(STK->SR); STK->SR = 2; HS(STK->SR); E();
	/* E8: the bits, the holes, bytes */
	STK->CTLR = 0; STK->SR = 0; STK->CNT = 0; STK->CMP = ~0u;
	id("stk.hold"); STK->CTLR = 0x7ffffffeu; HS(STK->CTLR); STK->CTLR = ~0u; HS(STK->CTLR); STK->CTLR = 0; HS(STK->CTLR); NVIC->IPRR[0] = 1u << 14; STK->SR = 0; volatile uint32_t *b = (volatile uint32_t *)0xe000f000; for (int i = 3; i < 8; i++) if (i != 4) { b[i] = ~0u; HS(b[i]); b[i] = 0; } E();
	static const char *const rn[] = { "ctlr", "sr", "cnt", "", "cmp" };
	for (int q = 0; q < 5; q++) {
		if (q == 3) continue;
		id(cat("stk.w.", rn[q]));
		for (int i = 0; i < 6; i++) { STK->CTLR = 0; if (q == 1) { cnt_0 = 0; cmp_ = 0; s_stk(); STK->CTLR = 5; for (volatile int w = 0; w < 5; w++) {} STK->CTLR = 0; } else b[q] = 0x11223344u & (q ? ~0u : 0); if (i < 4) ((volatile uint8_t *)&b[q])[i] = q == 1 ? 0 : 0x0c; else ((volatile uint16_t *)&b[q])[i - 4] = q == 1 ? 0 : 0x660c; HS(b[q]); }
		E();
	}
	id("stk.r"); STK->CTLR = 0; STK->CNT = 0x11223344; for (int i = 0; i < 4; i++) HS(((volatile uint8_t *)&STK->CNT)[i]); for (int i = 0; i < 2; i++) HS(((volatile uint16_t *)&STK->CNT)[i]); E();
	STK->CNT = 0; STK->CTLR = 5;
}
/* E1 with HCLK/8. TIM2 counts 0 to 7 all the time: the phase of HCLK. For each phase: how many cycles behind a store (`none`: a nop) the next tick of CNT comes.
 * f: the number depends on the phase, the prescaler runs freely; r: it does not, the store resets the prescaler. val: the smallest number, the largest, the sum of all 8. */
static void phase(const char *n, uint32_t ctl, volatile uint32_t *a, uint32_t v) {
	uint8_t p_[8]; uint32_t seen = 0;
	for (int i = 0; i < 8; i++) p_[i] = 31;
	for (int k = 0; k < 14; k++) {
		seen = 0;
		for (int t = 0; t < 400 && seen != 0xff; t++) {
			STK->CTLR = 0; STK->CNT = 0x100; STK->CMP = 0x1000; STK->CTLR = ctl;
			for (int w = t % 11; w; w--) asm volatile("nop");
			if (t & 1) asm volatile(".option push\n.option norvc\n nop\n.option pop");
			j_start(); j_r(&TIM2->CNT); j_r(&STK->CNT); if (a) j_w(a, v); else j_n(1); j_n(k); j_r(&STK->CNT); j_go();
			int i = (int)(r[0] & 7); seen |= 1u << i;
			if (p_[i] == 31 && r[2] != (a == &STK->CNT ? v : r[1])) p_[i] = (uint8_t)k;
		}
	}
	uint32_t lo = 31, hi = 0, sum = 0; for (int i = 0; i < 8; i++) { sum += p_[i]; if (p_[i] < lo) lo = p_[i]; if (p_[i] > hi) hi = p_[i]; }
	id(n); C(hi - lo > 2 ? 'f' : 'r'); E(); id(cat("val.", n)); DS(lo); DS(hi); D((int)sum); E();
}
static void group_e3(void) {
	timers_reset(); TIM2->ATRLR = 7; TIM2->CTLR1 = 1;
	phase("div8.none", 1, 0, 0);
	phase("div8.cnt", 1, &STK->CNT, 0);
	phase("div8.ctlr", 1, &STK->CTLR, 1);
	phase("div8.ctlr9", 1, &STK->CTLR, 9);
	phase("div8.start", 0, &STK->CTLR, 1);
	phase("div8.cmp", 1, &STK->CMP, 0x2000);
	phase("div8.sr", 1, &STK->SR, 0);
	phase("div8.from-hclk", 4, &STK->CTLR, 1);
	/* to HCLK while it runs */
	phase("div8.to-hclk", 1, &STK->CTLR, 5);
	/* the period with STRE at HCLK/8: matches for CMP = 0 (only: many), 3, 9, 99 in 60 000 cycles */
	id("val.div8.period"); for (int i = 0; i < 4; i++) { static const uint8_t cm[] = { 0, 3, 9, 99 }; STK->CTLR = 0; STK->CNT = 0; STK->CMP = cm[i]; STK->SR = 0; STK->CTLR = 9; timers_reset(); TIM2->ATRLR = 0xffff; TIM2->CTLR1 = 1; uint32_t n = 0; while (TIM2->CNT < 60000) if (STK->SR) { STK->SR = 0; n++; } DS((cm[i] == 0 ? n > 100 : n)); } E();
	/* pairs (SR, CNT) and (CNT, SR) seen around a match at HCLK/8, CMP = 3 */
	uint32_t m1 = 0, m2 = 0;
	for (int k = 0; k < 40; k++) for (int q = 0; q < 2; q++) for (int w = 0; w < 4; w++) { STK->CTLR = 0; STK->CNT = 1; STK->CMP = 3; STK->SR = 0; for (int x = w; x; x--) asm volatile("nop"); j_start(); j_w(&STK->CTLR, 1); j_n(k); if (q) { j_r(&STK->CNT); j_r(&STK->SR); } else { j_r(&STK->SR); j_r(&STK->CNT); } j_go(); if (q) m2 |= 1u << ((r[0] & 7) * 2 + (r[1] & 1)); else m1 |= 1u << ((r[1] & 7) * 2 + (r[0] & 1)); }
	id("div8.pairs"); HS(m1); HS(m2); E();
	STK->CTLR = 5;
}

/* The handler of SysTick: a C function, or code in the SRAM (E6, D2). tp is free: no code of this program uses it outside of the sequences */
uint32_t hc_[20] __attribute__((used));
void SysTick_Handler(void) __attribute__((naked));
void SysTick_Handler(void) { asm volatile("lui tp, %hi(hc_)\n jr %lo(hc_)(tp)"); }
static void h_c(void) __attribute__((interrupt));
static void h_c(void) { if (++n12_ > keep_) STK->SR = 0; if (n12_ > 20) STK->CTLR = 5; }
static void h_call(void) { uint32_t a = (uint32_t)h_c; hc_[0] = ((a + 0x800) & 0xfffff000) | 4u << 7 | 0x37; hc_[1] = (a & 0xfff) << 20 | 4u << 15 | 0x67; asm volatile("fence"); }
/* n12_++, SR = 0, n nops, mret */
static void h_clear(int n) {
	uint32_t a = (uint32_t)&n12_, o = a & 0xfff; int i = 0;
	hc_[i++] = 0x34051073;                                             /* csrw mscratch, a0 */
	hc_[i++] = ((a + 0x800) & 0xfffff000) | 10u << 7 | 0x37;           /* lui a0, n12_ */
	hc_[i++] = o << 20 | 10u << 15 | 2u << 12 | 4u << 7 | 3;           /* lw tp, n12_ */
	hc_[i++] = 1u << 20 | 4u << 15 | 4u << 7 | 0x13;                   /* addi tp, tp, 1 */
	hc_[i++] = (o >> 5) << 25 | 4u << 20 | 10u << 15 | 2u << 12 | (o & 31) << 7 | 0x23; /* sw tp, n12_ */
	hc_[i++] = 0x34002573;                                             /* csrr a0, mscratch */
	hc_[i++] = 0xe000f237;                                             /* lui tp, 0xe000f */
	hc_[i++] = 0x00022223;                                             /* sw x0, 4(tp) */
	while (n--) hc_[i++] = 0x13;
	hc_[i++] = 0x30200073;
	asm volatile("fence");
}
static int pend12(void) { return NVIC->IPR[0] >> 12 & 1; }
static void nops(void) { for (int i = 0; i < 20; i++) asm volatile("nop"); }
static void match(uint32_t ctl) { STK->CTLR = ctl & ~1u; STK->CNT = 0; STK->CMP = 10; STK->SR = 0; NVIC->IPRR[0] = 1u << 12; n12_ = 0; STK->CTLR = ctl; nops(); }
static void group_e5(void) {
	h_call();
	/* entries: the handler clears; it clears only behind 5 entries */
	NVIC_EnableIRQ(SysTick_IRQn);
	id("irq.once"); keep_ = 0; match(7); DS(n12_); HS(STK->SR); E();
	id("irq.level"); keep_ = 5; match(7); nops(); nops(); nops(); nops(); nops(); nops(); nops(); DS(n12_); HS(STK->SR); STK->CTLR = 5; STK->SR = 0; E();
	/* CNTIF stands, then STIE; then also with the counter stopped */
	id("irq.late"); keep_ = 0; match(5); DS(n12_); STK->CTLR = 7; nops(); DS(n12_); HS(STK->SR); match(5); STK->CTLR = 4; STK->CTLR = 6; nops(); DS(n12_); HS(STK->SR); E();
	NVIC_DisableIRQ(SysTick_IRQn);
	/* pending in the PFIC behind the match; behind IPRR while CNTIF stands; behind SR = 0; a match, SR = 0: still pending?; behind STIE = 0 */
	id("irq.pend"); match(7); C(fl(pend12())); NVIC->IPRR[0] = 1u << 12; nops(); C(fl(pend12())); STK->SR = 0; nops(); C(fl(pend12())); NVIC->IPRR[0] = 1u << 12; nops(); C(fl(pend12())); SP(); match(7); STK->SR = 0; nops(); C(fl(pend12())); SP(); match(7); STK->CTLR = 5; nops(); C(fl(pend12())); NVIC->IPRR[0] = 1u << 12; E();
	NVIC_EnableIRQ(SysTick_IRQn);
	id("irq.late-clear"); for (int n = 0; n < 8; n++) { h_clear(n); match(7); DS(n12_); } E();
	NVIC_DisableIRQ(SysTick_IRQn); STK->CTLR = 5; STK->SR = 0;
}

// ------------------------------------------------------------------------------------------------ F: MCO on PC4
/* edges on line 4: rising and falling */
static void edges4(void) { AFIO->EXTICR = (AFIO->EXTICR & ~0x300u) | 0x200; for (int f = 0; f < 2; f++) { EXTI->RTENR = f ? 0 : 0x10; EXTI->FTENR = f ? 0x10 : 0; EXTI->INTENR = 0x10; Delay_Us(1); EXTI->INTFR = 0x10; Delay_Us(5); C(fl(EXTI->INTFR)); } EXTI->INTENR = EXTI->RTENR = EXTI->FTENR = 0; EXTI->INTFR = 0x10; }
static void p_mco(void) {
	/* F1: each code with HCLK 48 MHz, the PLL on, the HSE off: edges, then who holds the pin when there are none, the period in cycles times 100 */
	id("mco.code"); for (uint32_t m = 0; m < 8; m++) { mco(m); pin(PC_(4), AF_); edges4(); C(level(PC_(4))); pin(PC_(4), AF_); C('/'); D((int)period()); SP(); } E();
	/* F3: sources that do not run, SYSCLK = HSI */
	to_hsi(); id("mco.off"); for (int i = 0; i < 4; i++) { RCC->CTLR = CTLR0 | (i == 2 ? RCC_HSEON : 0); if (i == 3) { clk(5); hse_up(0); clk_off_(); } mco(i == 1 ? 7 : 6); pin(PC_(4), AF_); edges4(); C(level(PC_(4))); SP(); } hse_off(); pin(PA_(1), FLOAT_); E();
	/* SYSCLK = HSI: 4, 5; the PLL beside it */
	id("mco.hsi"); RCC->CTLR = CTLR0 | RCC_PLLON; for (uint32_t m = 4; m < 8; m++) { mco(m); pin(PC_(4), AF_); edges4(); SP(); } RCC->CTLR = CTLR0; E();
	to_pll(0);
	/* F2: the modes of the pin with MCO = HSI: CNF and MODE */
	mco(5); id("mco.mode"); for (int m = 0; m < 16; m++) { if (m == 12) continue; pin(PC_(4), m); set(PC_(4), 0); H((uint32_t)m); C('='); edges4(); SP(); } E();
	pin(PC_(4), AF_); id("mco.clocks"); RCC->APB2PCENR &= ~RCC_APB2Periph_GPIOC; edges4(); RCC->APB2PCENR |= RCC_APB2Periph_GPIOC; SP(); RCC->APB2PCENR &= ~RCC_APB2Periph_AFIO; edges4(); RCC->APB2PCENR |= RCC_APB2Periph_AFIO; E();
	mco(0); pin(PC_(4), FLOAT_);
}
/* F5: the ADC sees PC4 (channel 2) with the slowest output: a fast clock does not reach the full swing. The smallest and largest of 64 codes */
static char sw_;
static void swing(void) { uint32_t lo = ~0u, hi = 0; Delay_Us(20); for (int i = 0; i < 64; i++) { ADC1->CTLR2 |= ADC_SWSTART; while (!(ADC1->STATR & ADC_EOC)) {} uint32_t v = ADC1->RDATAR; if (v < lo) lo = v; if (v > hi) hi = v; for (int w = i % 7; w; w--) asm volatile("nop"); } DS(lo); DS(hi); C('/'); SP(); sw_ = hi - lo > 100 ? 's' : 'f'; }
static void p_swing(void) {
	RCC->APB2PCENR |= RCC_APB2Periph_ADC1; ADC1->CTLR1 = 1u << 25; ADC1->SAMPTR2 = 0; ADC1->RSQR1 = 0; ADC1->RSQR3 = 2; ADC1->CTLR2 = ADC_ADON; Delay_Us(10); ADC1->CTLR2 = ADC_ADON | 7 << 17 | ADC_EXTTRIG;
	to_hsi(); clk(5); hse_up(0); /* HSE = 4 MHz: what a slow clock looks like */
	char seen[6]; seen[5] = 0;
	for (int s = 1; s < 4; s++) { pin(PC_(4), 8 | s); id(nm("val.mco.swing.", s)); int n = 0; for (uint32_t d = 0; d < 6; d += 5) { RCC->CFGR0 = DIV(d); mco(4); swing(); seen[n++] = sw_; mco(5); swing(); seen[n++] = sw_; if (d == 0) { mco(6); swing(); seen[n++] = sw_; } } RCC->CFGR0 = 0; E(); }
	id("mco.sysclk"); S(seen); E(); /* f fast, s slow: SYSCLK, HSI, HSE with HCLK = SYSCLK; SYSCLK, HSI with HCLK = SYSCLK / 6 */
	pin(PC_(4), FLOAT_);
}
/* F4: the HSE (HCLK / 24, its edges known from TIM1) is put on the pin at four phases and taken away: the level k cycles behind the write */
static uint32_t ph_, on_;
static void s_gate(void) { mco(on_ ? 0 : 6); TIM1->CNT = 0; }
static void p_gate(void) { j_w(&TIM1->CNT, 0); j_n((int)ph_); j_w(&RCC->CFGR0, on_ ? 6u << 24 : 0); }
static void p_switch(void) {
	to_hsi(); hse_off(); clk(23); hse_up(0); setup_ = s_gate;
	pin(PC_(4), AF_); on_ = 2; ph_ = 0; { j_start(); } 
	for (on_ = 0; on_ < 2; on_++) for (ph_ = 0; ph_ < 24; ph_ += 6) trace(nm(on_ ? "mco.on." : "mco.off.", (int)ph_), p_gate, &GPIOC->INDR, 4, 1, 30);
	mco(0); pin(PC_(4), FLOAT_); hse_off(); pin(PA_(1), FLOAT_);
}

static void p_hse2(void) { to_hsi(); setup_ = s_hse; trace("hse.off.trace", p_hseoff, &RCC->CTLR, 17, 1, 40); trace("hse.off-on.trace", p_hsecyc, &RCC->CTLR, 17, 1, 40); hse_off(); pin(PA_(1), FLOAT_); }
static void p_stk(void) { group_e1(); }
static void p_stk2(void) { group_e2(); }
static void p_stk3(void) { group_e3(); }
static const phase_t ph[] = {
	{ 0, p_flags, 0 }, { 0, p_pins, 8000 }, { 0, p_ready, 8000 }, { 0, p_hse2, 8000 }, { 0, p_freq, 8000 },
	{ "css.hsi", p_css, 500 }, { "css.keep", p_css5, 500 }, { "css.pll", p_csspll, 500 }, { "css.late", p_csslate, 500 },
	{ 0, p_csstime, 8000 }, { "css.sys-hse", p_syshse, 500 }, { "css.sys-pll", p_syspll, 500 }, { "hse.sys", p_syshse0, 500 }, { "hse.sys-pll", p_syspll0, 500 }, { "hse.sys-dead", p_sysdead, 500 }, { "css.brake", p_brake, 500 },
	{ 0, p_stk, 8000 }, { 0, p_stk2, 8000 }, { 0, p_stk3, 8000 }, { 0, group_e5, 8000 },
	{ 0, p_mco, 8000 }, { 0, p_swing, 8000 }, { 0, p_switch, 8000 },
};

int main(void) {
	phases(ph, sizeof(ph) / sizeof(ph[0]));
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
