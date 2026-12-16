// GPIO, AFIO and EXTI of the chip, first half (M16): docs/PRUZKUM-PERIFERII.md 4, groups A (registers), B (modes of a pin, the path of the input) and C (AFIO).
// Output: GPIOPROBE <case> <values>. The bits of PD1 (SWIO) and PD7 (NRST) in CFGLR and OUTDR stay as after a reset, SWCFG is never written, the reserved pins are
// inputs with a weak pull at most.
#include "../probe_common/gpio.h"

// ------------------------------------------------------------------------------------------------ A: registers
/* the configuration p without a drive on the reserved pins, PD1 and PD7 floating */
static uint32_t safe(int port, uint32_t p) {
	if (port == 0) return p;
	uint32_t in = port == 2 ? 0xfff00ff0 : 0x0ff00000; /* PC1, 2, 5, 6, 7; PD5, 6 */
	p &= ~(in & 0x33333333);
	if (port == 3) p = (p & ~0xf00000f0) | 0x40000040;
	return p;
}
static GPIO_TypeDef *gp(int port) { return port_(port << 4); }
static const uint8_t ports_[] = { 0, 2, 3 };
static const char pn_[] = "a?cd";
static void ncase(const char *s, int port) { id(s); len_--; C('.'); C(pn_[port]); SP(); }

static void group_a1(void) {
	/* after a reset: CFGLR, the place of CFGHR, OUTDR, BSHR, BCR, LCKR, the word behind */
	for (int i = 0; i < 3; i++) { ncase("reset", ports_[i]); for (int o = 0; o < 0x20; o += 4) if (o != 8) HS(REG(gp(ports_[i]), o)); E(); }
	id("reset.afio"); for (int o = 0; o < 0x20; o += 4) HS(REG(AFIO_BASE, o)); E();
	id("reset.exti"); for (int o = 0; o < 0x20; o += 4) HS(REG(EXTI_BASE, o)); E();
	static const uint32_t pat[] = { 0xffffffff, 0, 0x33333333, 0x88888888, 0xcccccccc, 0x76543210, 0x44444444 };
	for (int i = 0; i < 3; i++) {
		int n = ports_[i];
		GPIO_TypeDef *g = gp(n);
		ncase("cfglr", n); for (unsigned k = 0; k < 7; k++) { uint32_t w = safe(n, pat[k]); g->CFGLR = w; H(w ^ g->CFGLR); SP(); } E();
		ncase("outdr", n); g->OUTDR = n == 3 ? 0xffffff7d : 0xffffffff; HS(g->OUTDR); g->OUTDR = 0; HS(g->OUTDR); REG(g, 4) = 0xffffffff & (n == 3 ? 0x7fffff7d : ~0u); HS(REG(g, 4)); REG(g, 8) = 0x7d; HS(g->OUTDR); E();
	}
	GPIOA->LCKR = 0xfffffeff; id("lckr.hold"); HS(GPIOA->LCKR); GPIOA->LCKR = 0; HS(GPIOA->LCKR); E();
	/* the pins that the chip does not have: pulls, outputs */
	id("missing"); GPIOA->CFGLR = 0x88888888; GPIOA->OUTDR = 0xff; Delay_Us(20); HS(GPIOA->INDR); GPIOA->OUTDR = 0; Delay_Us(20); HS(GPIOA->INDR);
	GPIOA->CFGLR = 0x33333333; GPIOA->OUTDR = 0xff; Delay_Us(2); HS(GPIOA->INDR); GPIOA->OUTDR = 0; Delay_Us(2); HS(GPIOA->INDR); GPIOA->CFGLR = 0x44444444; E();
	/* bits 26:24 (SWCFG) stay 0 */
	id("pcfr1"); AFIO->PCFR1 = 0xf8ffffff; HS(AFIO->PCFR1); AFIO->PCFR1 = 0; HS(AFIO->PCFR1); E();
	id("exticr"); AFIO->EXTICR = ~0u; HS(AFIO->EXTICR); REG(AFIO_BASE, 0) = ~0u; HS(REG(AFIO_BASE, 0)); REG(AFIO_BASE, 12) = ~0u; HS(REG(AFIO_BASE, 12)); AFIO->EXTICR = REG(AFIO_BASE, 0) = REG(AFIO_BASE, 12) = 0; HS(AFIO->EXTICR); E();
	id("exti"); for (int o = 0; o < 0x14; o += 4) { REG(EXTI_BASE, o) = ~0u; HS(REG(EXTI_BASE, o)); } HS(EXTI->INTFR); for (int o = 0; o < 0x14; o += 4) { REG(EXTI_BASE, o) = 0; HS(REG(EXTI_BASE, o)); } HS(EXTI->INTFR); EXTI->INTFR = ~0u; HS(EXTI->INTFR); E();
}

