// GPIO, AFIO and EXTI of the chip, second half (M16): docs/PRUZKUM-PERIFERII.md 4, groups D (EXTI), E (times) and F (floating pins).
// Output: GPIOPROBE <case> <values>. Group F comes behind GPIOPROBE.END: it lasts 40 s and says something about the board, the emulator does not imitate it (P7 a).
// The cases with sleep are guarded by the interrupt of SysTick and by the IWDG, the delay at the start leaves time to program the chip again (docs/PROGRAMATOR.md).
#include "../probe_common/gpio.h"

static char fl(uint32_t v) { return v ? '1' : '0'; }
/* Line 0 listens to PD0; PC0 is the other pin of the line (something on the boards pulls it down, a weak pull up does not lift it). */
#define LP PD_(0)
#define LP2 PC_(0)
/* PD0 on line 0 with the level l, edges r and f, no flag */
static void line0(int l, int r_, int f) { set(LP, l); pin(LP, OUT_); ex_map(0, 3); Delay_Us(1); ex_on(1, r_, f); Delay_Us(1); EXTI->INTFR = 0x3ff; }
static uint32_t flags(void) { Delay_Us(1); uint32_t v = EXTI->INTFR; EXTI->INTFR = 0x3ff; Delay_Us(1); return v; }

// ------------------------------------------------------------------------------------------------ D: EXTI
static void group_d1(void) {
	/* an edge while INTENR = 0, then INTENR = 1; the same with SWIEVR: INTFR behind each, SWIEVR */
	line0(0, 1, 0); EXTI->INTENR = 0; set(LP, 1); id("late.edge"); HS(flags()); EXTI->INTENR = 1; HS(flags()); E();
	ex_off(); id("late.sw"); EXTI->SWIEVR = 1; Delay_Us(1); HS(EXTI->INTFR); HS(EXTI->SWIEVR); EXTI->INTENR = 1; Delay_Us(1); HS(EXTI->INTFR); HS(EXTI->SWIEVR); EXTI->INTFR = 1; Delay_Us(1); HS(EXTI->INTFR); HS(EXTI->SWIEVR); E();
	/* the same with the event enabled first */
	ex_off(); id("late.sw-event"); EXTI->EVENR = 1; EXTI->SWIEVR = 1; Delay_Us(1); HS(EXTI->INTFR); EXTI->INTENR = 1; Delay_Us(1); HS(EXTI->INTFR); HS(EXTI->SWIEVR); E(); ex_off(); EXTI->SWIEVR = 0;
}
/* a change of the settings with the level l on the line: the flags behind the change and behind the way back */
enum { SET_EDGE, SET_INT, SET_MAP, SET_MAPSAME, SET_ANALOG, SET_FLOAT, SET_PORTCLK, SET_AFCLK, SET_AFRST, SET_PA12, SETS };
static const char *const set_[] = { "edge", "intenr", "exticr", "exticr-same", "analog", "pull", "port-clock", "afio-clock", "afio-reset", "port-a" };
static void change(int k, int back, int l, int r_, int f) {
	switch (k) {
	case SET_EDGE: if (back) { EXTI->RTENR = EXTI->FTENR = 0; } else { EXTI->RTENR = 0; EXTI->FTENR = 0; Delay_Us(1); EXTI->RTENR = (uint32_t)r_; EXTI->FTENR = (uint32_t)f; } break;
	case SET_INT: EXTI->INTENR = 0; Delay_Us(1); EXTI->INTENR = 1; break;
	case SET_MAP: set(LP2, !l); pin(LP2, OUT_); ex_map(0, back ? 3 : 2); break;
	case SET_MAPSAME: set(LP2, l); pin(LP2, OUT_); Delay_Us(1); ex_map(0, back ? 3 : 2); break;
	case SET_ANALOG: pin(LP, back ? OUT_ : 0); break;
	case SET_FLOAT: pin(LP, back ? OUT_ : PULL_); break; /* OUTDR chooses the pull to the same level */
	case SET_PORTCLK: if (back) RCC->APB2PCENR |= RCC_APB2Periph_GPIOD; else RCC->APB2PCENR &= ~RCC_APB2Periph_GPIOD; break;
	case SET_AFCLK: if (back) RCC->APB2PCENR |= RCC_APB2Periph_AFIO; else RCC->APB2PCENR &= ~RCC_APB2Periph_AFIO; break;
	case SET_AFRST: if (back) ex_map(0, 3); else { RCC->APB2PRSTR |= RCC_AFIORST; RCC->APB2PRSTR &= ~RCC_AFIORST; } break;
	case SET_PA12: ex_map(0, back ? 3 : 0); break;
	}
}
static void group_d2(void) {
	for (int k = 0; k < SETS; k++) {
		id(cat("false.", set_[k]));
		for (int l = 0; l < 2; l++) for (int f = 0; f < 2; f++) { line0(l, !f, f); change(k, 0, l, !f, f); C(fl(flags())); change(k, 1, l, !f, f); C(fl(flags())); SP(); ex_off(); }
		E(); pin(LP2, FLOAT_);
	}
}
static volatile uint8_t n17_, n20_, n21_, log_[8], nlog_;
void PVD_IRQHandler(void) __attribute__((interrupt));
void PVD_IRQHandler(void) { EXTI->INTFR = 0x100; n17_++; }
void AWU_IRQHandler(void) __attribute__((interrupt));
void AWU_IRQHandler(void) { EXTI->INTFR = 0x200; n21_++; }
static void swi(uint32_t v) { EXTI->SWIEVR = v; Delay_Us(1); HS(EXTI->SWIEVR); H(EXTI->INTFR); C(','); SP(); }
static void group_d3(void) {
	ex_off(); EXTI->INTENR = 0x3ff;
	id("sw.again"); swi(1); swi(1); swi(0); swi(1); swi(3); EXTI->INTFR = 1; Delay_Us(1); HS(EXTI->SWIEVR); HS(EXTI->INTFR); swi(1); swi(2); EXTI->INTFR = 0x3ff; Delay_Us(1); HS(EXTI->SWIEVR); HS(EXTI->INTFR); E();
	/* the flag of an edge stands, SWIEVR comes; SWIEVR stands, the edge comes */
	id("sw.edge"); line0(0, 1, 0); set(LP, 1); Delay_Us(1); swi(1); EXTI->INTFR = 1; swi(0); line0(0, 1, 0); swi(1); EXTI->SWIEVR = 0; set(LP, 1); Delay_Us(1); HS(EXTI->INTFR); E();
	ex_off(); id("sw.write0-after"); EXTI->INTENR = 1; swi(1); swi(0); EXTI->INTFR = 1; swi(0); swi(1); E(); ex_off(); EXTI->SWIEVR = 0;
	EXTI->INTENR = 0x300; NVIC_EnableIRQ(PVD_IRQn); NVIC_EnableIRQ(AWU_IRQn);
	id("sw.irq89"); EXTI->SWIEVR = 0x100; Delay_Us(5); D(n17_); D(n21_); SP(); HS(EXTI->SWIEVR); EXTI->SWIEVR = 0x200; Delay_Us(5); D(n17_); D(n21_); SP(); EXTI->SWIEVR = 0x300; Delay_Us(5); D(n17_); D(n21_); E();
	NVIC_DisableIRQ(PVD_IRQn); NVIC_DisableIRQ(AWU_IRQn); ex_off();
}

