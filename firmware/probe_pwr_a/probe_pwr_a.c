// PWR, AWU, PVD and watchdogs of the chip (M16): docs/PRUZKUM-PERIFERII.md 7, groups A (-DPART=1), B (IWDG, -DPART=2), C (WWDG, -DPART=3 and 4).
// Output: PWRPROBE <case> <values>, hexadecimal; lines val.… are decimal and belong to one chip. A phase that ended in another way than it should ends its last line with ! and the flags of the reset.
// Times of the AWU and the IWDG are counted in edges of the LSI by TIM1, so that they do not depend on the frequency of the LSI.
#if PART > 1 /* behind a series of short resets the programmer stops reading: print at the end (the bench attaches a new terminal) */
#define LATE
#endif
#if PART == 2
#define SEQ_MAX 1
#endif
#include "../probe_common/pwr.h"

#define IKEY(v) (IWDG->CTLR = (v))

__attribute__((unused)) static void hold(const char *n, volatile uint32_t *a, uint32_t can) {
	static const uint32_t pat[] = { ~0u, 0, 0x55555555, 0xaaaaaaaa };
	nl(n);
	for (int i = 0; i < 4; i++) { *a = pat[i] & can; put(*a); }
	*a = 0;
}
/* a byte at each address, a half word at two, each behind the value `base` */
__attribute__((unused)) static void narrow(const char *n, volatile uint32_t *a, uint32_t base, uint32_t v) {
	nl(n);
	for (int i = 0; i < 6; i++) { *a = base; if (i < 4) ((volatile uint8_t *)a)[i] = (uint8_t)v; else ((volatile uint16_t *)a)[i - 4] = (uint16_t)v; put(*a); }
	*a = base;
}

#if PART == 1
// ------------------------------------------------------------------------------------------------ A1: registers
static void regs(void) { for (int i = 0; i < 5; i++) put(CAP->pwr[i]); put(CAP->pscr); put(CAP->rldr); put(CAP->statr); }
static void p_first(int k) {
	(void)k;
	nl("val.first"); put(CAP->rst >> 24); regs();
	PWR->CTLR = PWR_CTLR_PLS | PWR_CTLR_PVDE | PWR_CTLR_PDDS; PWR->AWUWR = 5; PWR->AWUPSC = 3; PWR->AWUCSR = 2;
}
static void p_regs(int k) {
	(void)k;
	nl("reset.soft"); regs(); /* without PWREN: see noclock */
	nl("reset.clock"); for (int i = 0; i < 5; i++) put((&PWR->CTLR)[i]);
	hold("hold.ctlr", &PWR->CTLR, ~0u); hold("hold.csr", &PWR->CSR, ~0u); hold("hold.awucsr", &PWR->AWUCSR, ~0u); hold("hold.awuwr", &PWR->AWUWR, ~0u); hold("hold.awupsc", &PWR->AWUPSC, ~0u);
	nl("hole"); for (int i = 5; i < 8; i++) { volatile uint32_t *a = &PWR->CTLR + i; *a = ~0u; put(*a); *a = 0; }
	narrow("w.ctlr", &PWR->CTLR, 0, 0x4020); narrow("w.awuwr", &PWR->AWUWR, 0, 0x0a15); narrow("w.awupsc", &PWR->AWUPSC, 0, 0x0a05);
	nl("r.byte"); PWR->AWUWR = 0x2a; for (int i = 0; i < 4; i++) put(((volatile uint8_t *)&PWR->AWUWR)[i]); for (int i = 0; i < 2; i++) put(((volatile uint16_t *)&PWR->AWUWR)[i]);
	/* without the clock: what the registers show, whether a write is kept */
	nl("noclock"); PWR->CTLR = 0x40; PWR->AWUWR = 0x15; RCC->APB1PCENR &= ~RCC_APB1Periph_PWR;
	put2(PWR->CTLR, PWR->AWUWR); PWR->CTLR = 0x80; PWR->AWUWR = 0x2a; put2(PWR->CTLR, PWR->AWUWR); PWR->AWUPSC = 5; put(PWR->AWUPSC);
	RCC->APB1PCENR |= RCC_APB1Periph_PWR; put2(PWR->CTLR, PWR->AWUWR); put(PWR->AWUPSC);
	nl("noclock.latch"); PWR->AWUPSC = 7; (void)PWR->CTLR; RCC->APB1PCENR &= ~RCC_APB1Periph_PWR; put2(PWR->AWUPSC, PWR->AWUWR);
	RCC->APB1PCENR |= RCC_APB1Periph_PWR; (void)PWR->CTLR; PWR->AWUPSC = 6; RCC->APB1PCENR &= ~RCC_APB1Periph_PWR; put2(PWR->AWUWR, PWR->CTLR);
	RCC->APB1PCENR |= RCC_APB1Periph_PWR; PWR->AWUPSC = 5; (void)IWDG->RLDR; RCC->APB1PCENR &= ~RCC_APB1Periph_PWR; put2(PWR->AWUWR, PWR->CTLR); RCC->APB1PCENR |= RCC_APB1Periph_PWR;
}

