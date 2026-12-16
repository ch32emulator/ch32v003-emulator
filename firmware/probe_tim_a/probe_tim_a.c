// What TIM1 and TIM2 do on the CH32V003, first part (docs/PRUZKUM-PERIFERII.md 1, groups A, B, C, H): counter, prescaler and update,
// flags and interrupts, output compare and PWM on the pins, DMA. Assumptions A-040 and A-041.
//   TIMPROBE [t1.|t2.]<case> <values>
// A trace prints the value of a register 0, 1, 2 … cycles after the last write of a sequence (probe_common/probe.h). Pins driven: the free
// ones only (PD2, PA1, PC3, PC4, PD0, PA2, PD4, PD3, PC0).
#define PROBE_NAME "TIMPROBE"
#include "../probe_common/probe.h"

static int j; /* parameter of the sequences */

/* name of a case with a number behind it */
static char nm_[24];
static const char *nm(const char *s, int v) {
	int n = 0;
	while (*s) nm_[n++] = *s++;
	if (v >= 100) nm_[n++] = (char)('0' + v / 100);
	if (v >= 10) nm_[n++] = (char)('0' + v / 10 % 10);
	nm_[n++] = (char)('0' + v % 10);
	nm_[n] = 0;
	return nm_;
}
static void t_cnt(const char *s, fn_t pg, int n) { trace(s, pg, &T->CNT, 0, 0xffff, n); }
/* flags UIF, CC1IF…CC4IF as a hexadecimal number */
static void t_fl(const char *s, fn_t pg, int n) { trace(s, pg, &T->INTFR, 0, 0xffff, n); }
static void t_dir(const char *s, fn_t pg, int n) { trace(s, pg, &T->CTLR1, 4, 1, n); }
static void t_cen(const char *s, fn_t pg, int n) { trace(s, pg, &T->CTLR1, 0, 1, n); }
static void show(void) { H(T->CNT); C('/'); H(T->INTFR); C('/'); H(T->CTLR1); C(' '); }

// ------------------------------------------------------------------------------------------------ A: counter
static void pg_resume(void) { pg_cen(); j_n(j); j_w(&T->CTLR1, 0); j_n(10); pg_cen(); }
static void pg_resume_ug(void) { pg_cen(); j_n(j); j_w(&T->CTLR1, 0); j_n(4); j_w(&T->SWEVGR, TIM_UG); j_n(5); pg_cen(); }
static void pg_cntw(void) { pg_cen(); j_n(j); j_w(&T->CNT, 50); }
static void pg_pscw(void) { pg_cen(); j_n(6); j_w(&T->PSC, 3); }
static void pg_pscug(void) { pg_pscw(); j_n(2); j_w(&T->SWEVGR, TIM_UG); }
static void pg_arrw(void) { pg_cen(); j_n(j); j_w(&T->ATRLR, 12); }
static void pg_arpeoff(void) { pg_cen(); j_w(&T->ATRLR, 12); j_n(2); j_w(&T->CTLR1, TIM_CEN); }
static void pg_stop(void) { pg_cen(); j_n(j); j_w(&T->CTLR1, 0); }
static void pg_clear(void) { pg_cen(); j_n(j); j_w(&T->INTFR, 0); }
static void pg_ug(void) { pg_cen(); j_n(j); j_w(&T->SWEVGR, TIM_UG); }
static void pg_ugonly(void) { j_w(&T->SWEVGR, TIM_UG); }
static void pg_ug_cen(void) { pg_ugonly(); j_n(5); pg_cen(); }
static void pg_rptw(void) { pg_cen(); j_n(j); j_w(&TIM1->RPTCR, 1); }
/* the registers without UG behind the load: shadow registers keep the values of `load` with the changes undone */
static void load_rpt_noug(void) { load(); TIM1->RPTCR = 2; }