/* sequences on line 0 = PD0, rising */
static int k_, rise_;
static void s_line(void) { line0(!rise_, rise_, !rise_); }
static void w_edge(void) { j_w(&GPIOD->BSHR, rise_ ? 1 : 0x10000); }
static char seq1(void) { j_r(&EXTI->INTFR); j_go(); return fl(r[0]); }
static void group_d4(void) {
	/* the flag is cleared k cycles before (c-) and behind the edge: is it set at the end? */
	rise_ = 1;
	id("clear.before"); for (k_ = 0; k_ < 4; k_++) { s_line(); EXTI->SWIEVR = 1; Delay_Us(1); j_start(); j_w(&EXTI->INTFR, 1); j_n(k_); w_edge(); j_n(20); C(seq1()); } E();
	id("clear.behind"); for (k_ = 0; k_ < 8; k_++) { s_line(); j_start(); w_edge(); j_n(k_); j_w(&EXTI->INTFR, 1); j_n(20); C(seq1()); } E();
	id("clear.behind-set"); for (k_ = 0; k_ < 8; k_++) { s_line(); EXTI->SWIEVR = 1; Delay_Us(1); j_start(); w_edge(); j_n(k_); j_w(&EXTI->INTFR, 1); j_n(20); C(seq1()); } E();
	id("clear.behind-sw"); for (k_ = 0; k_ < 8; k_++) { s_line(); j_start(); j_w(&EXTI->SWIEVR, 1); j_n(k_); j_w(&EXTI->INTFR, 1); j_n(20); C(seq1()); } E();
	ex_off(); EXTI->SWIEVR = 0;
}
static void group_d5(void) {
	/* one pulse of n cycles from TIM2 CH3 (PWM 2, one pulse mode), high and low: rising, falling */
	pin(PC_(0), AF_); ex_map(0, 2);
	for (int inv = 0; inv < 2; inv++) {
		id(nm("pulse.", inv));
		for (int n = 1; n < 5; n++) for (int f = 0; f < 2; f++) {
			timers_reset(); TIM2->ATRLR = 20; TIM2->CH3CVR = (uint32_t)(21 - n); TIM2->CHCTLR2 = 0x70; TIM2->CCER = 0x100 | inv << 9; TIM2->SWEVGR = 1; TIM2->INTFR = 0;
			Delay_Us(1); ex_on(1, !f, f); Delay_Us(1); TIM2->CTLR1 = 9; C(fl(flags())); if (f) SP();
		}
		E();
	}
	/* the shortest pulse of the GPIO; two edges of one direction 4 cycles apart with the clear between */
	id("pulse.gpio"); for (int f = 0; f < 2; f++) { line0(0, !f, f); j_start(); j_w(&GPIOD->BSHR, 1); j_w(&GPIOD->BSHR, 0x10000); j_n(20); C(seq1()); } E();
	timers_reset(); ex_off(); pin(PC_(0), FLOAT_);
}