// ------------------------------------------------------------------------------------------------ A2 to A6: AWU
#define L9 0x200u
#define NONE 0xfffffu
static void awu_set(uint32_t w, uint32_t psc) { PWR->AWUCSR = 0; PWR->AWUWR = w; PWR->AWUPSC = psc; EXTI->INTENR = L9; EXTI->EVENR = 0; EXTI->RTENR = L9; EXTI->FTENR = 0; EXTI->INTFR = 0x3ff; }
/* the count of the LSI at the next event (100 cycles behind it: both see the same edge), NONE behind `us` */
RAMFN static uint32_t awu_ev(uint32_t us) {
	uint32_t t = now(), lim = us * 48;
	while (!(EXTI->INTFR & L9)) if (now() - t > lim) return NONE;
	EXTI->INTFR = L9; cyc(100);
	return LC;
}
static uint32_t since(uint32_t e, uint32_t from) { return e == NONE ? NONE : (e - from) & 0xffff; }
/* A3: first event and the periods; the start k * 50 cycles behind an edge of the LSI */
static void p_first_ev(int k) {
	(void)k;
	lsi_on();
	static const uint8_t ws[] = { 0, 1, 3, 31, 63 };
	for (unsigned i = 0; i < sizeof(ws); i++) {
		nln("awu.first", ws[i]);
		for (uint32_t d = 0; d < 8; d++) { awu_set(ws[i], 0); uint32_t t = tick(d * 50); PWR->AWUCSR = 2; put(since(awu_ev(3000), t)); }
		nln("awu.period", ws[i]);
		awu_set(ws[i], 0); tick(0); PWR->AWUCSR = 2; uint32_t e = awu_ev(3000);
		for (int n = 0; n < 4; n++) { uint32_t x = awu_ev(3000); put(since(x, e)); e = x; }
	}
}
/* A2: first event and period of all codes with the window 1 (0 from code 13 on) */
static void p_psc(int k) {
	(void)k;
	lsi_on();
	nl("awu.psc");
	for (uint32_t c_ = 0; c_ < 16; c_++) { awu_set(c_ < 13 ? 1 : 0, c_); uint32_t t = tick(50); PWR->AWUCSR = 2; uint32_t e = awu_ev(1200000), f = awu_ev(1200000); put2(since(e, t), since(f, e)); IKEY(0xaaaa); }
	/* does the prescaler run before AWUEN? / 16, window 1, the start in 8 phases */
	nl("awu.phase"); for (uint32_t d = 0; d < 8; d++) { awu_set(1, 5); tick(50); ticks(2 * d); uint32_t t = tick(50); PWR->AWUCSR = 2; put(since(awu_ev(3000), t)); }
}
/* A4: window 31, prescaler off: ten edges behind the start something is written; the next two events */
static void p_rewrite(int k) {
	(void)k;
	lsi_on();
	for (int a = 0; a < 10; a++) {
		awu_set(31, 0); uint32_t t = tick(50); PWR->AWUCSR = 2; ticks(10); cyc(50);
		if (a == 1) PWR->AWUWR = 31;
		if (a == 2) PWR->AWUWR = 15;
		if (a == 3) PWR->AWUWR = 5;
		if (a == 4) PWR->AWUPSC = 2;
		if (a == 5) { PWR->AWUCSR = 0; PWR->AWUCSR = 2; }
		if (a == 6) PWR->AWUCSR = 2;
		if (a == 7) PWR->AWUCSR = 0;
		if (a == 8) { PWR->AWUCSR = 0; ticks(5); cyc(50); PWR->AWUCSR = 2; }
		if (a == 9) PWR->AWUPSC = 0;
		uint32_t e = awu_ev(3000), f = awu_ev(3000); nln("awu.rewrite", a); put2(since(e, t), since(f, e));
	}
	/* / 16, window 3: the window or the prescaler written 20 edges behind the start */
	for (int a = 0; a < 6; a++) {
		awu_set(3, 5); uint32_t t = tick(50); PWR->AWUCSR = 2; ticks(a < 4 ? 20 : 24); cyc(50);
		if (a == 1) PWR->AWUWR = 3;
		if (a == 2) PWR->AWUPSC = 3;
		if (a == 3) PWR->AWUPSC = 6;
		TIM1->INTFR = 0;
		if (a == 4) PWR->AWUPSC = 2; /* the prescaler stands above its new end */
		if (a == 5) PWR->AWUPSC = 0;
		uint32_t e = awu_ev(1500000), f = awu_ev(5000); nln("awu.rewrite16", a); put2(since(e, t), since(f, e)); put(TIM1->INTFR & 1);
	}
}
/* A5: the AWU and the LSI; without the IWDG, which would keep the LSI on */
static void p_lsi(int k) {
	lsi_count();
	nln("awu.lsi", k);
	if (k == 0 || k == 3) { /* AWUEN first: does it switch the LSI on? 3: INTENR only, nothing else */
		awu_set(9, 0); PWR->AWUCSR = 2; Delay_Ms(3); put(RCC->RSTSCKR & 3); put(EXTI->INTFR); put(LC);
		RCC->RSTSCKR |= RCC_LSION; uint32_t e = awu_ev(3000), f = awu_ev(3000); put2(e, since(f, e));
	} else { /* 1: off 20 edges behind the start and on again 1 ms later, 2: off before the start with LSIRDY already seen */
		RCC->RSTSCKR |= RCC_LSION; while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
		awu_set(31, 0);
		if (k == 2) { ticks(5); cyc(50); RCC->RSTSCKR &= ~RCC_LSION; PWR->AWUCSR = 2; Delay_Ms(2); put(EXTI->INTFR); uint32_t t = LC; RCC->RSTSCKR |= RCC_LSION; uint32_t e = awu_ev(3000), f = awu_ev(3000); put2(since(e, t), since(f, e)); return; }
		uint32_t t = tick(50); PWR->AWUCSR = 2; ticks(20); cyc(50); RCC->RSTSCKR &= ~RCC_LSION; put(RCC->RSTSCKR & 3); Delay_Ms(1); put(since(LC, t)); put(EXTI->INTFR);
		RCC->RSTSCKR |= RCC_LSION; uint32_t e = awu_ev(3000), f = awu_ev(3000); put2(since(e, t), since(f, e));
	}
}
/* A6: cycles from AWUEN (50 cycles behind an edge of the LSI) to the flag and, cleared at once, to the next one */
RAMFN static uint32_t flag(uint32_t t, uint32_t lim) { while (!(EXTI->INTFR & L9)) if (now() - t > lim) return NONE; uint32_t d = now() - t; EXTI->INTFR = L9; return d; }
static void p_edge(int k) {
	(void)k;
	lsi_on();
	for (int s = 1; s < 4; s++) for (uint32_t psc = 0; psc < 5; psc += 4) {
		awu_set(7, psc); EXTI->RTENR = s & 1 ? L9 : 0; EXTI->FTENR = s & 2 ? L9 : 0; EXTI->INTFR = L9;
		uint32_t a = tick(50), t = now(); PWR->AWUCSR = 2; uint32_t x = flag(t, 96000), b = LC, y = flag(t, 192000);
		nln(psc ? "awu.edge8" : "awu.edge", s); put((b - a) & 0xffff); 
		uint32_t n = 0; t = now(); uint32_t l = LC; while (((LC - l) & 0xffff) < (psc ? 1024 : 160)) if (EXTI->INTFR & L9) { EXTI->INTFR = L9; n++; } put(n);
		nln(psc ? "val.awu.edge8" : "val.awu.edge", s); put2(x, y - x);
	}
}