static void group_a(void) {
	static const uint8_t pscs[] = { 0, 1, 2, 7 };
	defaults();
	for (int i = 0; i < 4; i++) { c.psc = pscs[i]; t_cnt(nm("cen.psc", c.psc), pg_cen, c.psc == 7 ? 20 : 8); }
	/* stopped in the middle of a step of the prescaler and started again: does the prescaler go on or start anew? */
	for (j = 1; j < 8; j += 3) t_cnt(nm("resume.psc7.", j), pg_resume, 12);
	j = 5; t_cnt("resume.psc7-ug", pg_resume_ug, 12); /* UG while the counter stands */
	c.psc = 0;
	j = 4; t_cnt("cnt-write.psc0", pg_cntw, 5);
	c.psc = 7;
	for (j = 1; j < 8; j += 2) t_cnt(nm("cnt-write.psc7.", j), pg_cntw, 12);
	c.psc = 0;
	c.arr = 15;
	t_cnt("psc-write", pg_pscw, 30);
	t_cnt("psc-write-ug", pg_pscug, 14);

	/* ATRLR */
	c.arr = 100; c.cnt = 0;
	j = 6; t_cnt("arr.ahead", pg_arrw, 12);
	c.ctlr1 = TIM_ARPE;
	c.arr = 20;
	t_cnt("arr.arpe", pg_arrw, 44);
	t_cnt("arr.arpe-off", pg_arpeoff, 16);
	c.ctlr1 = 0; c.arr = 100;
	id("arr.race");
	for (j = 4; j < 17; j++) { load(); j_start(); pg_arrw(); j_n(30); j_r(&T->CNT); j_r(&T->INTFR); j_go(); H(r[0]); C('/'); H(r[1] & 1); C(' '); }
	E();
	id("arr.below");
	c.cnt = 60; load(); T->CTLR1 = TIM_CEN; T->ATRLR = 40; Delay_Us(20); H(T->INTFR & 1); C(T->CNT > 800 ? '+' : '-'); Delay_Ms(2); H(T->INTFR & 1); C(T->CNT <= 40 ? '+' : '-'); E();
	/* ARPE set before the first ATRLR and no UG: the shadow register still holds the value after reset */
	id("arr.arpe-no-ug");
	timers_reset(); T->CTLR1 = TIM_ARPE; T->ATRLR = 100; T->CTLR1 = TIM_ARPE | TIM_CEN; wait(); H(T->CNT != 0); C(' '); H(T->INTFR); E();
	/* ATRLR = 0 */
	static const uint16_t zc[] = { 0, TIM_DIR, TIM_CMS_0, TIM_CMS_1 | TIM_CMS_0, TIM_ARPE };
	id("arr0");
	for (int i = 0; i < 5; i++) for (int n = 0; n < 6; n += 5) { defaults(); c.ctlr1 = zc[i]; c.arr = 0; c.cnt = n; load(); T->CTLR1 = c.ctlr1 | TIM_CEN; wait(); show(); }
	E();
	id("arr0.then100");
	defaults(); c.arr = 0; load(); T->CTLR1 = TIM_CEN; wait(); T->ATRLR = 100; wait(); H(T->CNT != 0); H(T->INTFR & 1); E();
	defaults(); c.arr = 0;
	t_fl("arr0.flags", pg_cen, 6);

	/* directions; CC1…CC4 = 3, 0, 5, 6 with ATRLR = 5 */
	static const struct { const char *s; uint16_t ctl; uint8_t n; } dirs[] = {
		{ "up", 0, 16 }, { "down", TIM_DIR, 16 }, { "center1", TIM_CMS_0, 26 }, { "center2", TIM_CMS_1, 26 }, { "center3", TIM_CMS_0 | TIM_CMS_1, 26 },
	};
	for (int i = 0; i < 5; i++) {
		defaults(); c.arr = 5; c.c1 = 3; c.c2 = 0; c.c3 = 5; c.c4 = 6; c.ctlr1 = dirs[i].ctl;
		t_cnt(dirs[i].s, pg_cen, dirs[i].n);
		if (i > 1) t_dir("  dir", pg_cen, dirs[i].n);
		t_fl("  flags", pg_cen, i > 1 ? 14 : 10);
		j = i > 1 ? 13 : 8; t_fl("  flags-later", pg_clear, i > 1 ? 14 : 8);
	}
	defaults(); c.arr = 5;
	c.ctlr1 = TIM_DIR; c.cnt = 3; t_cnt("down.from3", pg_cen, 6);
	c.cnt = 8; t_cnt("down.from8", pg_cen, 12);
	c.ctlr1 = 0; c.cnt = 5; t_cnt("up.from5", pg_cen, 4);
	c.ctlr1 = TIM_CMS_0;
	c.cnt = 5; t_cnt("center.from5", pg_cen, 9);
	c.cnt = 8; t_cnt("center.from8", pg_cen, 9); t_fl("center.from8-flags", pg_cen, 9);
	c.ctlr1 = TIM_CMS_0 | TIM_DIR;
	c.cnt = 3; t_cnt("center.dir-set", pg_cen, 9); t_dir("center.dir-set-dir", pg_cen, 9);
	/* CTLR1 written while the counter runs: c.smc is the new value (SMCFGR is not used here; `load` writes it, so it is kept 0) */
	defaults(); c.arr = 9;
	static const struct { const char *s; uint16_t from, to; uint8_t j; } cw[] = {
		{ "dir-write", 0, TIM_DIR, 4 }, { "dir-clear", TIM_DIR, 0, 4 }, { "to-center", 0, TIM_CMS_0, 4 },
		{ "center-up-to-edge", TIM_CMS_0, 0, 4 }, { "center-down-to-edge", TIM_CMS_0, 0, 13 }, { "center-down-dir0", TIM_CMS_0, TIM_CMS_0, 13 },
	};
	for (int i = 0; i < 6; i++) {
		static uint16_t to;
		c.ctlr1 = cw[i].from; to = cw[i].to | TIM_CEN; j = cw[i].j;
		for (int w = 0; w < 2; w++) {
			id(cw[i].s); if (w) S("dir ");
			for (int k = 0; k < 8; k++) {
				load(); j_start(); pg_cen(); j_n(j); j_w(&T->CTLR1, to); j_n(k); j_r(w ? &T->CTLR1 : &T->CNT); j_go();
				H(w ? (r[0] >> 4) & 1 : r[0] & 0xffff);
			}
			E();
		}
	}
	/* CMS changed while the counter runs: what is read, and which mode comes after a stop and a new start */
	id("cms-write");
	for (int i = 0; i < 2; i++) {
		defaults(); c.arr = 999; c.ctlr1 = i ? TIM_CMS_0 : 0; load();
		uint16_t to = TIM_CEN | (i ? 0 : TIM_CMS_0);
		T->CTLR1 |= TIM_CEN; T->CTLR1 = to; H(T->CTLR1); C(' ');
		for (int k = 0; k < 2; k++) {
			if (k) { T->CTLR1 = to & ~TIM_CEN; T->CTLR1 = to; }
			T->CNT = 990; Delay_Us(1); Delay_Us(1); H(T->CNT < 500 ? 0 : 1); C('/'); H(T->CTLR1); C(' '); /* edge aligned: a small value; centre aligned: on the way down */
		}
	}
	E();

	/* UG: URS, UDIS, direction; stopped (CNT = 50, a new prescaler waits) and running */
	static const uint16_t ugc[] = { 0, TIM_URS, TIM_UDIS, TIM_DIR, TIM_DIR | TIM_UDIS, TIM_CMS_0, TIM_OPM, TIM_OPM | TIM_URS };
	id("ug.stopped");
	for (int i = 0; i < 8; i++) { defaults(); c.ctlr1 = ugc[i]; c.cnt = 50; load(); ev(TIM_UG); show(); }
	E();
	id("ug.running");
	for (int i = 0; i < 8; i++) { defaults(); c.ctlr1 = ugc[i]; c.cnt = 50; c.arr = 0xff00; load(); j = 5; j_start(); pg_ug(); j_n(4); j_r(&T->CNT); j_r(&T->INTFR); j_r(&T->CTLR1); j_go(); for (int k = 0; k < 3; k++) { H(r[k]); C(k == 2 ? ' ' : '/'); } }
	E();
	defaults(); c.cnt = 50;
	j = 3;
	t_cnt("ug.running-cnt", pg_ug, 5); t_fl("ug.running-flags", pg_ug, 5);
	t_cnt("ug.stopped-cnt", pg_ugonly, 5); t_fl("ug.stopped-flags", pg_ugonly, 5);
	t_cnt("ug.stopped-then-run", pg_ug_cen, 5);
	c.arr = 0x7000; c.c1 = 0; t_fl("ug.running-match", pg_ug, 5);
	c.ctlr1 = TIM_CMS_0; c.arr = 5; c.cnt = 0; c.c1 = 0xffff; j = 8; /* on the way down */
	t_cnt("ug.center-down", pg_ug, 8); t_dir("ug.center-down-dir", pg_ug, 8);
	/* UDIS at an overflow: flags, shadow registers */
	defaults(); c.arr = 5; c.ctlr1 = TIM_UDIS;
	t_cnt("udis", pg_cen, 9); t_fl("udis-flags", pg_cen, 9);
	j = 1; t_cnt("udis.psc-write", pg_pscw, 10);

	/* one pulse */
	static const uint16_t opc[] = { TIM_OPM, TIM_OPM | TIM_DIR, TIM_OPM | TIM_CMS_0, TIM_OPM | TIM_UDIS, TIM_OPM | TIM_URS };
	for (int i = 0; i < 5; i++) {
		defaults(); c.arr = 5; c.ctlr1 = opc[i];
		t_cnt(nm("opm", i), pg_cen, 14); t_cen("  cen", pg_cen, 14); t_fl("  flags", pg_cen, 14);
	}

	/* repetition counter (TIM1) */
	if (T == TIM1) {
		defaults(); c.arr = 3; c.rpt = 2;
		t_fl("rpt2", pg_cen, 20); j = 14; t_fl("rpt2-later", pg_clear, 18);
		c.rpt = 0; setup_ = load_rpt_noug; t_fl("rpt2-no-ug", pg_cen, 10); j = 6; t_fl("rpt2-no-ug-later", pg_clear, 18); setup_ = load;
		c.rpt = 3; j = 2; t_fl("rpt3.write1", pg_rptw, 18);
		c.rpt = 0; c.ctlr1 = TIM_CMS_0; t_fl("rpt0.center", pg_cen, 10);
		c.rpt = 1; t_fl("rpt1.center", pg_cen, 16); j = 10; t_fl("rpt1.center-later", pg_clear, 16);
		c.rpt = 2; t_fl("rpt2.center", pg_cen, 16); j = 14; t_fl("rpt2.center-later", pg_clear, 16);
		c.rpt = 1; c.ctlr1 = TIM_OPM; t_cen("rpt1.opm", pg_cen, 14);
		c.rpt = 2; c.ctlr1 = 0; j = 6; t_fl("rpt2.ug", pg_ug, 4);
	}

	/* registers: reset values, what can be written, widths */
	volatile uint32_t *w = (volatile uint32_t *)T;
	timers_reset();
	id("regs.reset"); for (int i = 0; i < 20; i++) { H(w[i]); C(' '); } E();
	id("regs.ones");
	for (int i = 0; i < 20; i++) { timers_reset(); w[i] = 0xffffffff; wait(); H(w[i]); C(' '); }
	E();
	id("regs.byte");
	static const uint8_t br[] = { 0x2c, 0x34, 0x24, 0x18 };
	for (int i = 0; i < 4; i++) {
		volatile uint8_t *b = (volatile uint8_t *)T + br[i];
		timers_reset();
		*(volatile uint16_t *)b = 0x3456;
		b[0] = 0x78; H(*(volatile uint16_t *)b); C('/');
		b[1] = 0x12; H(*(volatile uint16_t *)b); C('/');
		b[2] = 0x55; H(*(volatile uint32_t *)b); C('/');
		H(b[0]); C('/'); H(b[1]); C('/');
		*(volatile uint16_t *)(b + 2) = 0x2143; H(*(volatile uint32_t *)b); C(' ');
	}
	E();
	/* without the clock: values, a write, a running counter */
	volatile uint32_t *en = T == TIM1 ? &RCC->APB2PCENR : &RCC->APB1PCENR;
	uint32_t bit = T == TIM1 ? RCC_APB2Periph_TIM1 : RCC_APB1Periph_TIM2;
	timers_reset();
	T->PSC = 0x77; T->ATRLR = 0x1234; T->CNT = 0x55; (void)T->PSC;
	*en &= ~bit;
	id("clock-off"); H(T->ATRLR); C(' '); T->ATRLR = 0x4321; H(T->ATRLR); C(' ');
	*en |= bit;
	H(T->ATRLR); C(' '); H(T->CNT); C(' ');
	T->ATRLR = 0xffff; T->PSC = 47; T->SWEVGR = TIM_UG; T->CTLR1 = TIM_CEN;
	Delay_Us(10);
	*en &= ~bit;
	Delay_Us(500);
	*en |= bit;
	H(T->CNT < 100); H(T->CNT >= 5); E();
}