/* The handler of EXTI7_0 runs from SRAM: code of the case, or a jump to a function. tp is free (no code of this program uses it outside of the sequences). */
uint32_t hc_[32] __attribute__((used));
static volatile uint32_t cnt_;
void EXTI7_0_IRQHandler(void) __attribute__((naked));
void EXTI7_0_IRQHandler(void) { asm volatile("lui tp, %hi(hc_)\n jr %lo(hc_)(tp)"); }
static void h_log(void) __attribute__((interrupt));
static void h_log(void) { uint32_t v = EXTI->INTFR; if (nlog_ < 8) log_[nlog_++] = (uint8_t)v; else EXTI->INTENR = 0, v = 0xff; EXTI->INTFR = v == 0xff ? 0xff : v & -v; Delay_Us(1); }
static void h_call(void) { uint32_t a = (uint32_t)h_log; hc_[0] = ((a + 0x800) & 0xfffff000) | 4u << 7 | 0x37; hc_[1] = (a & 0xfff) << 20 | 4u << 15 | 0x67; asm volatile("fence"); }
/* cnt_++, clear line 0, n nops, mret */
static void h_clear(int n) {
	uint32_t a = (uint32_t)&cnt_; int i = 0;
	hc_[i++] = 0x34051073;                                             /* csrw mscratch, a0 */
	hc_[i++] = ((a + 0x800) & 0xfffff000) | 10u << 7 | 0x37;           /* lui a0, cnt_ */
	hc_[i++] = (a & 0xfff) << 20 | 10u << 15 | 2u << 12 | 4u << 7 | 3; /* lw tp, cnt_ */
	hc_[i++] = 1u << 20 | 4u << 15 | 4u << 7 | 0x13;                   /* addi tp, tp, 1 */
	uint32_t o = a & 0xfff; hc_[i++] = (o >> 5) << 25 | 4u << 20 | 10u << 15 | 2u << 12 | (o & 31) << 7 | 0x23; /* sw tp, cnt_ */
	hc_[i++] = 0x34002573;                                             /* csrr a0, mscratch */
	hc_[i++] = 0x40010237; hc_[i++] = 1u << 20 | 4u << 15 | 4u << 7 | 0x13; /* tp = 0x40010001: bit 0 is written to 0x40010414 */
	hc_[i++] = (0x413u >> 5) << 25 | 4u << 20 | 4u << 15 | 2u << 12 | (0x413 & 31) << 7 | 0x23;
	while (n--) hc_[i++] = 0x13;
	hc_[i++] = 0x30200073;
	asm volatile("fence");
}
static void group_d6(void) {
	h_call(); NVIC_EnableIRQ(EXTI7_0_IRQn);
	/* INTFR at each entry: three lines at once; both edges of one line; a second edge while the flag stands */
	ex_off(); EXTI->INTENR = 0x3ff & 0xff;
	id("irq.lines"); nlog_ = 0; EXTI->SWIEVR = 0x92; Delay_Us(30); for (int i = 0; i < nlog_; i++) HS(log_[i]); E();
	id("irq.both-edges"); nlog_ = 0; line0(0, 1, 1); set(LP, 1); Delay_Us(20); D(nlog_); set(LP, 0); Delay_Us(20); D(nlog_); E();
	id("irq.edge-while-flag"); NVIC_DisableIRQ(EXTI7_0_IRQn); nlog_ = 0; for (int i = 0; i < 4; i++) { set(LP, !(i & 1)); Delay_Us(1); } NVIC_EnableIRQ(EXTI7_0_IRQn); Delay_Us(30); D(nlog_); E();
	/* D7: the flag cleared n cycles before mret: entries for one edge, and for one SWIEVR */
	line0(0, 1, 0);
	id("late-clear.edge"); for (int n = 0; n < 8; n++) { h_clear(n); set(LP, 0); Delay_Us(1); cnt_ = 0; set(LP, 1); Delay_Us(10); D((int)cnt_); } E();
	id("late-clear.sw"); for (int n = 0; n < 8; n++) { h_clear(n); cnt_ = 0; EXTI->SWIEVR = 1; Delay_Us(10); D((int)cnt_); } E();
	NVIC_DisableIRQ(EXTI7_0_IRQn); ex_off();
}