// ------------------------------------------------------------------------------------------------ A7: interrupts of the lines 8 and 9
static volatile uint32_t irqs, clr, lim_;
#define HANDLER(name, line, irq) void name(void) __attribute__((interrupt)); void name(void) { if (clr) EXTI->INTFR = line; if (++irqs >= lim_) NVIC->IRER[0] = 1u << irq; }
HANDLER(AWU_IRQHandler, 0x200, AWU_IRQn)
HANDLER(PVD_IRQHandler, 0x100, PVD_IRQn)
static void irq_go(int irq, int clear, uint32_t max) { irqs = 0; clr = (uint32_t)clear; lim_ = max; NVIC->IPRR[0] = 1u << irq; NVIC->IENR[0] = 1u << irq; }
static void p_irq(int k) {
	(void)k;
	lsi_on();
	for (int c_ = 0; c_ < 4; c_++) { /* 0: the handler does not clear, 1: it does, 2: only EVENR, 3: INTENR behind the events */
		awu_set(7, 0); if (c_ == 2) { EXTI->INTENR = 0; EXTI->EVENR = L9; } if (c_ == 3) EXTI->INTENR = 0;
		irq_go(AWU_IRQn, c_ == 1, 50); tick(50); PWR->AWUCSR = 2; ticks(84); PWR->AWUCSR = 0; nln("irq.awu", c_); put2(irqs, EXTI->INTFR);
		if (c_ == 3) { EXTI->INTENR = L9; cyc(100); put2(irqs, EXTI->INTFR); }
		NVIC->IRER[0] = 1u << AWU_IRQn;
	}
	awu_set(40, 0); EXTI->INTENR = 0; EXTI->EVENR = L9; uint32_t t = tick(50); PWR->AWUCSR = 2; __WFE(); nl("event.awu"); put2((LC - t) & 0xffff, EXTI->INTFR);
	PWR->AWUCSR = 0; EXTI->EVENR = 0; EXTI->INTENR = EXTI->RTENR = 0x100; EXTI->FTENR = 0; EXTI->INTFR = 0x3ff;
	for (int c_ = 0; c_ < 2; c_++) { PWR->CTLR = PWR_CTLR_PVDE; Delay_Us(500); EXTI->INTFR = 0x100; irq_go(PVD_IRQn, c_, 7); for (int i = 0; i < 3; i++) { PWR->CTLR = PWR_CTLR_PVDE | 0xe0; Delay_Us(500); PWR->CTLR = PWR_CTLR_PVDE; Delay_Us(500); } nln("irq.pvd", c_); put2(irqs, EXTI->INTFR); NVIC->IRER[0] = 1u << PVD_IRQn; }
}

// ------------------------------------------------------------------------------------------------ A8, A9: PVD
#define PVDV(l) (PWR_CTLR_PVDE | (uint32_t)(l) << 5)
static uint32_t pvd0(void) { return PWR->CSR >> 2 & 1; }
/* VDD in mV from the internal reference of 1.2 V */
static uint32_t vdd(void) {
	RCC->CFGR0 = (RCC->CFGR0 & ~RCC_ADCPRE) | RCC_ADCPRE_DIV8; RCC->APB2PCENR |= RCC_APB2Periph_ADC1; RCC->APB2PRSTR = RCC_APB2Periph_ADC1; RCC->APB2PRSTR = 0;
	ADC1->SAMPTR2 = 7 << 24; ADC1->RSQR3 = 8; ADC1->CTLR1 = 1 << 25; ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL; Delay_Us(10);
	ADC1->CTLR2 |= ADC_RSTCAL; while (ADC1->CTLR2 & ADC_RSTCAL) {} ADC1->CTLR2 |= ADC_CAL; while (ADC1->CTLR2 & ADC_CAL) {}
	uint32_t s = 0; for (int i = 0; i < 16; i++) { ADC1->CTLR2 |= ADC_SWSTART; while (!(ADC1->STATR & ADC_EOC)) {} s += ADC1->RDATAR; }
	return 1200u * 1023 * 16 / s;
}
static void p_pvd(int k) {
	(void)k;
	nl("val.vdd"); put(vdd());
	/* behind a level below VDD and behind one above it: the hysteresis */
	for (int f = 0; f < 2; f++) { nln("pvd.level", f); for (int l = 0; l < 8; l++) { PWR->CTLR = PVDV(f ? 7 : 0); Delay_Us(500); PWR->CTLR = PVDV(l); Delay_Us(500); put(pvd0()); } }
	nl("pvd.on"); for (int l = 0; l < 8; l++) { PWR->CTLR = 0; Delay_Us(500); PWR->CTLR = PVDV(l); Delay_Us(500); put(pvd0()); }
	nl("pvd.off"); PWR->CTLR = 0xe0; Delay_Us(500); put(pvd0()); PWR->CTLR = PVDV(7); Delay_Us(500); put(pvd0()); PWR->CTLR = 0xe0; Delay_Us(500); put(pvd0());
	/* which edges the line 8 sees: RTENR, FTENR */
	static const uint8_t from[] = { PVDV(0), PVDV(7), 0xe0, PVDV(7), 0, PVDV(0), PVDV(0), PVDV(7) }, to[] = { PVDV(7), PVDV(0), PVDV(7), 0xe0, PVDV(0), 0, PVDV(1), PVDV(6) };
	EXTI->INTENR = 0x100;
	for (unsigned i = 0; i < sizeof(from); i++) { nln("pvd.edge", (int)i); for (int s = 1; s < 3; s++) { EXTI->RTENR = EXTI->FTENR = 0; PWR->CTLR = from[i]; Delay_Us(500); EXTI->RTENR = s & 1 ? 0x100 : 0; EXTI->FTENR = s & 2 ? 0x100 : 0; EXTI->INTFR = 0x3ff; PWR->CTLR = to[i]; Delay_Us(500); put(EXTI->INTFR >> 8); } }
	/* A9: nops between the write and the first read that shows the new PVD0; three times */
	static const uint8_t a9[] = { 0xe0, PVDV(7), PVDV(0), PVDV(7), PVDV(7), PVDV(0), PVDV(7), 0xe0, 0x60, PVDV(3) };
	for (unsigned i = 0; i < sizeof(a9); i += 2) {
		uint32_t want = i == 0 || i == 2 || i == 8; nln("val.pvd.time", (int)i / 2);
		for (int m = 0; m < 3; m++) { int n = 0; for (; n < 50; n++) { PWR->CTLR = a9[i]; Delay_Us(300); j_start(); j_w(&PWR->CTLR, a9[i + 1]); j_n(n); j_r(&PWR->CSR); j_go(); if ((r[0] >> 2 & 1) == want) break; } put((uint32_t)n); }
	}
	PWR->CTLR = 0;
}
static const phase_t ph[] = { { p_first, 0, 1, 0, 0 }, { p_regs, 0, 1, 80, 0 }, { p_first_ev, 0, 1, 80, 0 }, { p_psc, 0, 1, 80, 0 }, { p_rewrite, 0, 1, 80, 0 }, { p_lsi, 0, 4, 0, 0 }, { p_edge, 0, 1, 80, 0 }, { p_irq, 0, 1, 80, 0 }, { p_pvd, 0, 1, 80, 0 } };