/* narrow writes: the register at `a` gets `pre` through the address `pa` first, then the byte or halfword w is written to every place, `show` is read */
static void narrow(const char *what, uint32_t a, uint32_t pa, uint32_t pre, uint32_t b, uint32_t h, uint32_t show) {
	id(what);
	for (int i = 0; i < 6; i++) {
		R32(pa) = pre;
		if (i < 4) *(volatile uint8_t *)(a + i) = (uint8_t)b; else *(volatile uint16_t *)(a + 2 * (i - 4)) = (uint16_t)h;
		HS(R32(show));
	}
	E();
}
#define GA(o) (GPIOA_BASE + (o))
static void group_a2(void) {
	narrow("w.cfglr", GA(0), GA(0), 0x44444444, 0x81, 0x8321, GA(0)); GPIOA->CFGLR = 0x44444444;
	narrow("w.outdr", GA(0xc), GA(0xc), 0x5a, 0xa3, 0x91a3, GA(0xc));
	narrow("w.bshr", GA(0x10), GA(0xc), 0x0f, 0x3c, 0x123c, GA(0xc));
	narrow("w.bcr", GA(0x14), GA(0xc), 0xff, 0x3c, 0x123c, GA(0xc));
	GPIOA->OUTDR = 0;
	narrow("w.lckr", GA(0x18), GA(0x18), 0, 0x3c, 0x123c, GA(0x18)); GPIOA->LCKR = 0;
	narrow("w.pcfr1", AFIO_BASE + 4, AFIO_BASE + 4, 0, 0xf8, 0xf8e0, AFIO_BASE + 4); AFIO->PCFR1 = 0;
	narrow("w.exticr", AFIO_BASE + 8, AFIO_BASE + 8, 0x5555, 0xa3, 0x91a3, AFIO_BASE + 8); AFIO->EXTICR = 0;
	narrow("w.intenr", EXTI_BASE, EXTI_BASE, 0x155, 0xa3, 0x91a3, EXTI_BASE); 
	narrow("w.rtenr", EXTI_BASE + 8, EXTI_BASE + 8, 0x155, 0xa3, 0x91a3, EXTI_BASE + 8); EXTI->RTENR = 0;
	EXTI->INTENR = 0x3ff;
	id("w.swievr"); for (int i = 0; i < 6; i++) { EXTI->SWIEVR = 0; EXTI->INTFR = 0x3ff; if (i < 4) ((volatile uint8_t *)&EXTI->SWIEVR)[i] = 0xa3; else ((volatile uint16_t *)&EXTI->SWIEVR)[i - 4] = 0x91a3; HS(EXTI->SWIEVR); HS(EXTI->INTFR); } E();
	id("w.intfr"); for (int i = 0; i < 6; i++) { EXTI->SWIEVR = 0; EXTI->SWIEVR = 0x3ff; Delay_Us(1); if (i < 4) ((volatile uint8_t *)&EXTI->INTFR)[i] = 0xa3; else ((volatile uint16_t *)&EXTI->INTFR)[i - 4] = 0x91a3; HS(EXTI->INTFR); HS(EXTI->SWIEVR); } E();
	ex_off(); EXTI->SWIEVR = 0;
	id("r.cfglr"); GPIOA->CFGLR = 0x84c48404; for (int i = 0; i < 4; i++) HS(((volatile uint8_t *)&GPIOA->CFGLR)[i]); HS(((volatile uint16_t *)&GPIOA->CFGLR)[0]); HS(((volatile uint16_t *)&GPIOA->CFGLR)[1]); GPIOA->CFGLR = 0x44444444; E();
}