// ------------------------------------------------------------------------------------------------ B: flags and interrupts
static volatile uint16_t n_irq[5], lat;
static void irq(int k) { if (++n_irq[k] >= 3) { TIM1->DMAINTENR = 0; TIM2->DMAINTENR = 0; } }
void __attribute__((interrupt)) tim2_c(void) { irq(4); }
void __attribute__((interrupt)) tim1_up_c(void) { irq(0); }
void TIM1_BRK_IRQHandler(void) __attribute__((interrupt));
void TIM1_BRK_IRQHandler(void) { irq(1); }
void TIM1_TRG_COM_IRQHandler(void) __attribute__((interrupt));
void TIM1_TRG_COM_IRQHandler(void) { irq(2); }
void TIM1_CC_IRQHandler(void) __attribute__((interrupt));
void TIM1_CC_IRQHandler(void) { irq(3); }
/* the first thing these two do is to read the counter */
#define LAT_HANDLER(fn, base, next) \
	void fn(void) __attribute__((naked)); \
	void fn(void) { asm volatile("addi sp, sp, -8\n sw a4, 0(sp)\n sw a5, 4(sp)\n lui a5, %0\n lw a4, 0x24(a5)\n lui a5, %%hi(%1)\n sh a4, %%lo(%1)(a5)\n" \
		" lw a4, 0(sp)\n lw a5, 4(sp)\n addi sp, sp, 8\n j %2" : : "i"(base), "i"(&lat), "i"(next)); }