#elif PART == 2
// ------------------------------------------------------------------------------------------------ B1: registers of the IWDG
static void settle_(void) { uint32_t t = now(); while (IWDG->STATR && now() - t < 480000) {} }
static void iset(uint32_t pr, uint32_t rl) { IKEY(0x5555); IWDG->PSCR = pr; IWDG->RLDR = rl; settle_(); }
static void p_ireg(int k) {
	(void)k;
	lsi_on();
	nl("iwdg.reset"); put(CAP->pscr); put(CAP->rldr); put(CAP->statr); put(IWDG->CTLR);
	static const uint32_t pat[] = { ~0u, 0, 0x55555555, 0xaaaaaaaa };
	for (int r_ = 0; r_ < 2; r_++) { nln("iwdg.hold", r_); for (int i = 0; i < 4; i++) { IKEY(0x5555); (&IWDG->PSCR)[r_] = pat[i]; settle_(); put((&IWDG->PSCR)[r_]); } }
	/* what closes the access: a key behind 0x5555, then PSCR = 3 */
	static const uint16_t keys[] = { 0x5555, 0x1234, 0, 0xaaaa, 0x5554, 0x5555 };
	nl("iwdg.key"); iset(0, 0xfff); IKEY(0); for (unsigned i = 0; i < 6; i++) { IKEY(0x5555); IWDG->PSCR = 0; settle_(); if (i) IKEY(keys[i]); else IKEY(0x1234); if (i == 0) IKEY(0x5555); put(IWDG->CTLR); IWDG->PSCR = 3; settle_(); put(IWDG->PSCR); }
	nl("iwdg.key-word"); IKEY(0); IWDG->CTLR = 0xffff5555; IWDG->PSCR = 5; settle_(); put(IWDG->PSCR); IKEY(0); ((volatile uint8_t *)&IWDG->CTLR)[0] = 0x55; IWDG->PSCR = 4; settle_(); put(IWDG->PSCR); IKEY(0); ((volatile uint16_t *)&IWDG->CTLR)[0] = 0x5555; IWDG->PSCR = 2; settle_(); put(IWDG->PSCR); IKEY(0); ((volatile uint16_t *)&IWDG->CTLR)[1] = 0x5555; IWDG->PSCR = 1; settle_(); put(IWDG->PSCR);
	nl("iwdg.w"); for (int i = 0; i < 6; i++) { iset(0, 0xfff); if (i < 4) ((volatile uint8_t *)&IWDG->RLDR)[i] = 0x35; else ((volatile uint16_t *)&IWDG->RLDR)[i - 4] = 0x0135; settle_(); put(IWDG->RLDR); }
	nl("iwdg.hole"); for (int i = 4; i < 8; i++) { volatile uint32_t *a = &IWDG->CTLR + i; *a = 0x55; put(*a); }
}
/* B2: edges of the LSI until STATR = 0, the write k * 50 cycles behind an edge; what is read meanwhile; a second write meanwhile */
RAMFN static uint32_t upd(int what, uint32_t d, uint32_t *c_, uint32_t *seen) {
	uint32_t a = tick(d), t = now();
	if (what & 1) IWDG->PSCR = 3;
	if (what & 2) IWDG->RLDR = 0x155;
	uint32_t s = *seen = IWDG->STATR, l = s; while (l) { l = IWDG->STATR; if (now() - t > 96000) break; }
	*c_ = now() - t; cyc(20);
	return (LC - a) & 0xffff;
}
static void p_upd(int k) {
	(void)k;
	lsi_on();
	uint32_t cy[8], s;
	for (int w = 1; w < 4; w++) {
		nln("iwdg.upd", w); for (uint32_t d = 0; d < 8; d++) { iset(0, 0xfff); IKEY(0x5555); put(upd(w, d * 50, &cy[d], &s)); } put(s);
		nln("val.iwdg.upd", w); for (int d = 0; d < 8; d++) put(cy[d]);
	}
	iset(0, 0xfff); IKEY(0x5555); tick(50); IWDG->PSCR = 3; uint32_t a = IWDG->PSCR, b = IWDG->STATR; IWDG->PSCR = 5; uint32_t c_ = IWDG->PSCR; settle_(); nl("iwdg.upd.twice"); put(a); put(b); put(c_); put(IWDG->PSCR);
	IKEY(0x5555); tick(50); IWDG->RLDR = 0x123; a = IWDG->RLDR; b = IWDG->STATR; IWDG->RLDR = 0x234; c_ = IWDG->RLDR; settle_(); put(a); put(b); put(c_); put(IWDG->RLDR);
	iset(0, 0xfff); IKEY(0x5555); tick(50); IWDG->PSCR = 3; IWDG->RLDR = 0x321; put(IWDG->STATR); settle_(); put2(IWDG->PSCR, IWDG->RLDR);
}
/* without the LSI */
static void p_nolsi(int k) {
	(void)k;
	lsi_count(); IKEY(0x5555); IWDG->PSCR = 3; IWDG->RLDR = 0x155;
	nl("iwdg.nolsi"); put(RCC->RSTSCKR & 3); put(IWDG->STATR); put2(IWDG->PSCR, IWDG->RLDR); Delay_Ms(3); put(IWDG->STATR); put2(IWDG->PSCR, IWDG->RLDR); IWDG->PSCR = 5; IWDG->RLDR = 0x99; put2(IWDG->PSCR, IWDG->RLDR);
	RCC->RSTSCKR |= RCC_LSION; uint32_t t = now(); while (IWDG->STATR && now() - t < 480000) {} cyc(20); put(LC); put(IWDG->STATR); put2(IWDG->PSCR, IWDG->RLDR);
}