static void clk_off(uint32_t m) { RCC->APB2PCENR &= ~m; }
static void clk_on(uint32_t m) { RCC->APB2PCENR |= m; }
static void group_a3(void) {
	/* port A without its clock: what do reads give (the last one before, another port between), are writes lost? */
	GPIOA->CFGLR = 0x44444834; GPIOA->OUTDR = 0x25; GPIOC->CFGLR = 0x44444844;
	id("clock.read"); HS(GPIOA->CFGLR); clk_off(IOP(PA_(0))); HS(GPIOA->OUTDR); HS(GPIOA->CFGLR); HS(GPIOC->CFGLR); HS(GPIOA->CFGLR); clk_on(IOP(PA_(0))); HS(GPIOA->OUTDR); clk_off(IOP(PA_(0))); HS(GPIOA->CFGLR); HS(GPIOA->INDR); clk_on(IOP(PA_(0))); E();
	id("clock.write"); clk_off(IOP(PA_(0))); GPIOA->CFGLR = 0x44444444; GPIOA->BSHR = 0x42; clk_on(IOP(PA_(0))); HS(GPIOA->CFGLR); HS(GPIOA->OUTDR); clk_off(IOP(PA_(0))); GPIOA->OUTDR = 0x11; GPIOA->BCR = 4; GPIOA->LCKR = 0x7; clk_on(IOP(PA_(0))); HS(GPIOA->OUTDR); HS(GPIOA->LCKR); GPIOA->LCKR = 0; E();
	GPIOA->CFGLR = GPIOC->CFGLR = 0x44444444; GPIOA->OUTDR = 0;
	/* does the pin go on driving? the level of PC4 seen by the ADC: output 0 and 1, pulls, then the output of TIM1 that changes while the port stands */
	id("clock.pin");
	for (int m = 0; m < 2; m++) for (int l = 0; l < 2; l++) { pin(PC_(4), m ? PULL_ : OUT_); set(PC_(4), l); Delay_Us(20); clk_off(IOP(PC_(4))); C(lv(PC_(4))); set(PC_(4), !l); Delay_Us(20); C(lv(PC_(4))); clk_on(IOP(PC_(4))); C(lv(PC_(4))); SP(); }
	timers_reset(); tim_on(TIM1); frc(TIM1, 4, 0); TIM1->CCER = 0x1000; pin(PC_(4), AF_); clk_off(IOP(PC_(4))); C(lv(PC_(4))); frc(TIM1, 4, 1); C(lv(PC_(4))); clk_on(IOP(PC_(4))); E();
	timers_reset(); pin(PC_(4), FLOAT_);
	/* AFIO and EXTI without AFIOEN */
	AFIO->EXTICR = 0x1234; AFIO->PCFR1 = 0x100; EXTI->RTENR = 0x81;
	id("clock.afio"); HS(AFIO->EXTICR); clk_off(RCC_APB2Periph_AFIO); HS(AFIO->PCFR1); HS(EXTI->RTENR); HS(AFIO->EXTICR); AFIO->EXTICR = 0x4321; AFIO->PCFR1 = 0x200; EXTI->RTENR = 0x18; EXTI->INTENR = 1; EXTI->SWIEVR = 1; HS(EXTI->INTFR); clk_on(RCC_APB2Periph_AFIO); HS(AFIO->EXTICR); HS(AFIO->PCFR1); HS(EXTI->RTENR); HS(EXTI->INTENR); HS(EXTI->INTFR); E();
	AFIO->EXTICR = AFIO->PCFR1 = 0; ex_off(); EXTI->SWIEVR = 0;
}
static void prst(uint32_t m) { RCC->APB2PRSTR |= m; }
static void prst_end(uint32_t m) { RCC->APB2PRSTR &= ~m; }
static void group_a4(void) {
	for (int i = 0; i < 3; i++) {
		int n = ports_[i];
		GPIO_TypeDef *g = gp(n);
		g->CFGLR = safe(n, 0x88888888); g->OUTDR = n == 3 ? 0x7d : 0xff; g->LCKR = 0x55;
		ncase("rst", n); HS(g->CFGLR); HS(g->OUTDR); HS(g->LCKR); prst(4u << n); HS(g->CFGLR); HS(g->OUTDR); HS(g->LCKR); g->OUTDR = 0x44; HS(g->OUTDR); prst_end(4u << n); HS(g->CFGLR); HS(g->OUTDR); HS(g->LCKR); E();
		g->OUTDR = 0;
	}
	AFIO->EXTICR = 0x1234; AFIO->PCFR1 = 0x100; EXTI->RTENR = 0x81; EXTI->INTENR = 1; EXTI->SWIEVR = 1; Delay_Us(1);
	id("rst.afio"); HS(AFIO->EXTICR); HS(AFIO->PCFR1); HS(EXTI->RTENR); HS(EXTI->INTFR); prst(RCC_AFIORST); HS(AFIO->EXTICR); HS(EXTI->RTENR); HS(EXTI->INTFR); prst_end(RCC_AFIORST); HS(AFIO->EXTICR); HS(AFIO->PCFR1); HS(EXTI->RTENR); HS(EXTI->INTENR); HS(EXTI->SWIEVR); HS(EXTI->INTFR); E();
	AFIO->EXTICR = AFIO->PCFR1 = 0; ex_off(); EXTI->SWIEVR = 0;
}
static void group_a5(void) {
	id("bshr"); GPIOA->BSHR = 0x00060000; HS(GPIOA->OUTDR); GPIOA->BSHR = 0x00020006; HS(GPIOA->OUTDR); GPIOA->BSHR = 0x00060002; HS(GPIOA->OUTDR); GPIOA->BCR = 0xfffffffd; HS(GPIOA->OUTDR); GPIOA->BCR = 2; HS(GPIOA->OUTDR); GPIOA->BSHR = 0xff00ff00; HS(GPIOA->OUTDR); E();
	/* in the input mode the bits choose the pull */
	id("pull"); for (int i = 0; i < 2; i++) { int p = i ? PC_(3) : PD_(3); pin(p, PULL_); set(p, 1); Delay_Us(20); C((char)('0' + get(p))); port_(p)->BCR = 1u << (p & 15); Delay_Us(20); C((char)('0' + get(p))); port_(p)->BSHR = 0x10001u << (p & 15); Delay_Us(20); C((char)('0' + get(p))); SP(); pin(p, FLOAT_); set(p, 0); } E();
}