LAT_HANDLER(TIM2_IRQHandler, TIM2_BASE >> 12, tim2_c)
void TIM1_UP_IRQHandler(void) __attribute__((naked));
void TIM1_UP_IRQHandler(void) {
	asm volatile("addi sp, sp, -8\n sw a4, 0(sp)\n sw a5, 4(sp)\n lui a5, 0x40013\n lw a4, 0x24-0x400(a5)\n lui a5, %%hi(%0)\n sh a4, %%lo(%0)(a5)\n"
		" lw a4, 0(sp)\n lw a5, 4(sp)\n addi sp, sp, 8\n j %1" : : "i"(&lat), "i"(tim1_up_c));
}
static void irq_show(void) { wait(); for (int i = 0; i < 5; i++) { H(n_irq[i]); n_irq[i] = 0; } C(' '); T->DMAINTENR = 0; }

static void pg_match_run(void) { pg_cen(); j_n(j); j_w(&T->INTFR, 0); }

static void group_b(void) {
	/* reading the compare register of an output channel */
	id("ccr-read");
	for (int i = 0; i < 4; i++) {
		defaults(); c.arr = 20; c.c1 = 5; c.c2 = 6; c.ctlr1 = TIM_OPM; load(); T->CTLR1 |= TIM_CEN; wait();
		H(T->INTFR); C('>');
		if (i == 0) (void)T->CH1CVR;
		if (i == 1) (void)*(volatile uint16_t *)&T->CH1CVR;
		if (i == 2) (void)*(volatile uint8_t *)&T->CH1CVR;
		if (i == 3) (void)*((volatile uint8_t *)&T->CH1CVR + 1);
		H(T->INTFR); C(' ');
	}
	E();
	/* the same for an input channel (CC1G captures) */
	id("ccr-read.capture");
	for (int i = 0; i < 4; i++) {
		defaults(); c.cnt = 0x234; c.m1 = TIM_CC1S_0; c.ccer = TIM_CC1E; load(); ev(TIM_CC1G); ev(TIM_CC1G);
		H(T->INTFR); C('>');
		if (i == 0) (void)T->CH1CVR;
		if (i == 1) (void)*(volatile uint16_t *)&T->CH1CVR;
		if (i == 2) (void)*(volatile uint8_t *)&T->CH1CVR;
		if (i == 3) (void)*((volatile uint8_t *)&T->CH1CVR + 1);
		H(T->INTFR); C(' ');
	}
	E();
	/* writes to the flags */
	id("intfr-write");
	defaults(); c.arr = 20; c.c1 = 5; c.c2 = 6; c.ctlr1 = TIM_OPM; load();
	T->INTFR = 0xffff; H(T->INTFR); C(' ');
	T->CTLR1 |= TIM_CEN; wait(); ev(TIM_TG); H(T->INTFR); C(' ');
	T->INTFR = 0xffff; H(T->INTFR); C(' ');
	T->INTFR = (uint16_t)~TIM_CC1IF; H(T->INTFR); C(' ');
	*(volatile uint8_t *)&T->INTFR = (uint8_t)~TIM_UIF; H(T->INTFR); C(' ');
	T->INTFR = 0; H(T->INTFR); E();
	/* the flag cleared in the cycle it is set: what is left, by the distance of the write from CEN */
	defaults(); c.arr = 12; c.c1 = 12;
	id("clear-race");
	for (j = 6; j < 18; j++) { load(); j_start(); pg_match_run(); j_n(4); j_r(&T->INTFR); j_go(); H(r[0]); }
	E();

	/* interrupts: the vector of every source (UP BRK TRG_COM CC TIM2), repeated while the flag stands (three entries are allowed) */
	for (int i = 0; i < 4; i++) NVIC_EnableIRQ((IRQn_Type)(TIM1_BRK_IRQn + i));
	NVIC_EnableIRQ(TIM2_IRQn);
	static const struct { uint16_t en, ev; } ic[] = { { TIM_UIE, TIM_UG }, { TIM_TIE, TIM_TG }, { TIM_BIE, TIM_BG }, { TIM_COMIE, TIM_COMG }, { TIM_CC1IE, TIM_CC1G }, { TIM_CC2IE, TIM_CC2G } };
	id("irq.enable-first");
	for (int i = 0; i < 6; i++) { defaults(); c.m1 = TIM_CC1S_0 | TIM_CC2S_0; load(); T->DMAINTENR = ic[i].en; T->SWEVGR = ic[i].ev; irq_show(); }
	E();
	id("irq.flag-first");
	for (int i = 0; i < 6; i++) { defaults(); c.m1 = TIM_CC1S_0 | TIM_CC2S_0; load(); T->SWEVGR = ic[i].ev; wait(); T->DMAINTENR = ic[i].en; irq_show(); }
	E();
	/* the flag, or its enable, withdrawn while interrupts are off */
	id("irq.withdrawn");
	for (int i = 0; i < 3; i++) {
		defaults(); load();
		__disable_irq(); wait();
		T->DMAINTENR = TIM_UIE; T->SWEVGR = TIM_UG; wait();
		if (i == 0) T->INTFR = 0;
		if (i == 1) T->DMAINTENR = 0;
		wait();
		__enable_irq(); irq_show();
	}
	E();
	/* from the overflow to the handler: CNT read by its fifth instruction */
	id("irq.latency");
	for (int a = 20; a < 28; a++) {
		defaults(); c.arr = a; load(); T->DMAINTENR = TIM_UIE;
		j_start(); pg_cen(); j_n(50); j_go();
		wait(); D(lat); C(' '); T->DMAINTENR = 0; n_irq[0] = n_irq[4] = 0;
	}
	E();
	T->DMAINTENR = 0;
	for (int i = 0; i < 4; i++) NVIC_DisableIRQ((IRQn_Type)(TIM1_BRK_IRQn + i));
	NVIC_DisableIRQ(TIM2_IRQn);
}