// ------------------------------------------------------------------------------------------------ B3 to B6: periods
/* from now on until the reset: x[1] = the last edge of the LSI; the SysTick keeps its count over the reset (x[2] = the start) */
RAMFN static void run_out(void) { uint32_t t = now(); while (now() - t < 48000 * 300) K->x[1] = LC; K->x[3] = 1; } /* 300 ms: no reset came */
static void start(uint32_t d) { K->x[0] = tick(d); K->x[2] = now(); IKEY(0xcccc); }
#define EDGES ((K->x[1] - K->x[0]) & 0xffff)
static const struct { uint8_t pr, rl, wait, d; } per[] = {
	{ 0, 0, 0, 5 }, { 0, 0, 1, 5 }, { 0, 0, 2, 5 }, { 0, 0, 3, 5 }, { 0, 1, 0, 5 }, { 0, 1, 1, 5 }, { 0, 1, 2, 5 }, { 0, 1, 3, 5 }, { 0, 2, 0, 5 }, { 0, 10, 0, 5 }, { 0, 10, 0, 100 }, { 0, 10, 0, 200 }, { 0, 10, 0, 30 },
	{ 1, 3, 0, 5 }, { 1, 3, 4, 5 }, { 2, 3, 0, 5 }, { 2, 3, 5, 5 }, { 2, 3, 11, 5 }, { 3, 3, 0, 5 }, { 3, 3, 17, 5 }, { 4, 3, 0, 5 }, { 5, 3, 0, 5 }, { 6, 3, 0, 5 }, { 6, 3, 100, 5 }, { 7, 3, 0, 5 },
};
#define NPER ((int)(sizeof(per) / sizeof(per[0])))
static void p_period(int k) { if (k == 0) nl("iwdg.period"); lsi_on(); iset(per[k].pr, per[k].rl); IKEY(0xaaaa); ticks(8 + per[k].wait); start(per[k].d * 2); run_out(); }
static void q_period(int k) { (void)k; put(K->x[3] ? 0xfffff : EDGES); }
static void q_cycles(int k) { q_period(k); if (k == NPER - 1) { nl("val.iwdg.cycles"); for (int i = 4; i < 8; i++) put(K->x[i]); } else if (k >= 9 && k < 13) K->x[k - 5] = CAP->cnt - K->x[2]; } /* RL = 10: the same four starts in cycles */
/* B4: the order of the first settings; PR = 1 (/ 8) and RL = 20: 168 edges when both are in force */
static void p_order(int k) {
	if (k == 0) nl("iwdg.order");
	if (k != 0 && k != 4 && k != 5 && k != 8) { lsi_on(); ticks(8); } else lsi_count();
	if (k == 4 || k == 5) IKEY(0xcccc);
	IKEY(0x5555); IWDG->PSCR = 1; if (k != 6) IKEY(0x5555); IWDG->RLDR = 20;
	if (k == 2 || k == 5) settle_();
	if (k >= 3) IKEY(0xaaaa);
	if (k == 7) ticks(6);
	K->x[0] = LC; K->x[2] = now(); if (k != 4 && k != 5) IKEY(0xcccc);
	run_out();
}
/* B5: PR = 0, RL = 100 without 0xaaaa (the count is 0xfff), 10 to 14: RL = 20 in force; about 50 edges behind the start something is written */
static void p_live(int k) {
	if (k == 0) nl("iwdg.live");
	if (k > 14) { /* / 64, RL = 5, fed before the start; 20 edges behind it 15: 0xaaaa and then RL = 9, 16: only RL = 9; 17: RL = 9 between 0xaaaa and the start */
		lsi_on(); iset(4, 5); IKEY(0xaaaa); if (k == 17) iset(4, 9);
		ticks(8); start(50); ticks(20); cyc(50);
		if (k == 15) IKEY(0xaaaa);
		if (k < 17) { IKEY(0x5555); IWDG->RLDR = 9; }
		run_out(); return;
	}
	lsi_on(); if (k < 10) iset(0, 100); else iset(k == 12 || k == 13 ? 6 : 0, 20);
	if (k >= 10) IKEY(0xaaaa);
	ticks(8); start(50); ticks(k < 10 ? 47 : k == 13 ? 101 : 49); cyc(50);
	if (k == 11) IKEY(0xcccc); /* running already, RL in force: does it feed? */
	if (k >= 1 && k <= 3) { IKEY(0x5555); IWDG->RLDR = 20; if (k == 2) settle_(); if (k >= 2) IKEY(0xaaaa); }
	if (k >= 4 && k <= 6) { IKEY(0x5555); IWDG->PSCR = 1; if (k == 5) settle_(); if (k >= 5) IKEY(0xaaaa); }
	if (k == 7) IKEY(0xcccc);
	if (k == 8) IKEY(0xaaaa);
	if (k == 9) RCC->RSTSCKR &= ~RCC_LSION;
	if (k >= 12) { IKEY(0x5555); IWDG->PSCR = 0; } /* 12, 13: / 256 to / 4, 14: / 4 again: the prescaler begins anew */
	run_out();
}
/* B6: PR = 0, RL = 10: one feed late; then the watchdog is fed all the time for 500 edges */
static void p_late(int k) {
	if (k == 0) nl("iwdg.late");
	lsi_on(); iset(0, 10); IKEY(0xaaaa); ticks(8); start(50);
	if (k < 14) { ticks(33 + (uint32_t)k); cyc(30); IKEY(0xaaaa); } else { uint32_t a = LC; while (((LC - a) & 0xffff) < 500) IKEY(0xaaaa); K->x[0] = LC; }
	run_out();
}
/* B7: what a reset leaves: 0 a software reset with both registers set, 1 with an update under way and the LSI off, 2 with the watchdog running */
static void p_left(int k) {
	if (k < 2) { if (k == 0) lsi_on(); IKEY(0x5555); IWDG->PSCR = 3; IWDG->RLDR = 0x155; if (k == 0) settle_(); return; }
	lsi_on(); iset(2, 20); IKEY(0xcccc);
}
static void q_left(int k) { nln("iwdg.left", k); put(CAP->pscr); put(CAP->rldr); put(CAP->statr); put(CAP->rst & 3); if (k == 2) { Delay_Ms(20); put(0xa11fe); } }
static const phase_t ph[] = { { p_ireg, 0, 1, 0, 0 }, { p_upd, 0, 1, 0, 0 }, { p_nolsi, 0, 1, 0, 0 }, { p_period, q_cycles, NPER, 0, IW | ANY }, { p_order, q_period, 9, 0, IW | ANY }, { p_live, q_period, 18, 0, IW | ANY }, { p_late, q_period, 15, 0, IW | ANY }, { p_left, q_left, 3, 0, 0 } };