// ------------------------------------------------------------------------------------------------ B: modes of a pin
static int cnt(int m) { return m ? (int)(TIM2->CNT) : (int)(TIM1->CNT); }
static void group_b1(void) {
	/* PD4, driven from inside, in every input mode (analog, floating, pull, reserved), OUTDR 0 and 1: INDR and the ADC for both levels */
	opa_on(0);
	for (int m = 0; m < 4; m++) { pin(PD_(4), m << 2); id(nm("in.", m << 2)); for (int o = 0; o < 2; o++) { set(PD_(4), o); for (int l = 0; l < 2; l++) { opa_lv(l); Delay_Us(15); both(PD_(4)); } } E(); }
	opa_off(); pin(PD_(4), FLOAT_); set(PD_(4), 0);
	/* does the reserved mode have a pull? the pin is charged to the other level before; OUTDR 0 and 1 */
	id("z.reserved"); for (int i = 0; i < 4; i++) { int p = PD_(3); set(p, !(i & 1)); pin(p, OUT_); Delay_Us(2); pin(p, 0xc); set(p, i & 1); Delay_Us(20); C((char)('0' + get(p))); } E(); pin(PD_(3), FLOAT_);
	/* the outputs: push-pull 0 and 1, open drain 0, three speeds; INDR, the ADC */
	for (int s = 1; s < 4; s++) { id(nm("out.", s)); for (int i = 0; i < 3; i++) { int p = PD_(4); set(p, i == 1); pin(p, s | (i == 2 ? 4 : 0)); Delay_Us(5); both(p); } E(); }
	pin(PD_(4), FLOAT_);
	/* B5: open drain with 1 to an input with a pull: OUTDR chooses it; the other way round */
	id("od-pull"); for (int l = 0; l < 2; l++) { int p = PD_(3); set(p, l); pin(p, OD_); Delay_Us(2); pin(p, PULL_); Delay_Us(20); C((char)('0' + get(p))); pin(p, OUT_); Delay_Us(2); C((char)('0' + get(p))); } E(); pin(PD_(3), FLOAT_); set(PD_(3), 0);
}
static void pulses(int n) { while (n--) { opa_lv(1); opa_lv(0); } }
static void group_b2(void) {
	/* which inputs does a mode of PD4 cut off: the clock of TIM2 from TI1 and from ETR, of TIM1 from ETR (mapping 2), the capture of TIM1 CH4 (mapping 3), EXTI4. Five pulses. */
	opa_on(0);
	for (int m = 0; m < 4; m++) {
		pin(PD_(4), m << 2); id(nm("path.", m << 2));
		timers_reset(); remap(0, 0); TIM2->CHCTLR1 = 1; TIM2->CCER = 1; TIM2->SMCFGR = 5 << 4 | 7; TIM2->CTLR1 = 1; pulses(5); D(cnt(1)); SP();
		timers_reset(); TIM2->SMCFGR = 1 << 14; TIM2->CTLR1 = 1; pulses(5); D(cnt(1)); SP();
		timers_reset(); remap(2, 0); TIM1->SMCFGR = 1 << 14; TIM1->CTLR1 = 1; pulses(5); D(cnt(0)); SP();
		timers_reset(); remap(3, 0); TIM1->CHCTLR2 = 0x100; TIM1->CCER = 0x1000; TIM1->CTLR1 = 1; pulses(1); H(TIM1->INTFR & 0x10); SP();
		timers_reset(); remap(0, 0); ex_map(4, 3); ex_on(0x10, 1, 0); int n = 0; for (int i = 0; i < 5; i++) { pulses(1); n += EXTI->INTFR == 0x10; EXTI->INTFR = 0x3ff; } D(n); ex_off(); E();
	}
	/* what the inputs see when the mode changes: level l on the pin, floating - analog - floating: TIM2 CH1 rising or falling, EXTI4 rising and falling */
	for (int l = 0; l < 2; l++) {
		id(nm("to-analog.", l)); opa_lv(l);
		for (int f = 0; f < 2; f++) {
			pin(PD_(4), FLOAT_); timers_reset(); TIM2->CHCTLR1 = 1; TIM2->CCER = 1 | f << 1; TIM2->CTLR1 = 1; ex_map(4, 3); ex_on(0x10, !f, f); Delay_Us(5); TIM2->INTFR = 0; EXTI->INTFR = 0x3ff;
			pin(PD_(4), 0); Delay_Us(5); H(TIM2->INTFR & 2); H(EXTI->INTFR); TIM2->INTFR = 0; EXTI->INTFR = 0x3ff;
			pin(PD_(4), FLOAT_); Delay_Us(5); C('/'); H(TIM2->INTFR & 2); H(EXTI->INTFR); SP(); ex_off();
		}
		E();
	}
	timers_reset(); opa_off(); pin(PD_(4), FLOAT_);
}