// ------------------------------------------------------------------------------------------------ C: compare outputs
static int cp; /* the pin of channel 1 of T */
static void t_pin(const char *s, fn_t pg, int n) { trace(s, pg, &port_(cp)->INDR, cp & 15, 1, n); }
static void pg_pinup(void) { j_w(&port_(cp)->BSHR, 1u << (cp & 15)); }
static void pg_pindown(void) { j_w(&port_(cp)->BSHR, 0x10000u << (cp & 15)); }
static void low(void) { load(); set(cp, 0); wait(); }
static void high(void) { load(); set(cp, 1); wait(); }
static int cw;
static void pg_ccrw(void) { pg_cen(); j_n(j); j_w(&T->CH1CVR, cw); }
static void pg_mode(void) { j_w(&T->CHCTLR1, 0x50); }
static void pg_ccer(void) { j_w(&T->CCER, TIM_CC1E | TIM_CC1P); }
static void pg_pwm_ccrw(void) { j_w(&T->CH1CVR, 0x2000); }
static void pg_etrp(void) { pg_cen(); j_n(3); j_w(&GPIOD->BSHR, 1u << 4); j_n(3); j_w(&GPIOD->BSHR, 0x10000u << 4); }
static void pg_pwm_cntw(void) { j_w(&T->CNT, 3); }
/* pin and CC1IF after a step of a static case */
static void pf(void) { wait(); H(get(cp)); C(T->INTFR & TIM_CC1IF ? '*' : ' '); T->INTFR = 0; }
/* one pass of the counter through the compare value, the counter then stands at 0 */
static void pass(void) { T->CTLR1 = TIM_OPM | TIM_CEN; pf(); }

static void levels(void) { for (unsigned i = 0; i < sizeof(free_pins); i++) C(level(free_pins[i])); C(' '); }