/* D8: sleep. The guard: SysTick after 4 ms. */
static volatile uint8_t guard_;
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->CTLR &= ~2u; SysTick->SR = 0; guard_ = 1; }
static void feed(void) { IWDG->CTLR = 0xaaaa; }
static char nap(int wfe) {
	guard_ = 0; feed();
	SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 192000; SysTick->CTLR |= 2;
	if (wfe) NVIC->SCTLR |= 8; else NVIC->SCTLR &= ~8u;
	asm volatile(".option push\n.option norvc\n wfi\n nop\n nop\n.option pop");
	char c_ = guard_ ? 'g' : 'e';
	SysTick->CTLR &= ~2u; NVIC->SCTLR &= ~8u;
	return c_;
}
static void group_d8(void) {
	NVIC_EnableIRQ(SysTick_IRQn);
	/* the guard woke the core with its interrupt: does the next WFE return at once? Then nothing is left. */
	while (nap(1) != 'g') {}
	id("sleep.after-irq"); C(nap(1)); C(nap(1)); E();
	/* e: the edge or the event of EXTI woke the core, g: the guard. After an e a second sleep, then the flags. The PFIC does not enable EXTI7_0. */
	for (int w = 0; w < 2; w++) for (int m = 0; m < 4; m++) {
		id(nm(w ? "sleep.wfe." : "sleep.wfi.", m));
		for (int s = 0; s < 3; s++) { /* the edge before the sleep, in the sleep, SWIEVR before */
			timers_reset(); NVIC->IPRR[0] = ~0u; NVIC->IPRR[1] = ~0u; while (nap(1) != 'g') {} nap(1); /* no event left */
			line0(0, 1, 0); EXTI->INTENR = m & 1; EXTI->EVENR = (uint32_t)m >> 1;
			if (s == 0) set(LP, 1);
			if (s == 2) EXTI->SWIEVR = 1;
			if (s == 1) { ex_on(0, 0, 0); ex_map(0, 2); pin(PC_(0), AF_); TIM2->PSC = 47; TIM2->ATRLR = 60000; TIM2->CH3CVR = 1000; TIM2->CHCTLR2 = 0x70; TIM2->CCER = 0x100; TIM2->SWEVGR = 1; TIM2->CTLR1 = 1; EXTI->INTFR = 1; EXTI->RTENR = 1; EXTI->INTENR = m & 1; EXTI->EVENR = (uint32_t)m >> 1; }
			Delay_Us(2);
			char c_ = nap(w); C(c_); if (c_ == 'e') C(nap(w)); C('/'); HS(EXTI->INTFR); ex_off(); EXTI->SWIEVR = 0;
		}
		E();
	}
	timers_reset(); NVIC_DisableIRQ(SysTick_IRQn);
}
static void group_d9(void) {
	/* edges from TIM2 on PC0 without the clock of the port, of AFIO, of both */
	static const uint32_t ck[] = { 0, RCC_APB2Periph_GPIOC, RCC_APB2Periph_AFIO, RCC_APB2Periph_GPIOC | RCC_APB2Periph_AFIO };
	id("no-clock");
	for (int i = 0; i < 4; i++) {
		timers_reset(); tim_on(TIM2); TIM2->CCER = 0x100; frc(TIM2, 3, 0); pin(PC_(0), AF_); ex_map(0, 2); ex_on(1, 1, 0); Delay_Us(1); EXTI->INTFR = 1;
		RCC->APB2PCENR &= ~ck[i]; frc(TIM2, 3, 1); Delay_Us(1); C(fl(EXTI->INTFR)); EXTI->INTFR = 1; frc(TIM2, 3, 0); frc(TIM2, 3, 1); RCC->APB2PCENR |= ck[i]; C(fl(EXTI->INTFR)); SP(); ex_off();
	}
	E(); timers_reset(); pin(PC_(0), FLOAT_);
}