/* B3: two peripherals on one pin. A source is a letter: T TIM2, U TIM1, N TIM1 complementary with the channel, K the clock of the USART, X its TX, M the MCO, I SDA. */
static void src_on(char s, int ch, int l, int on) {
	TIM_TypeDef *t = s == 'T' ? TIM2 : TIM1;
	switch (s) {
	case 'T': case 'U': frc(t, ch, l); if (on) t->CCER |= 1u << 4 * (ch - 1); break;
	case 'N': frc(t, ch, l); if (on) t->CCER |= 4u << 4 * (ch - 1); break;
	case 'K': if (on) { RCC->APB2PCENR |= RCC_APB2Periph_USART1; USART1->BRR = 480; USART1->CTLR2 = USART_CTLR2_CLKEN | (l ? USART_CTLR2_CPOL : 0); USART1->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE; } break;
	case 'X': if (on) { RCC->APB2PCENR |= RCC_APB2Periph_USART1; USART1->BRR = 480; USART1->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE; } break;
	case 'M': if (on) RCC->CFGR0 = (RCC->CFGR0 & ~(7u << 24)) | 5u << 24; break;
	case 'I': if (on) { RCC->APB1PCENR |= RCC_APB1Periph_I2C1; I2C1->CTLR1 = 1; } break;
	}
}
static void src_reset(void) {
	timers_reset(); tim_on(TIM1); tim_on(TIM2);
	RCC->APB2PRSTR |= RCC_USART1RST; RCC->APB2PRSTR &= ~RCC_USART1RST; RCC->APB1PRSTR |= RCC_I2C1RST; RCC->APB1PRSTR &= ~RCC_I2C1RST;
	RCC->APB2PCENR &= ~RCC_APB2Periph_USART1; RCC->APB1PCENR &= ~RCC_APB1Periph_I2C1;
	RCC->CFGR0 &= ~(7u << 24);
}
/* 0, 1, x: rising edges on line 4 (the MCO with half of HCLK, which the reads of INDR may always meet in the same phase) */
static char seen(int p) {
	if (p == PC_(4)) { ex_map(4, 2); ex_on(0x10, 1, 0); Delay_Us(1); uint32_t f = EXTI->INTFR; ex_off(); if (f) return 'x'; }
	return (char)('0' + get(p));
}
static char duel(int p, uint32_t map, const char *s, int la, int lb, int which) {
	src_reset(); AFIO->PCFR1 = map; pin(p, AF_);
	for (int i = 0; i < 2; i++) { int k = i ^ (which >> 2); if (which >> k & 1) src_on(s[2 * k], s[2 * k + 1] - '0', k ? lb : la, 1); }
	if (USART1->CTLR1 & USART_CTLR1_TE) { Delay_Us(130); int l = s[0] == 'X' ? la : lb; if ((s[0] == 'X' || s[2] == 'X') && !l) { USART1->DATAR = 0; Delay_Us(35); } }
	Delay_Us(2);
	return seen(p);
}
#define M1(n) ((n) << 6)
#define M2(n) ((n) << 8)
#define MU(n) (((n) & 1) << 2 | ((n) >> 1) << 21)
static const struct { const char *name; uint8_t p; char s[5]; uint32_t map; } duels[] = {
	{ "pd4.tim2-ck", PD_(4), "T1K0", 0 }, { "pd4.tim2-tim1", PD_(4), "T1U4", M1(3) }, { "pd4.tim1-ck", PD_(4), "U4K0", M1(3) },
	{ "pc0.tim2-tim1", PC_(0), "T3U3", M1(1) }, { "pc0.tim2-tx", PC_(0), "T3X0", MU(3) }, { "pc0.tim1-tx", PC_(0), "U3X0", M1(1) | MU(3) },
	{ "pc4.tim1-mco", PC_(4), "U4M0", 0 }, { "pc4.tim1n-mco", PC_(4), "N2M0", M1(1) }, { "pc4.tim1b-mco", PC_(4), "U1M0", M1(3) },
	{ "pd2.tim1-tim2", PD_(2), "U1T3", M2(1) }, { "pd2.tim1n-tim2", PD_(2), "N2T3", M1(3) | M2(1) }, { "pd3.tim2-tim1", PD_(3), "T2U4", M1(1) },
	{ "pd0.tim1n-tx", PD_(0), "N1X0", MU(1) }, { "pd0.tim1n-sda", PD_(0), "N1I0", 2 }, { "pd0.tx-sda", PD_(0), "X0I0", MU(1) | 2 },
};
static void group_b3(void) {
	for (unsigned i = 0; i < sizeof(duels) / sizeof(duels[0]); i++) {
		/* the levels 00 01 10 11 of (first, second), the first enabled first; the same, the second first; only the first; only the second */
		id(cat("af.", duels[i].name));
		for (int w = 3; w < 8; w += 4) { for (int l = 0; l < 4; l++) C(duel(duels[i].p, duels[i].map, duels[i].s, l >> 1, l & 1, w)); SP(); }
		for (int w = 1; w < 3; w++) { for (int l = 0; l < 2; l++) C(duel(duels[i].p, duels[i].map, duels[i].s, l, l, w)); SP(); }
		E(); pin(duels[i].p, FLOAT_);
	}
	src_reset(); AFIO->PCFR1 = 0;
}
/* like level(), 4 cycles behind the switch: something on the boards discharges PC0 within 1 us */
static char quick(int p) {
	int v[2];
	for (int i = 0; i < 2; i++) {
		set(p, i); pin(p, OUT_); Delay_Us(2);
		uint32_t w = port_(p)->CFGLR | 8u << 4 * (p & 15);
		j_start(); j_w(&port_(p)->CFGLR, w); j_n(2); j_r(&port_(p)->INDR); j_go(); v[i] = (int)(r[0] >> (p & 15) & 1);
	}
	pin(p, FLOAT_);
	return v[0] == v[1] ? (v[0] ? '1' : '0') : v[1] ? 'z' : '?';
}
static void group_b4(void) {
	/* the alternate function of a pin whose only peripheral is silent: without its clock, with it. TIM1, TIM2 and USART1 are elsewhere or without a clock */
	src_reset();
	RCC->APB2PCENR &= ~RCC_APB2Periph_TIM1; RCC->APB1PCENR &= ~RCC_APB1Periph_TIM2;
	id("z.silent");
	AFIO->PCFR1 = 1 | M2(1); C(quick(PC_(0))); RCC->APB2PCENR |= RCC_APB2Periph_SPI1; C(quick(PC_(0))); SPI1->CTLR1 = SPI_CTLR1_SPE | SPI_CTLR1_MSTR; C(quick(PC_(0))); SPI1->CTLR1 = 0; SP();
	AFIO->PCFR1 = 2; C(level(PD_(0))); RCC->APB1PCENR |= RCC_APB1Periph_I2C1; C(level(PD_(0))); I2C1->CTLR1 = 1; C(level(PD_(0))); C(level_(PD_(0), AFOD_)); I2C1->CTLR1 = 0; SP();
	AFIO->PCFR1 = 0; C(level(PC_(4))); C(level(PD_(4))); RCC->APB2PCENR |= RCC_APB2Periph_USART1; C(level(PD_(4))); USART1->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE; C(level(PD_(4))); SP();
	C(level(PA_(1))); C(level(PA_(2))); E();
	RCC->APB2PCENR = (RCC->APB2PCENR & ~(RCC_APB2Periph_SPI1 | RCC_APB2Periph_USART1)) | RCC_APB2Periph_TIM1; RCC->APB1PCENR = (RCC->APB1PCENR & ~RCC_APB1Periph_I2C1) | RCC_APB1Periph_TIM2;
	AFIO->PCFR1 = 0;
	/* NSS as the output of the SPI master (SSOE), the pin is high by its GPIO until SPE is set: low is a mode fault: without SPE, with it, 10 us and 30 us into a word of 43 us, behind it, a second word, without SPE again */
	id("nss"); RCC->APB2PCENR |= RCC_APB2Periph_SPI1; RCC->APB2PRSTR |= RCC_SPI1RST; RCC->APB2PRSTR &= ~RCC_SPI1RST; AFIO->PCFR1 = 1 | M2(1); SPI1->CTLR2 = SPI_CTLR2_SSOE; set(PC_(0), 1); pin(PC_(0), OUT_); Delay_Us(1); SPI1->CTLR1 = SPI_CTLR1_MSTR | 7 << 3; HS(SPI1->STATR); SPI1->CTLR1 |= SPI_CTLR1_SPE; HS(SPI1->STATR); pin(PC_(0), AF_); Delay_Us(2); C((char)('0' + get(PC_(0)))); SP();
	for (int i = 0; i < 2; i++) { SPI1->DATAR = 0x5a; Delay_Us(10); C((char)('0' + get(PC_(0)))); Delay_Us(20); C((char)('0' + get(PC_(0)))); Delay_Us(40); C((char)('0' + get(PC_(0)))); SP(); }
	HS(SPI1->CTLR1); HS(SPI1->STATR); SPI1->CTLR1 &= ~SPI_CTLR1_SPE; Delay_Us(2); C((char)('0' + get(PC_(0)))); E(); pin(PC_(0), FLOAT_);
	SPI1->CTLR1 = SPI1->CTLR2 = 0; RCC->APB2PCENR &= ~RCC_APB2Periph_SPI1; AFIO->PCFR1 = 0;
	/* PD7 and PD1 as they are: how many of 256 reads are 1 */
	int n7 = 0, n1 = 0; Delay_Ms(2); for (int i = 0; i < 256; i++) { uint32_t v = GPIOD->INDR; n7 += v >> 7 & 1; n1 += v >> 1 & 1; }
	id("pd7"); D(n7); E(); id("val.pd1"); D(n1); E();
}