static void group_c(void) {
	cp = T == TIM1 ? PD_(2) : PD_(4);
	uint16_t moe = T == TIM1 ? TIM_MOE : 0;
	/* the delay of the input path: a write of the GPIO output until INDR shows it */
	pin(cp, OUT_);
	defaults();
	setup_ = low; t_pin("pin.up", pg_pinup, 6); setup_ = high; t_pin("pin.down", pg_pindown, 6); setup_ = load;
	pin(cp, AF_);
	/* the pin against the counter and the flag */
	defaults(); c.bdtr = moe; c.m1 = 0x60; c.ccer = TIM_CC1E; c.arr = 5; c.c1 = 3;
	t_cnt("pwm.cnt", pg_cen, 14); t_pin("pwm.pin", pg_cen, 14); t_fl("pwm.flags", pg_cen, 9);
	c.psc = 1; t_cnt("pwm.psc1-cnt", pg_cen, 18); t_pin("pwm.psc1-pin", pg_cen, 18); t_fl("pwm.psc1-flags", pg_cen, 14);
	c.psc = 0;
	/* PWM 1 at the borders in every direction */
	static const struct { const char *s; uint16_t ctl; } dirs[] = { { "pwm.up", 0 }, { "pwm.down", TIM_DIR }, { "pwm.center1", TIM_CMS_0 }, { "pwm.center2", TIM_CMS_1 } };
	static const uint8_t cv[] = { 0, 1, 4, 5, 6 };
	for (int i = 0; i < (T == TIM1 ? 1 : 4); i++) for (int k = 0; k < 5; k++) { c.ctlr1 = dirs[i].ctl; c.c1 = cv[k]; t_pin(nm(dirs[i].s, 10 + cv[k]), pg_cen, i > 1 ? 24 : 15); }
	c.ctlr1 = 0; c.m1 = 0x70; c.c1 = 3; t_pin("pwm2.up", pg_cen, 15); c.ctlr1 = TIM_DIR; t_pin("pwm2.down", pg_cen, 15);
	c.ctlr1 = 0;

	/* delays of the pin behind a write (mode, polarity, compare value, counter): the counter stands (0), counts once in 65536 cycles (1), in every
	 * cycle (2) */
	for (int i = 0; i < 3; i++) {
		defaults(); c.arr = 0xffff; c.bdtr = moe; c.ccer = TIM_CC1E; if (i) { c.ctlr1 = TIM_CEN; c.psc = i == 1 ? 0xffff : 0; }
		c.m1 = 0x40; t_pin(nm("write.mode", i), pg_mode, 8);
		t_pin(nm("write.polarity", i), pg_ccer, 6);
		c.m1 = 0x60; c.cnt = 0x1000; c.c1 = 5; t_pin(nm("write.ccr", i), pg_pwm_ccrw, 8); t_pin(nm("write.cnt", i), pg_pwm_cntw, 8);
	}
	c.ctlr1 = 0; c.psc = 0;
	/* a running PWM: the compare value moved behind the counter, without and with the preload */
	c.cnt = 0; c.arr = 15; c.c1 = 12; j = 5; cw = 2; t_pin("pwm.ccr-behind", pg_ccrw, 30);
	c.m1 = 0x68; t_pin("pwm.ccr-preload", pg_ccrw, 40);
	/* match flag when the compare value is written around the counter */
	defaults(); c.arr = 100;
	id("ccr-race");
	cw = 12;
	for (j = 4; j < 16; j++) { load(); j_start(); pg_ccrw(); j_n(20); j_r(&T->INTFR); j_go(); H(r[0]); }
	E();

	/* static cases: the counter stands (0), or runs so slowly that it does not move (1). The pin and the flag (*) after each step */
	for (int i = 0; i < 2; i++) {
		defaults(); c.arr = 0xffff; c.bdtr = moe; c.ccer = TIM_CC1E; c.m1 = 0x60; c.cnt = 5; if (i) { c.ctlr1 = TIM_CEN; c.psc = 0xffff; }
		id(nm("static.pwm", i)); load();
		T->CH1CVR = 10; pf(); T->CH1CVR = 3; pf(); T->CH1CVR = 5; pf(); T->CNT = 5; pf(); T->CNT = 6; pf(); T->CNT = 5; pf(); T->CNT = 4; pf(); T->CHCTLR1 = 0x70; pf(); T->CCER = TIM_CC1E | TIM_CC1P; pf(); E();
		id(nm("static.preload", i)); load();
		T->CCER = TIM_CC1E; T->CHCTLR1 = 0x68; T->CNT = 5; T->CH1CVR = 10; pf(); ev(TIM_UG); H(T->CNT); T->CNT = 5; pf(); T->CH1CVR = 3; pf(); T->CHCTLR1 = 0x60; pf(); E();
		/* the counter stands on the compare value when the mode is set; the software event CC1G */
		id(nm("static.at-match", i)); load();
		T->CH1CVR = 50; T->CHCTLR1 = 0x40; T->CNT = 50; wait(); T->INTFR = 0;
		for (int m = 1; m < 4; m++) { T->CHCTLR1 = 0x40; pf(); T->CHCTLR1 = (uint16_t)(m << 4); pf(); } E();
		id(nm("static.cc1g", i)); load();
		T->CNT = 0;
		for (int m = 1; m < 4; m++) { T->CHCTLR1 = m == 2 ? 0x50 : 0x40; ev(TIM_UG); pf(); T->CHCTLR1 = (uint16_t)(m << 4); T->SWEVGR = TIM_CC1G; pf(); T->SWEVGR = TIM_CC1G; pf(); } E();
	}
	T->CTLR1 = 0; defaults(); c.bdtr = moe; c.ccer = TIM_CC1E; load();
	/* the modes that act on the match, over several periods and over one pulse */
	defaults(); c.bdtr = moe; c.ccer = TIM_CC1E; c.arr = 7; c.c1 = 3;
	for (int m = 1; m < 4; m++) { c.m1 = (uint16_t)(m << 4); c.ctlr1 = 0; t_pin(nm("match.mode", m), pg_cen, 24); }
	c.ctlr1 = TIM_OPM; t_pin("match.opm3", pg_cen, 14); c.m1 = 0x10; t_pin("match.opm1", pg_cen, 14);
	c.ctlr1 = 0; j = 5; t_pin("match.stop1", pg_stop, 6); c.m1 = 0x30; t_pin("match.stop3", pg_stop, 6); /* stopped by software behind the match */
	c.ctlr1 = TIM_DIR; t_pin("match.down3", pg_cen, 24);
	c.ctlr1 = 0; c.c1 = 12; t_pin("match.over3", pg_cen, 24); /* a compare value above ATRLR: it sets the flag, does it act on the output? */
	c.arr = 5; c.c1 = 3; c.ctlr1 = TIM_CMS_0; t_pin("match.center1-3", pg_cen, 24); c.ctlr1 = TIM_CMS_1; t_pin("match.center2-3", pg_cen, 24); c.c1 = 5; t_pin("match.center2-3top", pg_cen, 24);
	defaults(); c.bdtr = moe; c.ccer = TIM_CC1E; load();
	/* modes: after the mode is set, after one pass of the counter, after another */
	id("modes");
	static const uint8_t ms[] = { 4, 0, 1, 2, 3, 5, 0, 3, 2, 1, 4, 6, 0, 7, 0 };
	T->CH1CVR = 50; T->ATRLR = 100; T->CNT = 0;
	for (unsigned i = 0; i < sizeof(ms); i++) { D(ms[i]); C(':'); T->CHCTLR1 = (uint16_t)(ms[i] << 4); pf(); pass(); pass(); }
	E();
	/* a toggle while the output is off: is the reference kept? */
	id("modes.off-toggle");
	T->CHCTLR1 = 0x40; pass(); T->CHCTLR1 = 0x30; T->CCER = 0; pass(); T->CCER = TIM_CC1E; pf(); E();

	/* the reference cleared by ETR (OCxCE): channel 2 of TIM2 on PD3, channel 1 of TIM1 on PD2, ETR on PD4 driven as GPIO */
	int p = T == TIM1 ? PD_(2) : PD_(3);
	int ch = T == TIM1 ? 0 : 8;
	remap(T == TIM1 ? 2 : 0, 0);
	pin(PD_(4), OUT_); set(PD_(4), 0); pin(p, AF_);
	for (int i = 0; i < 4; i++) {
		static const struct { const char *s; uint8_t m; uint16_t smc; } oc[] = { { "etr-clear.pwm", 0xe0, 0 }, { "etr-clear.off", 0x60, 0 }, { "etr-clear.forced", 0xd0, 0 }, { "etr-clear.etp", 0xe0, TIM_ETP } };
		set(PD_(4), 0);
		defaults(); c.bdtr = moe; c.ccer = T == TIM1 ? TIM_CC1E : TIM_CC2E; c.c1 = c.c2 = 50; c.cnt = 5; c.m1 = (uint16_t)(oc[i].m << ch); c.smc = oc[i].smc; c.arr = c.psc = 0xffff; c.ctlr1 = TIM_CEN; load();
		id(oc[i].s);
		wait(); H(get(p)); set(PD_(4), 1); wait(); H(get(p)); set(PD_(4), 0); wait(); H(get(p)); ev(TIM_UG); H(get(p));
		T->CNT = 60; wait(); H(get(p)); T->CNT = 5; wait(); H(get(p)); C(' '); H(T->INTFR); E();
	}
	/* the reference cleared by a pulse of ETR while the counter runs (ATRLR = 30, compare value 20) */
	cp = p;
	defaults(); c.arr = 30; c.c1 = c.c2 = 20; c.bdtr = moe; c.ccer = T == TIM1 ? TIM_CC1E : TIM_CC2E; c.m1 = (uint16_t)(0xe0 << ch);
	t_pin("etr-clear.run", pg_etrp, 36);
	c.psc = 3; t_pin("etr-clear.run-psc3", pg_etrp, 24);
	/* the fast enable (OCxFE): trigger mode from ETR, PWM 2 with the pulse at CCR … ATRLR */
	cp = p;
	for (int i = 0; i < 2; i++) {
		defaults(); c.arr = 6; c.c1 = c.c2 = 3; c.ctlr1 = TIM_OPM; c.bdtr = moe; c.ccer = T == TIM1 ? TIM_CC1E : TIM_CC2E; c.m1 = (uint16_t)((0x70 | (i ? 4 : 0)) << ch); c.smc = 0x76;
		id(i ? "fast-enable.on" : "fast-enable.off");
		for (int k = 0; k < 18; k++) { set(PD_(4), 0); load(); wait(); j_start(); j_w(&GPIOD->BSHR, 1 << 4); j_n(k); j_r(&GPIOD->INDR); j_go(); H((r[0] >> (p & 15)) & 1); }
		E();
	}
	remap(0, 0);
	pins_off();
}