// ------------------------------------------------------------------------------------------------ E: times
/* E1, E2: a timer makes an edge; CNT, INDR and INTFR read k cycles behind CEN */
static int tm_;
static void s_tim(void) {
	TIM_TypeDef *t = tm_ ? TIM1 : TIM2;
	int p = tm_ ? PC_(3) : PC_(0), n = tm_ ? 3 : 0;
	timers_reset(); t->ATRLR = 100; t->CH3CVR = 8; t->CHCTLR2 = rise_ ? 0x70 : 0x60; t->CCER = 0x100; if (tm_) t->BDTR = TIM_MOE; t->SWEVGR = 1; t->CNT = 0; t->CTLR1 = 1; Delay_Us(1); t->CTLR1 = 0; t->CNT = 0; t->SWEVGR = 1; t->CTLR1 = 1; t->CTLR1 = 0; t->CNT = 1;
	pin(p, AF_); ex_map(n, 2); ex_on(1u << n, rise_, !rise_); Delay_Us(1); EXTI->INTFR = 0x3ff;
}
static void p_tim(void) { j_w(&TIM2->CTLR1, 1); }
static void p_bshr(void) { w_edge(); }
static void p_sw(void) { j_w(&EXTI->SWIEVR, 1); }
static void s_sw(void) { ex_off(); EXTI->INTENR = 1; }
static void s_swset(void) { ex_off(); EXTI->INTENR = 1; EXTI->SWIEVR = 1; Delay_Us(1); }
static void p_clr(void) { j_w(&EXTI->INTFR, 1); }
/* a register written k cycles behind CEN around an edge of TIM2 on PC0: the flag at the end. What is written: 1 = the flag cleared, again with a flag that stands already, a setting taken
 * away (off) or given (on) */