// ------------------------------------------------------------------------------------------------ C: AFIO
/* edges of p (five, output of its port), the flags of line n counted */
static int edges(int p, int n) { int k = 0; pin(p, OUT_); for (int i = 0; i < 5; i++) { set(p, 1); Delay_Us(1); set(p, 0); Delay_Us(1); k += EXTI->INTFR >> n & 1; EXTI->INTFR = 0x3ff; } pin(p, FLOAT_); return k; }
static void group_c(void) {
	/* C1: the mapping without AFIOEN: TIM2 CH3 on PD2 (1) */
	timers_reset(); tim_on(TIM2); remap(0, 1); TIM2->CCER = 0x100; frc(TIM2, 3, 1); pin(PD_(2), AF_); id("remap.clock"); C(lv(PD_(2))); clk_off(RCC_APB2Periph_AFIO); frc(TIM2, 3, 0); C(lv(PD_(2))); frc(TIM2, 3, 1); C(lv(PD_(2))); clk_on(RCC_APB2Periph_AFIO); E(); pin(PD_(2), FLOAT_); remap(0, 0); timers_reset();
	/* C2: the codes of EXTICR for lines 0 and 3: which pins do they listen to */
	static const uint8_t ep[] = { PA_(0), PC_(0), PD_(0), PA_(3), PC_(3), PD_(3) };
	for (int c_ = 0; c_ < 4; c_++) { id(nm("exticr.", c_)); ex_map(0, c_); ex_map(3, c_); ex_on(9, 1, 0); for (int i = 0; i < 6; i++) { if (i == 3) SP(); D(edges(ep[i], i < 3 ? 0 : 3)); } ex_off(); E(); }
	/* the level that a code without a pin gives the line: from PC0 = 1 or 0 to the code and back, falling and rising */
	for (int c_ = 0; c_ < 2; c_++) {
		id(nm("exticr.level.", c_));
		for (int l = 0; l < 2; l++) for (int f = 0; f < 2; f++) { set(PC_(0), l); pin(PC_(0), OUT_); ex_map(0, 2); ex_on(1, !f, f); Delay_Us(1); EXTI->INTFR = 0x3ff; ex_map(0, c_); Delay_Us(1); H(EXTI->INTFR); EXTI->INTFR = 0x3ff; ex_map(0, 2); Delay_Us(1); H(EXTI->INTFR); ex_off(); SP(); }
		E();
	}
	pin(PC_(0), FLOAT_); AFIO->EXTICR = 0;
	/* C3: PA12_RM: PA1 and PA2 as outputs, inputs with a pull, EXTI, ADC, outputs of TIM1 */
	for (int adc = 0; adc < 2; adc++) for (int on = 0; on < 2; on++) { /* INDR and the edges, then the levels of the pins seen by the ADC */
		id(nm(adc ? on ? "val.pa12.adc." : "pa12.adc." : "pa12.", on)); AFIO->PCFR1 = (uint32_t)on << 15;
#define LV(p) C(adc ? lv(p) : (char)('0' + get(p)))
		for (int i = 1; i < 3; i++) {
			int p = PA_(i);
			for (int l = 0; l < 2; l++) { set(p, l); pin(p, OUT_); Delay_Us(5); LV(p); }
			for (int l = 0; l < 2; l++) { set(p, l); pin(p, PULL_); Delay_Us(50); LV(p); }
			if (!adc) { ex_map(i, 0); ex_on(1u << i, 1, 0); D(edges(p, i)); ex_off(); }
			timers_reset(); tim_on(TIM1); TIM1->CCER = i == 1 ? 0x10 : 0x40; pin(p, AF_); for (int l = 0; l < 2; l++) { frc(TIM1, 2, l); LV(p); } timers_reset(); pin(p, FLOAT_); set(p, 0); SP();
		}
		E();
	}
	/* PA1 = l, the bit set and cleared: edges on line 1, rising or falling */
	id("pa12.edge"); for (int l = 0; l < 2; l++) for (int f = 0; f < 2; f++) { set(PA_(1), l); pin(PA_(1), OUT_); ex_map(1, 0); ex_on(2, !f, f); Delay_Us(1); EXTI->INTFR = 2; AFIO->PCFR1 = 1 << 15; Delay_Us(1); H(EXTI->INTFR); EXTI->INTFR = 2; AFIO->PCFR1 = 0; Delay_Us(1); H(EXTI->INTFR); ex_off(); SP(); } E();
	/* the voltage of the free pins PA1 and PA2, without and with the bit */
	id("val.pa12"); pins_off(); for (int on = 0; on < 2; on++) { AFIO->PCFR1 = (uint32_t)on << 15; Delay_Ms(2); for (int i = 1; i < 3; i++) { lv(PA_(i)); D((int)raw_); SP(); } } AFIO->PCFR1 = 0; E();
	/* a pin that drives 1 and loses its function, and back: OUTDR and CFGLR stay? */
	id("z.pa12.switch"); set(PA_(1), 1); pin(PA_(1), OUT_); AFIO->PCFR1 = 0; Delay_Us(2); both(PA_(1)); AFIO->PCFR1 = 1 << 15; Delay_Us(2); both(PA_(1)); HS(GPIOA->CFGLR); HS(GPIOA->OUTDR); AFIO->PCFR1 = 0; Delay_Us(2); both(PA_(1)); pin(PA_(1), FLOAT_); set(PA_(1), 0); E();
}
/* C4: the LSI on TIM1 CH1. The frequency is the one of the board, the rest is exact */
static int lsi_edges(int us) { TIM1->CNT = 0; Delay_Us(us); return (int)TIM1->CNT; }
static void group_c4(void) {
	timers_reset(); AFIO->PCFR1 = 1 << 23; TIM1->CHCTLR1 = 1; TIM1->CCER = 1; TIM1->SMCFGR = 5 << 4 | 7; TIM1->CTLR1 = 1;
	id("lsi.off"); D(lsi_edges(1000)); SP(); pin(PD_(2), OUT_); TIM1->CNT = 0; for (int i = 0; i < 5; i++) { set(PD_(2), 1); Delay_Us(1); set(PD_(2), 0); Delay_Us(1); } D((int)TIM1->CNT); SP();
	AFIO->PCFR1 = 0; TIM1->CNT = 0; for (int i = 0; i < 5; i++) { set(PD_(2), 1); Delay_Us(1); set(PD_(2), 0); Delay_Us(1); } D((int)TIM1->CNT); E(); pin(PD_(2), FLOAT_);
	RCC->RSTSCKR |= RCC_LSION;
	Delay_Ms(2); AFIO->PCFR1 = 1 << 23;
	/* edges in 10 ms: clock from TI1FP1, TI1F_ED, encoder, mapping 3, with a filter, AFIOEN off, bit 23 off */
	id("val.lsi.count"); D(lsi_edges(10000)); SP(); TIM1->SMCFGR = 4 << 4 | 7; D(lsi_edges(10000)); SP(); TIM1->SMCFGR = 5 << 4 | 7; AFIO->PCFR1 = 1 << 23 | M1(3); D(lsi_edges(10000)); SP(); TIM1->CHCTLR1 = 0x31; D(lsi_edges(10000)); SP(); TIM1->CHCTLR1 = 0xf1; D(lsi_edges(10000)); SP(); TIM1->CHCTLR1 = 1; clk_off(RCC_APB2Periph_AFIO); D(lsi_edges(10000)); clk_on(RCC_APB2Periph_AFIO); SP(); AFIO->PCFR1 = 0; pin(PD_(2), PULL_); Delay_Us(20); D(lsi_edges(10000)); pin(PD_(2), FLOAT_); E();
	/* the period in cycles: 64 captures of each 8th edge */
	AFIO->PCFR1 = 1 << 23; timers_reset(); TIM1->CHCTLR1 = 1 | 3 << 2; TIM1->CCER = 1; TIM1->CTLR1 = 1;
	uint32_t lo = ~0u, hi = 0, sum = 0; uint16_t last = 0;
	for (int i = 0; i < 66; i++) { for (int w = 0; w < 3000 && !(TIM1->INTFR & 2); w++) {} uint16_t v = (uint16_t)TIM1->CH1CVR, d = (uint16_t)(v - last); last = v; if (i < 2) continue; sum += d; if (d < lo) lo = d; if (d > hi) hi = d; }
	id("val.lsi.period8"); D((int)(sum / 64)); SP(); D((int)lo); SP(); D((int)hi); E();
	/* both edges: the high time of the LSI */
	timers_reset(); TIM1->CHCTLR1 = 1 | 2 << 8; TIM1->CCER = 1 | 0x30; TIM1->SMCFGR = 5 << 4 | 4; TIM1->CTLR1 = 1; Delay_Us(100); id("val.lsi.duty"); D((int)TIM1->CH1CVR); SP(); D((int)TIM1->CH2CVR); E();
	/* the output of CH1 on its pin is not touched */
	timers_reset(); tim_on(TIM1); TIM1->CCER = 1; pin(PD_(2), AF_); id("lsi.output"); for (int l = 0; l < 2; l++) { frc(TIM1, 1, l); C(seen(PD_(2))); } E(); pin(PD_(2), FLOAT_);
	timers_reset(); RCC->RSTSCKR &= ~RCC_LSION; AFIO->PCFR1 = 0;
}
/* C5: another mapping while the timer drives: TIM2 CH3 from PC0 to PD2 and back; how many cycles behind the write the pins change */
static uint32_t to_; static int lev_;
static void s_map(void) {
	AFIO->PCFR1 = 0; timers_reset(); tim_on(TIM2); TIM2->CCER = 0x100; frc(TIM2, 3, lev_);
	set(PC_(0), !lev_); set(PD_(2), !lev_); pin(PC_(0), OUT_); pin(PD_(2), OUT_); pin(PC_(0), AF_); pin(PD_(2), AF_);
}
static void s_map1(void) { AFIO->PCFR1 = 0; timers_reset(); tim_on(TIM1); TIM1->CCER = 1; frc(TIM1, 1, 1); pin(PD_(2), AF_); pin(PC_(4), AF_); }
static void p_map(void) { j_w(&AFIO->PCFR1, to_); }
static void group_c5(void) {
	setup_ = s_map; to_ = 0x100;
	for (lev_ = 0; lev_ < 2; lev_++) trace(nm("z.map.new.", lev_), p_map, &GPIOD->INDR, 2, 1, 8);
	lev_ = 1;
	/* TIM1 CH1 = 1 from PD2 to PC4 (3): the old pin becomes the output CH2N, which is off and has the level 0, the new one was CH4 with the level 0 */
	setup_ = s_map1; to_ = 0xc0; trace("map.old", p_map, &GPIOD->INDR, 2, 1, 8); trace("map.new", p_map, &GPIOC->INDR, 4, 1, 8); AFIO->PCFR1 = 0;
	/* an input: TIM2 CH3 listens to PC0 = l, then to PD2 = !l: an edge? */
	id("map.input");
	for (int l = 0; l < 2; l++) for (int f = 0; f < 2; f++) { AFIO->PCFR1 = 0; timers_reset(); set(PC_(0), l); set(PD_(2), !l); pin(PC_(0), OUT_); pin(PD_(2), OUT_); TIM2->CHCTLR2 = 1; TIM2->CCER = 0x100 | f << 9; TIM2->CTLR1 = 1; Delay_Us(1); TIM2->INTFR = 0; AFIO->PCFR1 = 0x100; Delay_Us(1); H(TIM2->INTFR & 8); TIM2->INTFR = 0; AFIO->PCFR1 = 0; Delay_Us(1); H(TIM2->INTFR & 8); SP(); }
	E(); timers_reset(); pins_off();
}