/* C5: pins of the channels as alternate function while the output is off. Order: PD2 PA1 PC3 PC4 PD0 PA2 PD4 PD3 PC0 (TIM1 CH1…CH4, CH1N, CH2N, TIM2 CH1…CH3) */
static void group_c5(void) {
	T = 0;
	id("off-pins.gpio"); for (unsigned i = 0; i < sizeof(free_pins); i++) C(level_(free_pins[i], FLOAT_)); E(); /* how long the pins hold the charge */
	id("off-pins");
	RCC->APB1PCENR &= ~RCC_APB1Periph_TIM2; RCC->APB2PCENR &= ~RCC_APB2Periph_TIM1; levels();
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2; RCC->APB2PCENR |= RCC_APB2Periph_TIM1; timers_reset(); levels();
	TIM1->BDTR = TIM_MOE; levels();
	TIM1->CCER = 0x1555; TIM1->BDTR = 0; levels();
	TIM1->BDTR = TIM_OSSI; levels();
	TIM1->BDTR = TIM_MOE | TIM_OSSR; TIM1->CCER = 0x0111; levels();
	TIM1->CHCTLR1 = 0x0101; TIM1->CHCTLR2 = 0x0101; TIM1->CCER = 0x1111; TIM2->CHCTLR1 = 0x0101; TIM2->CHCTLR2 = 0x0101; TIM2->CCER = 0x1111; levels();
	timers_reset(); TIM1->BDTR = TIM_MOE; TIM1->CHCTLR1 = 0x5050; TIM1->CHCTLR2 = 0x5050; TIM1->CCER = 0x1111; TIM2->CHCTLR1 = 0x5050; TIM2->CHCTLR2 = 0x5050; TIM2->CCER = 0x0111;
	TIM1->CTLR1 = TIM2->CTLR1 = TIM_CEN; levels();
	/* the outputs on and the timers mapped elsewhere (TIM1 mapping 1: CH1 PC6, CH2 PC7, CH3 PC0, CH4 PD3, CH1N PC3, CH2N PC4; those pins stay inputs) */
	remap(1, 0); TIM2->CCER = 0; levels(); TIM1->CHCTLR1 = 0x4040; TIM1->CHCTLR2 = 0x4040; levels(); RCC->APB1PCENR &= ~RCC_APB1Periph_TIM2; levels(); RCC->APB1PCENR |= RCC_APB1Periph_TIM2; remap(0, 0);
	timers_reset();
	E();
	pins_off();
}