#else
// ------------------------------------------------------------------------------------------------ C: WWDG
/* words: the header of ch32fun has half words */
#define WD ((volatile struct wwdg *)0x40002c00)
struct wwdg { uint32_t CTLR, CFGR, STATR; };
#define RST1 RCC->APB1PRSTR
__attribute__((unused)) static void wrst(void) { RST1 = RCC_WWDGRST; RST1 = 0; }
static void wclk(int on) { if (on) RCC->APB1PCENR |= RCC_WWDGEN; else RCC->APB1PCENR &= ~RCC_WWDGEN; }
#define T_ (WD->CTLR & 0x7f)
#define TB(n) ((uint32_t)(n) << 7)
#if PART == 3
static void p_wset(int k) { (void)k; wclk(1); nl("wwdg.first"); for (int i = 0; i < 3; i++) put(CAP->ww[i]); WD->CFGR = 0x255; WD->CTLR = 0x55; }
static void p_wreg(int k) {
	(void)k;
	nl("wwdg.reset"); for (int i = 0; i < 3; i++) put(CAP->ww[i]);
	wclk(1); put2(WD->CFGR, WD->STATR);
	hold("wwdg.hold.cfgr", &WD->CFGR, ~0x200u); nl("wwdg.hold.ewi"); WD->CFGR = ~0u; put(WD->CFGR); WD->CFGR = 0x7f; put(WD->CFGR); wrst(); put(WD->CFGR);
	nl("wwdg.hold.ctlr"); static const uint32_t pat[] = { 0xffffff7f, 0, 0x55555555, 0xaaaaaa2a }; for (int i = 0; i < 4; i++) { wrst(); WD->CTLR = pat[i]; put(WD->CTLR); }
	hold("wwdg.hold.statr", &WD->STATR, ~0u);
	narrow("wwdg.w.cfgr", &WD->CFGR, 0, 0x0131); nl("wwdg.w.ctlr"); for (int i = 0; i < 4; i++) { wrst(); ((volatile uint8_t *)&WD->CTLR)[i] = 0x35; put(WD->CTLR); }
	nl("wwdg.hole"); for (int i = 3; i < 6; i++) { volatile uint32_t *a = &WD->CTLR + i; *a = 0x55; put(*a); }
	wrst(); nl("wwdg.noclock"); WD->CFGR = 0x11; wclk(0); put(WD->CFGR); WD->CFGR = 0x22; put(WD->CFGR); put(WD->CTLR); WD->CTLR = 0x33; put(WD->CTLR); wclk(1); put(WD->CFGR); put(WD->CTLR);
	/* the reset of the module switches a running watchdog off */
	nl("wwdg.rst"); wrst(); WD->CTLR = 0xff; put(WD->CTLR); WD->CTLR = 0x7f; put(WD->CTLR); wrst(); put(WD->CTLR); put(WD->CFGR); Delay_Ms(100); put(0xa11fe);
}