// ------------------------------------------------------------------------------------------------ A6: the lock (not found on the chip, so nothing lasts until a reset)
/* w = LCKK 1, o = LCKK 0, r = read LCKR, with the mask m; then LCKR and what another configuration gives. The pins: PA1 and PA2, PC3 and PC4, PD3 and PD4 */
static void group_a6(void) {
	static const char *const sq[] = { "w", "wow", "wowrr" };
	for (int i = 0; i < 3; i++) {
		int n = ports_[i]; GPIO_TypeDef *g = gp(n);
		uint32_t m = n ? 0x18 : 6, w = n ? 0x44488444 : 0x44444884;
		ncase("lock", n);
		for (int k = 0; k < 3; k++) { g->CFGLR = 0x44444444; for (const char *s = sq[k]; *s; s++) { if (*s == 'r') HS(g->LCKR); else g->LCKR = (*s == 'w' ? 0x100 : 0) | m; } HS(g->LCKR); g->CFGLR = w; HS(g->CFGLR); }
		/* the same in six cycles */
		g->CFGLR = 0x44444444; j_start(); j_w(&g->LCKR, 0x100 | m); j_w(&g->LCKR, m); j_w(&g->LCKR, 0x100 | m); j_r(&g->LCKR); j_r(&g->LCKR); j_go(); HS(r[0]); HS(r[1]); g->CFGLR = w; HS(g->CFGLR); g->CFGLR = 0x44444444;
		E();
	}
}

int main(void) {
	g_start();
	group_a1();
	group_a2();
	group_a3();
	group_a4();
	group_a5();
	group_b1();
	group_b2();
	group_b3();
	group_b4();
	group_c();
	group_c4();
	group_c5();
	group_a6();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