static void group_window(void) {
	static volatile uint32_t *const rg[] = { &EXTI->INTFR, &EXTI->INTFR, &EXTI->INTENR, &EXTI->RTENR };
	static const char *const rn[] = { "clear", "clear-set", "intenr", "rtenr" };
	rise_ = 1; tm_ = 0;
	for (int i = 0; i < 4; i++) for (int on = 0; on < (i < 2 ? 1 : 2); on++) {
		id(nm(cat("window.", rn[i]), on));
		for (k_ = 0; k_ < 16; k_++) {
			s_tim(); uint32_t v = i < 2 || on ? 1 : 0;
			if (i == 1) { EXTI->SWIEVR = 1; Delay_Us(1); }
			if (on) *rg[i] = 0;
			j_start(); p_tim(); j_n(k_); j_w(rg[i], v); j_n(20); C(seq1());
		}
		E();
	}
	timers_reset(); ex_off(); EXTI->SWIEVR = 0; pin(PC_(0), FLOAT_);
}
static void s_map(void) { line0(0, 1, 0); set(LP2, 1); pin(LP2, OUT_); }
static void p_map(void) { j_w(&AFIO->EXTICR, 2); }
static void group_e(void) {
	setup_ = s_tim; tm_ = 0;
	for (rise_ = 0; rise_ < 2; rise_++) {
		trace(nm("edge.cnt.", rise_), p_tim, &TIM2->CNT, 0, 0xff, 14);
		trace(nm("edge.indr.", rise_), p_tim, &GPIOC->INDR, 0, 1, 24);
		trace(nm("edge.intfr.", rise_), p_tim, &EXTI->INTFR, 0, 1, 24);
	}
	timers_reset(); ex_off(); group_window();
	setup_ = s_line;
	for (rise_ = 0; rise_ < 2; rise_++) { trace(nm("bshr.indr.", rise_), p_bshr, &GPIOD->INDR, 0, 1, 10); trace(nm("bshr.intfr.", rise_), p_bshr, &EXTI->INTFR, 0, 1, 10); }
	setup_ = s_sw; trace("sw.intfr", p_sw, &EXTI->INTFR, 0, 1, 10); trace("sw.swievr", p_sw, &EXTI->SWIEVR, 0, 1, 10);
	setup_ = s_swset; trace("clear.intfr", p_clr, &EXTI->INTFR, 0, 1, 10); trace("clear.swievr", p_clr, &EXTI->SWIEVR, 0, 1, 10);
	setup_ = s_map; trace("exticr.intfr", p_map, &EXTI->INTFR, 0, 1, 10); pin(LP2, FLOAT_);
	ex_off(); setup_ = load;
	/* E4: from the write of BSHR (or CFGLR) to the capture of the same pin by TIM2: the captured CNT. Speeds 1, 2, 3 push-pull up and down, open drain down; PC0 (CH3) and PD3 (CH2) */
	for (int q = 0; q < 2; q++) {
		int p = q ? PD_(3) : PC_(0), b = p & 15;
		id(nm("capture.bshr.", q));
		for (int s = 1; s < 4; s++) { for (int m = 0; m < 2; m++) {
			int up = m == 0;
			timers_reset(); set(p, !up); pin(p, s); Delay_Us(5);
			if (q) { TIM2->CHCTLR1 = 0x100; TIM2->CCER = (uint32_t)(1 | !up << 1) << 4; } else { TIM2->CHCTLR2 = 1; TIM2->CCER = (uint32_t)(1 | !up << 1) << 8; }
			j_start(); j_w(&TIM2->CTLR1, 1); j_n(4); j_w(&port_(p)->BSHR, up ? 1u << b : 0x10000u << b); j_n(30); j_r(q ? &TIM2->CH2CVR : &TIM2->CH3CVR); j_go(); D((int)(r[0] & 0xffff)); C(m ? ' ' : ',');
		} }
		E();
	}
	/* open drain: the pin was charged to 1 */
	id("z.capture.od"); for (int s = 1; s < 4; s++) { int p = PD_(3); timers_reset(); set(p, 1); pin(p, OUT_); Delay_Us(1); TIM2->CHCTLR1 = 0x100; TIM2->CCER = 0x30; pin(p, s | 4); j_start(); j_w(&TIM2->CTLR1, 1); j_n(4); j_w(&GPIOD->BSHR, 0x80000); j_n(30); j_r(&TIM2->CH2CVR); j_go(); D((int)(r[0] & 0xffff)); SP(); } E();
	timers_reset();
	for (int up = 1; up >= 0; up--) { /* the output is switched on with the other level than the charge of the pin */
		id(up ? "capture.cfglr" : "z.capture.cfglr");
		timers_reset(); int p = PD_(3); set(p, !up); pin(p, OUT_); Delay_Us(2); pin(p, FLOAT_); set(p, up); uint32_t w = (GPIOD->CFGLR & ~0xf000u) | 0x3000;
		TIM2->CHCTLR1 = 0x100; TIM2->CCER = (uint32_t)(1 | !up << 1) << 4;
		j_start(); j_w(&TIM2->CTLR1, 1); j_n(4); j_w(&GPIOD->CFGLR, w); j_n(30); j_r(&TIM2->CH2CVR); j_go(); D((int)(r[0] & 0xffff)); E();
	}
	timers_reset(); pin(PD_(3), FLOAT_); set(PD_(3), 0);
	/* edges that no pin makes: TIM2 CH3 goes from PC0 = 0 to PD2 = 1 (the mapping), PC0 = 1 into the analog mode */
	id("capture.remap"); set(PC_(0), 0); set(PD_(2), 1); pin(PC_(0), OUT_); pin(PD_(2), OUT_); TIM2->CHCTLR2 = 1; TIM2->CCER = 0x100;
	j_start(); j_w(&TIM2->CTLR1, 1); j_n(4); j_w(&AFIO->PCFR1, 0x100); j_n(30); j_r(&TIM2->CH3CVR); j_go(); D((int)(r[0] & 0xffff)); E(); AFIO->PCFR1 = 0; timers_reset(); pin(PD_(2), FLOAT_); set(PD_(2), 0);
	id("capture.analog"); set(PC_(0), 1); TIM2->CHCTLR2 = 1; TIM2->CCER = 0x300; Delay_Us(1);
	{ uint32_t w = GPIOC->CFGLR & ~15u; j_start(); j_w(&TIM2->CTLR1, 1); j_n(4); j_w(&GPIOC->CFGLR, w); j_n(30); j_r(&TIM2->CH3CVR); j_go(); D((int)(r[0] & 0xffff)); E(); } timers_reset(); pin(PC_(0), FLOAT_); set(PC_(0), 0);
	/* E5: a weak pull against the level of before, cycles from the write of BSHR to INDR: up and down for each free pin, the board takes part */
	for (int up = 0; up < 2; up++) {
		id(nm("val.pull.", up));
		for (unsigned i = 0; i < sizeof(free_pins); i++) {
			int p = free_pins[i], b = p & 15, k = 0;
			for (; k < 2000; k += k < 100 ? 1 : 10) {
				set(p, !up); pin(p, OUT_); Delay_Us(2); pin(p, PULL_); j_start(); j_w(&port_(p)->BSHR, up ? 1u << b : 0x10000u << b); j_wait(k); j_r(&port_(p)->INDR); j_go();
				if ((int)(r[0] >> b & 1) == up) break;
			}
			pin(p, FLOAT_); set(p, 0); C((char)(p < 16 ? 'a' : p < 48 ? 'c' : 'd')); D(b); C('='); D(k); SP();
		}
		E();
	}
}