// ------------------------------------------------------------------------------------------------ H: DMA
static volatile uint16_t buf[8];
#define P2M (DMA_CFGR1_MINC | DMA_CFGR1_PSIZE_0 | DMA_CFGR1_MSIZE_0)
static void dma(DMA_Channel_TypeDef *d, volatile void *p, int n, uint32_t cfg) {
	d->CFGR = 0;
	d->PADDR = (uint32_t)p;
	d->MADDR = (uint32_t)buf;
	d->CNTR = n;
	d->CFGR = cfg | DMA_CFGR1_EN;
}
static void buf_fill(int from) { for (int i = 0; i < 8; i++) buf[i] = from ? from + i : 0; }

static void group_h(void) {
	DMA_Channel_TypeDef *up = T == TIM1 ? DMA1_Channel5 : DMA1_Channel2, *cc1 = T == TIM1 ? DMA1_Channel2 : DMA1_Channel5;
	/* CCDS: requests of channel 1 for a match before the end of the period, a match that never comes, a match without the update, UG */
	for (int ds = 0; ds < 2; ds++) {
		id(ds ? "ccds1" : "ccds0");
		for (int i = 0; i < 5; i++) {
			defaults(); c.ctlr2 = ds ? TIM_CCDS : 0; c.c1 = i == 1 ? 200 : 10; c.ctlr1 = TIM_OPM | (i == 4 ? TIM_UDIS : 0); load();
			T->DMAINTENR = TIM_CC1DE;
			dma(cc1, &T->CNT, 8, P2M);
			if (i == 3) ev(TIM_UG);
			else { T->CTLR1 |= TIM_CEN; if (i == 2) { T->ATRLR = 0xffff; Delay_Us(5); } else wait(); T->CTLR1 = 0; }
			D(8 - cc1->CNTR); C(' ');
		}
		E();
	}
	/* bursts: CPU access to DMAADR, then the update requests a burst into or from CH1CVR … */
	id("burst.cpu");
	defaults(); load(); T->DMACFGR = 2 << 8 | 13;
	T->DMAADR = 0x111; T->DMAADR = 0x222; H(T->CH1CVR); C(' '); H(T->CH2CVR); C(' '); H(T->DMAADR); C(' '); H(T->DMAADR); C(' '); H(T->DMACFGR); E();
	for (int i = 0; i < 4; i++) {
		static const struct { const char *s; uint8_t dbl, dba, n, ugs; } bc[] = { { "burst.write3", 2, 13, 8, 1 }, { "burst.write3x2", 2, 13, 8, 2 }, { "burst.write-short", 2, 13, 2, 1 }, { "burst.write1", 0, 14, 8, 1 } };
		id(bc[i].s);
		defaults(); load(); buf_fill(0x101);
		T->DMACFGR = (uint16_t)(bc[i].dbl << 8 | bc[i].dba); T->DMAINTENR = TIM_UDE;
		dma(up, &T->DMAADR, bc[i].n, P2M | DMA_CFGR1_DIR);
		for (int k = 0; k < bc[i].ugs; k++) { ev(TIM_UG); wait(); }
		H(T->CH1CVR); C(' '); H(T->CH2CVR); C(' '); H(T->CH3CVR); C(' '); H(T->CH4CVR); C(' '); D(up->CNTR); E();
	}
	id("burst.read");
	defaults(); c.c1 = 0x11; c.c2 = 0x22; c.c3 = 0x33; load(); buf_fill(0);
	T->DMACFGR = 2 << 8 | 13; T->DMAINTENR = TIM_UDE;
	dma(up, &T->DMAADR, 8, P2M);
	ev(TIM_UG); wait(); for (int i = 0; i < 5; i++) { H(buf[i]); C(' '); } D(up->CNTR); E();
	/* from the event to the transfer: the DMA reads CNT of the timer that requests it */
	id("dma.latency");
	defaults(); c.arr = 60; c.c1 = 30; load(); buf_fill(0);
	T->DMAINTENR = TIM_UDE; dma(up, &T->CNT, 4, P2M); T->CTLR1 = TIM_CEN; wait(); T->CTLR1 = 0; for (int i = 0; i < 4; i++) { D(buf[i]); C(' '); }
	load(); buf_fill(0);
	T->DMAINTENR = TIM_CC1DE; dma(cc1, &T->CNT, 4, P2M); T->CTLR1 = TIM_CEN; wait(); T->CTLR1 = 0; for (int i = 0; i < 4; i++) { D(buf[i] - 30); C(' '); }
	E();
	up->CFGR = 0; cc1->CFGR = 0;
	timers_reset();
}

int main(void) {
	probe_start();
	for (int i = 0; i < 2; i++) { T = i ? TIM2 : TIM1; group_a(); group_b(); group_c(); group_h(); }
	group_c5();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