/* C2, C3: the cycle of a decrement. The sequence: WWDGRST for one cycle, the writes of the case, n cycles, CTLR, WWDGRST again (it switches the watchdog off). `when`: the smallest n whose T is at most v. */
static int pre_, case_, mid_;
static uint32_t at_(int n) {
	j_start(); j_w(&RST1, RCC_WWDGRST); j_w(&RST1, 0);
	if (case_ == 0) j_wait(pre_);                                                     /* nothing is written: WDGA = 0 */
	if (case_ == 1) { j_wait(pre_); j_wv(&WD->CTLR, 0xdf); }                          /* on behind pre_ cycles */
	if (case_ == 2) { j_wv(&WD->CTLR, 0xff); j_wait(pre_); j_wv(&WD->CTLR, 0xdf); }   /* T written while the watchdog runs */
	if (case_ == 3) { j_wv(&WD->CFGR, TB(1) | 0x7f); j_wv(&WD->CTLR, 0xff); j_wait(pre_); j_wv(&WD->CTLR, 0xdf); } /* the same with / 2 */
	if (case_ == 4) { j_wv(&WD->CTLR, 0xff); j_wait(pre_); j_wv(&WD->CFGR, TB(3) | 0x7f); } /* / 1 to / 8 */
	if (case_ == 5) { j_wv(&WD->CFGR, TB(3) | 0x7f); j_wv(&WD->CTLR, 0xff); j_wait(pre_); j_wv(&WD->CFGR, 0x7f); } /* / 8 to / 1 */
	if (case_ == 6) { j_wv(&WD->CTLR, 0xff); j_wait(pre_); j_w(&RCC->APB1PCENR, RCC->APB1PCENR & ~RCC_WWDGEN); j_wait(mid_); j_w(&RCC->APB1PCENR, RCC->APB1PCENR | RCC_WWDGEN); } /* the clock of the module off for mid_ cycles */
	if (case_ == 7) { j_wv(&WD->CTLR, 0x7f); j_wait(pre_); j_wv(&WD->CTLR, 0xdf); }   /* T written before WDGA */
	j_wait(n); j_r(&WD->CTLR); j_w(&RST1, RCC_WWDGRST); j_w(&RST1, 0); j_go();
	return r[0] & 0x7f;
}
static uint32_t when(uint32_t v, int lo, int hi) {
	if (at_(lo) <= v) return 0;
	if (at_(hi) > v) return ~0u;
	while (hi - lo > 1) { int m = (lo + hi) / 2; if (at_(m) <= v) hi = m; else lo = m; }
	return (uint32_t)hi;
}
/* T right behind the last write, then the first two decrements */
static void dec(const char *n, int c_, int p, int m, int step) { case_ = c_; pre_ = p; mid_ = m; nln(n, p / 100); uint32_t v = at_(0), a; put(v); a = when(v - 1, 0, step + 300); put(a); if (a < 0xfffff) put(when(v - 2, (int)a, (int)a + step + 300)); }
static const uint16_t ps[] = { 0, 500, 1000, 2000, 4000, 5000, 9000, 20000 };
static void p_count(int k) {
	(void)k; wclk(1);
	dec("wwdg.dec.off", 0, 0, 0, 4096);
	for (int i = 0; i < 6; i++) dec("wwdg.dec.on", 1, ps[i], 0, 4096);
	for (int i = 0; i < 6; i++) dec("wwdg.dec.write", 2, ps[i], 0, 4096);
	for (int i = 0; i < 7; i += 2) dec("wwdg.dec.tb1", 3, ps[i], 0, 8192);
	dec("wwdg.dec.before", 7, 1000, 0, 4096);
}
static void p_tb(int k) {
	(void)k; wclk(1);
	for (int i = 0; i < 8; i++) if (i != 3 && i != 4) dec("wwdg.tb.0-3", 4, ps[i], 0, 32768);
	for (int i = 0; i < 8; i++) if (i != 3 && i != 4) dec("wwdg.tb.3-0", 5, ps[i], 0, i < 5 ? 4096 : 36000);
	/* C5: the clock of the module off */
	dec("wwdg.clock.2000", 6, 1000, 2000, 4096); dec("wwdg.clock.8180", 6, 1000, 8180, 4096);
	wrst(); WD->CTLR = 0xc5; wclk(0); Delay_Ms(50); nl("wwdg.clock.on"); put(WD->CTLR); wclk(1); put(WD->CTLR); wrst(); put(0xa11fe);
	/* WDGA = 0: the counter stands, EWIF does not come */
	WD->CTLR = 0x42; cyc(20000); nl("wwdg.stands"); put2(WD->CTLR, WD->STATR);
}
static const phase_t ph[] = { { p_wset, 0, 1, 0, 0 }, { p_wreg, 0, 1, 20, 0 }, { p_count, 0, 1, 80, 0 }, { p_tb, 0, 1, 80, 0 } };
#else
// ------------------------------------------------------------------------------------------------ C4: EWIF and the interrupt
static volatile uint32_t irqs, mode_, lim_;
void WWDG_IRQHandler(void) __attribute__((interrupt));
void WWDG_IRQHandler(void) { if (mode_ & 1) WD->STATR = 0; if (mode_ & 2) WD->CTLR = 0xff; if (mode_ & 4) WD->CFGR = 0x7f; if (++irqs >= lim_) NVIC->IRER[0] = 1u << WWDG_IRQn; }
static void irq_go(uint32_t mode, uint32_t max) { irqs = 0; mode_ = mode; lim_ = max; NVIC->IPRR[0] = 1u << WWDG_IRQn; NVIC->IENR[0] = 1u << WWDG_IRQn; }
static void until_t(uint32_t t) { while (T_ != t) {} cyc(200); }
static void p_ewi(int k) {
	wclk(1); wrst(); nln("wwdg.ewi", k);
	switch (k) {
	case 0: WD->CTLR = 0xc2; until_t(0x41); put(WD->STATR); until_t(0x40); put(WD->STATR); while (1) {} /* not cleared, not fed */
	case 1: WD->CTLR = 0xc2; until_t(0x40); put(WD->STATR); WD->CTLR = 0xff; put(WD->STATR); WD->STATR = 1; put(WD->STATR); WD->STATR = 0; put(WD->STATR); wrst(); break; /* without EWI */
	case 2: WD->CTLR = 0x40; put(WD->STATR); cyc(100); put(WD->STATR); wrst(); WD->CTLR = 0xc0; cyc(100); put(WD->STATR); WD->STATR = 0; put(WD->STATR); wrst(); break; /* T = 0x40 by a write */
	case 3: WD->CTLR = 0xc1; until_t(0x40); put(WD->STATR); WD->STATR = 0; put(WD->STATR); cyc(500); put(WD->STATR); wrst(); put(WD->STATR); break; /* cleared while T = 0x40 */
	case 4: WD->CFGR = 0x27f; irq_go(0, 5); WD->CTLR = 0xc1; until_t(0x40); put2(irqs, WD->STATR); wrst(); cyc(100); put(WD->STATR); break; /* level: the handler clears nothing */
	case 5: WD->CFGR = 0x27f; irq_go(1, 5); WD->CTLR = 0xc1; until_t(0x40); put2(irqs, WD->STATR); wrst(); break;
	case 6: WD->CFGR = 0x27f; irq_go(4, 9); WD->CTLR = 0xc1; until_t(0x40); put2(irqs, WD->STATR); put(WD->CFGR); wrst(); put(WD->CFGR); break; /* the handler writes EWI = 0 */
	case 7: irq_go(1, 5); WD->CTLR = 0xc1; until_t(0x40); put2(irqs, WD->STATR); WD->CFGR = 0x27f; cyc(100); put2(irqs, WD->STATR); wrst(); break; /* EWI behind EWIF */
	case 8: WD->CFGR = 0x27f; irq_go(1, 5); WD->CTLR = 0x41; cyc(10000); put2(irqs, WD->STATR); wrst(); break; /* the watchdog off */
	case 9: WD->CFGR = 0x27f; irq_go(1, 5); WD->CTLR = 0x40; cyc(200); put2(irqs, WD->STATR); wrst(); break;
	case 10: WD->CFGR = 0x27f; irq_go(3, 100); WD->CTLR = 0xc1; { uint32_t t = now(); while (irqs < 4) asm volatile("wfi"); t = now() - t; put(irqs); put((t + 2048) / 4096); } wrst(); break; /* C8: asleep, the handler feeds */
	case 11: WD->CFGR = 0x27f; WD->CTLR = 0xc1; until_t(0x40); put(NVIC->IPR[0] >> 16 & 1); WD->STATR = 0; put(NVIC->IPR[0] >> 16 & 1); irq_go(1, 5); cyc(100); put(irqs); wrst(); break;
	}
}
static void p_ewi1(int k) { p_ewi(k + 1); }