// ------------------------------------------------------------------------------------------------ F: floating pins
static uint32_t in_(void) { return (GPIOA->INDR & 0xff) | (GPIOC->INDR & 0xff) << 8 | (GPIOD->INDR & 0xff) << 16; }
static int bit_(int p) { return (p & 15) + (p < 16 ? 0 : p < 48 ? 8 : 16); }
static uint32_t and_, or_;
static void group_f(void) {
	id("val.float.reset"); HS(and_); HS(or_); E();
	/* charged by the output (0), by the pull (1): how long does each pin keep the level l, in us (at most 10 s, - longer); edges seen by EXTI: lines 0 PD0, 1 PA1, 2 PD2, 3 PD3, 4 PD4 */
	for (int m = 0; m < 2; m++) for (int l = 0; l < 2; l++) {
		uint32_t t[9], n[5] = { 0, 0, 0, 0, 0 }, left = 0;
		for (int i = 0; i < 9; i++) { set(free_pins[i], l); pin(free_pins[i], m ? PULL_ : OUT_); t[i] = 0; left |= 1u << bit_(free_pins[i]); }
		Delay_Ms(1); AFIO->EXTICR = 3 | 0 << 2 | 3 << 4 | 3 << 6 | 3 << 8; ex_on(0x1f, 1, 1); feed();
		for (int i = 0; i < 9; i++) pin(free_pins[i], FLOAT_);
		uint32_t t0 = SysTick->CNT, now;
		while ((now = SysTick->CNT - t0) < 480000000u) {
			uint32_t ch = (in_() ^ (l ? ~0u : 0)) & left, v = EXTI->INTFR;
			if (v) { EXTI->INTFR = v; for (int i = 0; i < 5; i++) n[i] += v >> i & 1; }
			if (ch) { left &= ~ch; for (int i = 0; i < 9; i++) if (ch >> bit_(free_pins[i]) & 1) t[i] = now / 48 + 1; }
			feed();
		}
		ex_off();
		id(nm(nm("val.float.", m), l)); for (int i = 0; i < 9; i++) { int p = free_pins[i]; C((char)(p < 16 ? 'a' : p < 48 ? 'c' : 'd')); D(p & 15); C('='); if (t[i]) D((int)t[i]); else C('-'); SP(); } E();
		id(nm(nm("val.float.edges.", m), l)); for (int i = 0; i < 5; i++) { D((int)n[i]); SP(); } E();
	}
	pins_off();
}

int main(void) {
	for (volatile uint32_t i = 0; i < 600000; i++) {} /* about 3 s at 8 MHz */
	probe_start(); and_ = ~0u; for (int i = 0; i < 256; i++) { uint32_t v = in_(); and_ &= v; or_ |= v; }
	adc_on();
	group_d1();
	group_d2();
	group_d3();
	group_d4();
	group_d5();
	group_d6();
	group_d9();
	group_e();
	IWDG->CTLR = 0x5555; IWDG->PSCR = 6; IWDG->RLDR = 0xfff; IWDG->CTLR = 0xcccc;
	group_d8();
	S(PROBE_NAME ".END"); E();
	feed();
	group_f();
	S(PROBE_NAME ".F"); E();
	while (1) feed();
}