// ------------------------------------------------------------------------------------------------ C6: the window, C7: the cycle of the reset
/* x[0]: 1 the write is done; behind it nothing for 1000 cycles, then the module is reset. post: 1 the watchdog reset the chip at once */
static void p_window(int k) {
	if (k == 0) nl("wwdg.window");
	wclk(1); wrst();
	static const struct { uint8_t w, t, v; } w_[] = { { 0x50, 0x52, 0xff }, { 0x50, 0x51, 0xff }, { 0x50, 0x50, 0xff }, { 0x50, 0x4f, 0xff }, { 0x30, 0x41, 0xff }, { 0x40, 0x40, 0xff }, { 0x50, 0x51, 0xd1 }, { 0x50, 0x51, 0x7f }, { 0x50, 0x4f, 0x7f }, { 0x7f, 0x7f, 0xff }, { 0x50, 0x4f, 0xbf }, { 0x50, 0x4f, 0x80 }, { 0x50, 0x4f, 0x00 }, { 0x7e, 0x7f, 0xff } };
	if (k < 14) { WD->CTLR = 0x80 | (w_[k].t == 0x7f ? 0x7f : w_[k].t + 1); WD->CFGR = w_[k].w; if (w_[k].t != 0x7f) until_t(w_[k].t); WD->CTLR = w_[k].v; }
	else if (k == 14) { WD->CFGR = 0x50; WD->CTLR = 0xff; }                                              /* the write that switches it on */
	else if (k == 15) { WD->CFGR = 0x50; WD->CTLR = 0xff; until_t(0x7e); WD->CFGR = 0x7f; WD->CTLR = 0xff; } /* the window opened first */
	else if (k == 16) { WD->CTLR = 0x20; cyc(5000); WD->CTLR = 0xff; }                                   /* on while T < 0x40 */
	else if (k == 17) { WD->CTLR = 0xff; WD->CFGR = 0x50; }                                              /* only the window changes */
	K->x[0] = 1; cyc(1000); wrst(); K->x[0] = 2;
}
static void q_window(int k) { (void)k; put(K->x[0] == 2 ? 0 : CAP->rst >> 30 & 1 ? 1 : 2); }
/* the SysTick stops with the reset: cycles from its zero, which comes right behind WWDGRST, to the reset */
static void p_cycle(int k) {
	if (k == 0) nl("wwdg.cycle");
	wclk(1); j_start(); j_w(&SysTick->CNT, 0); j_w(&RST1, RCC_WWDGRST); j_w(&RST1, 0);
	if (k == 0) { j_wait(1000); j_wv(&WD->CTLR, 0xc0); }
	if (k == 1) { j_wait(1000); j_wv(&WD->CTLR, 0xc1); }
	if (k == 2) { j_wait(5000); j_wv(&WD->CTLR, 0xc0); }
	if (k == 3) { j_wait(1000); j_wv(&WD->CTLR, 0xbf); }
	if (k == 4) { j_wait(1000); j_wv(&WD->CTLR, 0x80); }
	if (k == 5) { j_wv(&WD->CFGR, 0x50); j_wv(&WD->CTLR, 0xff); j_wait(1000); j_wv(&WD->CTLR, 0xff); }
	if (k == 6) { j_wv(&WD->CTLR, 0xff); j_wait(1000); j_wv(&WD->CTLR, 0x3f); }
	if (k == 7) { j_wv(&WD->CFGR, TB(1) | 0x7f); j_wait(1000); j_wv(&WD->CTLR, 0xc0); }
	j_go(); while (1) {}
}
static void q_cycle(int k) { (void)k; put(CAP->cnt); }
static const phase_t ph[] = { { p_ewi, 0, 1, 10, WW }, { p_ewi1, 0, 11, 10, 0 }, { p_window, q_window, 18, 10, WW | ANY }, { p_cycle, q_cycle, 8, 10, WW } };
#endif
#endif

int main(void) { phases(ph, sizeof(ph) / sizeof(ph[0])); }
