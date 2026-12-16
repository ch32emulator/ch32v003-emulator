// What TIM1 and TIM2 do on the CH32V003, second part (docs/PRUZKUM-PERIFERII.md 1, groups D, E, F, G): complementary outputs, dead time,
// break, input capture and its filter, encoder, external clocks, slave modes and the connection of the two timers. Assumptions A-040, A-041.
//   TIMPROBE [t1.|t2.]<case> <values>
// The edges of the inputs come from the same pin: driven as a GPIO output, or by the output of the other timer. Pins driven: the free ones
// only (PD2, PA1, PC3, PC4, PD0, PA2, PD4, PD3, PC0). BKIN (PC2) gets nothing but the weak pull-up or pull-down.
#define PROBE_NAME "TIMPROBE"
#include "../probe_common/probe.h"

static int j;
static int ti1, ti2; /* pins of TI1 and TI2 of T */
static void sel(TIM_TypeDef *t) { T = t; ti1 = t == TIM1 ? PD_(2) : PD_(4); ti2 = t == TIM1 ? PA_(1) : PD_(3); }
static void tr(const char *s, fn_t pg, const volatile void *reg, int sh, uint32_t mask, int n) { trace(s, pg, reg, sh, mask, n); }
static uint32_t bit(int p, int v) { return v ? 1u << (p & 15) : 0x10000u << (p & 15); }

// ------------------------------------------------------------------------------------------------ D: complementary outputs
static void pg_tim1(void) { j_w(&TIM2->CTLR1, TIM_CEN); j_w(&TIM1->CTLR1, c.ctlr1 | TIM_CEN); }
/* One pulse of the reference of channel 1 or 2 (4500 cycles), its edges on PD2 captured by TIM2 (channel 3, and 4 from the same pin):
 * the width of the pulse on the pin, 0 without both edges. `n`: the complementary output, a low pulse. */
static int width(int n, int low) {
	timers_reset();
	remap(n ? 3 : 0, 1);
	TIM2->ATRLR = 0xffff;
	TIM2->CHCTLR2 = 0x0201;
	TIM2->CCER = low ? 0x1300 : 0x3100;
	load_t(TIM1);
	j_start(); pg_tim1(); j_go();
	Delay_Us(300);
	return (TIM2->INTFR & 0x18) == 0x18 ? (uint16_t)(TIM2->CH4CVR - TIM2->CH3CVR) : 0;
}

static void dead_time(void) {
	static const uint8_t dtg[] = { 0, 1, 2, 3, 63, 127, 128, 129, 191, 192, 193, 223, 224, 225, 255 };
	T = TIM1;
	pin(PD_(2), AF_);
	for (int k = 0; k < 4; k++) {
		id("deadtime.ckd"); D(k); C(' ');
		for (unsigned i = 0; i < sizeof(dtg); i++) {
			defaults(); c.ctlr1 = (uint16_t)(k << 8 | TIM_OPM); c.arr = 8999; c.c1 = c.c2 = 4500; c.m1 = 0x7070; c.ccer = 0x55; c.bdtr = TIM_MOE | dtg[i];
			D(4500 - width(0, 0)); C('/'); D(width(1, 1) - 4500); C(' ');
		}
		E();
	}
	/* only one of the two outputs on; a pulse shorter than the dead time */
	id("deadtime.single");
	defaults(); c.ctlr1 = TIM_OPM; c.arr = 8999; c.c1 = c.c2 = 4500; c.m1 = 0x7070; c.bdtr = TIM_MOE | 50;
	c.ccer = 0x11; D(width(0, 0)); C(' ');
	c.ccer = 0x44; D(width(1, 0)); C(' '); D(width(1, 1)); C(' ');
	c.ccer = 0x55; c.c1 = c.c2 = 8960; D(width(0, 0)); C(' '); D(width(1, 1)); C(' ');
	c.c1 = c.c2 = 8940; D(width(0, 0)); C(' '); D(width(1, 1)); E();
	/* both pins cycle by cycle: 4 = OC1 (PD2), 1 = OC1N (PD0) */
	remap(0, 0);
	pin(PD_(0), AF_);
	for (int k = 0; k < 6; k++) {
		static const uint8_t dt[] = { 0, 1, 2, 4, 0, 0 };
		static const uint8_t en[] = { 5, 5, 5, 5, 1, 4 };
		defaults(); c.arr = 11; c.c1 = 5; c.m1 = 0x60; c.ccer = en[k]; c.bdtr = TIM_MOE | dt[k];
		id("pins.dt"); D(dt[k]); C(' '); D(en[k]); C(' ');
		for (int n = 0; n < 24; n++) { load(); j_start(); pg_cen(); j_n(n); j_r(&GPIOD->INDR); j_go(); H(r[0] & 5); }
		E();
	}
	pins_off();
}

/* Both outputs of channel 1 for every combination of the enables, the idle levels and the reference; 0 / 1 driven, z not driven.
 * In a line: CC1E CC1NE = 00 10 01 11, within it OIS1 OIS1N = 00 10 01 11, within it the reference 0 and 1; two characters each. */
static void output_table(void) {
	T = TIM1;
	for (int pol = 0; pol < 4; pol++) {
		for (int b = 0; b < 8; b++) {
			id("out"); S("moe"); H(b >> 2); S(" ossi"); H((b >> 1) & 1); S(" ossr"); H(b & 1); S(" pol"); H(pol); C(' ');
			for (int e = 0; e < 4; e++) {
				for (int o = 0; o < (pol ? 1 : 4); o++) for (int ref = 0; ref < 2; ref++) {
					timers_reset();
					TIM1->CHCTLR1 = ref ? 0x50 : 0x40;
					TIM1->CTLR2 = (uint16_t)((o & 1) << 8 | (o >> 1) << 9);
					TIM1->CCER = (uint16_t)((e & 1) | (e >> 1) << 2 | (pol & 1) << 1 | (pol >> 1) << 3);
					TIM1->CTLR1 = TIM_CEN; /* the reference follows the mode only while the counter runs */
					TIM1->BDTR = (uint16_t)((b >> 2) << 15 | ((b >> 1) & 1) << 10 | (b & 1) << 11);
					C(level(PD_(2))); C(level(PD_(0)));
				}
				C(' ');
			}
			E();
		}
	}
}

static void pull(int v) { set(PC_(2), v); pin(PC_(2), PULL_); Delay_Us(20); }
/* MOE, BIF, the pin of channel 1 (the reference is high, the idle level low) */
static void bk(void) { Delay_Us(5); H(TIM1->BDTR >> 15); H((TIM1->INTFR >> 7) & 1); H(get(PD_(2))); C(' '); }
/* the reference gets its level in the few cycles the counter runs */
static void bk_setup(void) { load(); TIM1->CTLR1 = TIM_CEN; TIM1->CTLR1 = 0; TIM1->CNT = 0; }
static void bk_load(uint16_t bdtr) { defaults(); c.arr = 50; c.m1 = 0x50; c.ccer = 1; c.bdtr = bdtr; bk_setup(); }
static void load_aoe(void) { c.bdtr = 0; c.arr = 5; load(); TIM1->BDTR = TIM_AOE; }
static void pg_bg(void) { j_w(&TIM1->SWEVGR, TIM_BG); }
static void pg_bkp(void) { j_w(&TIM1->BDTR, TIM_MOE | TIM_BKE | TIM_OSSI); }
static void pg_moe(void) { j_w(&TIM1->BDTR, TIM_MOE); }
static void pg_cen1(void) { j_w(&TIM1->CTLR1, TIM_CEN); }

static void brk(void) {
	T = TIM1;
	pin(PD_(2), AF_);
	/* automatic output enable: UG, an overflow, after MOE was cleared by software */
	id("aoe");
	pull(0);
	bk_load(0); bk(); TIM1->BDTR = TIM_AOE; bk(); ev(TIM_UG); bk(); TIM1->BDTR = TIM_AOE; bk(); TIM1->CTLR1 = TIM_CEN | TIM_OPM; bk(); TIM1->BDTR = 0; ev(TIM_UG); bk(); E();
	/* BKP = 1: active high. Level inactive, active, MOE set again, BIF cleared, inactive, BIF cleared, MOE set */
	for (int pol = 1; pol >= 0; pol--) {
		uint16_t b = TIM_BKE | TIM_OSSI | (pol ? TIM_BKP : 0);
		id(pol ? "break.high" : "break.low");
		pull(!pol); bk_load(b); bk(); TIM1->BDTR = b | TIM_MOE; bk();
		pull(pol); bk(); TIM1->BDTR = b | TIM_MOE; bk(); TIM1->INTFR = 0; bk(); ev(TIM_UG); bk();
		pull(!pol); bk(); TIM1->INTFR = 0; bk(); TIM1->BDTR = b | TIM_MOE; bk(); E();
	}
	/* AOE: the update while the input is active and after it */
	id("break.aoe");
	uint16_t b = TIM_BKE | TIM_BKP | TIM_AOE | TIM_OSSI;
	pull(0); bk_load(b | TIM_MOE); bk(); pull(1); bk(); ev(TIM_UG); bk(); TIM1->INTFR = 0; bk(); pull(0); bk(); ev(TIM_UG); bk(); E();
	/* BKE = 0; then BKE set while the input is active; BKE cleared */
	id("break.bke");
	b = TIM_BKP | TIM_OSSI | TIM_MOE;
	pull(1); bk_load(b); bk(); TIM1->BDTR = b | TIM_BKE; bk(); TIM1->INTFR = 0; bk(); TIM1->BDTR = b; bk(); E();
	/* the software break; cycle by cycle; the input made active by the change of its polarity (PC2 low) */
	pull(0);
	bk_load(TIM_MOE | TIM_OSSI);
	id("break.bg"); bk(); ev(TIM_BG); bk(); TIM1->INTFR = 0; TIM1->BDTR = TIM_MOE | TIM_OSSI; bk(); E();
	setup_ = bk_setup;
	tr("break.bg-moe", pg_bg, &TIM1->BDTR, 15, 1, 6); tr("break.bg-bif", pg_bg, &TIM1->INTFR, 7, 1, 6); tr("break.bg-pin", pg_bg, &GPIOD->INDR, 2, 1, 6);
	c.bdtr = TIM_MOE | TIM_BKE | TIM_BKP | TIM_OSSI;
	tr("break.bkp-moe", pg_bkp, &TIM1->BDTR, 15, 1, 10); tr("break.bkp-bif", pg_bkp, &TIM1->INTFR, 7, 1, 10); tr("break.bkp-pin", pg_bkp, &GPIOD->INDR, 2, 1, 10);
	c.bdtr = 0;
	tr("moe-pin", pg_moe, &GPIOD->INDR, 2, 1, 6);
	setup_ = load_aoe;
	tr("aoe-moe", pg_cen1, &TIM1->BDTR, 15, 1, 12);
	setup_ = load;
	pin(PC_(2), FLOAT_);
	pins_off();
}

static void pp(void) { Delay_Us(5); H(get(PD_(2))); H(get(PC_(4))); H((T->INTFR >> 5) & 1); C(' '); }
/* preloaded control bits: the pins of channels 1 and 4 and COMIF; LOCK */
static void com_lock(void) {
	T = TIM1;
	pin(PD_(2), AF_); pin(PC_(4), AF_);
	for (int us = 0; us < 2; us++) {
		id(us ? "com.ccus" : "com");
		defaults(); c.m1 = 0x40; c.m2 = 0x4000; c.ccer = 0x1001; c.bdtr = TIM_MOE; c.arr = c.psc = 0xffff; c.ctlr1 = TIM_CEN; load();
		pp(); TIM1->SWEVGR = TIM_COMG; pp(); TIM1->INTFR = 0;
		TIM1->CTLR2 = us ? 5 : 1;
		TIM1->CHCTLR1 = 0x50; TIM1->CHCTLR2 = 0x5000; pp(); H(TIM1->CHCTLR1); C(' ');
		ev(TIM_UG); pp();
		TIM2->CTLR2 = TIM_MMS_1; /* TRGO of TIM2 at its update, TRGI of TIM1 from every ITR in turn */
		for (int ts = 0; ts < 4; ts++) { TIM1->SMCFGR = (uint16_t)(ts << 4); TIM2->SWEVGR = TIM_UG; pp(); }
		TIM1->SMCFGR = 0;
		ev(TIM_TG); pp();
		TIM1->SWEVGR = TIM_COMG; pp(); TIM1->INTFR = 0;
		TIM1->CCER = 0x3003; pp(); H(TIM1->CCER); C(' '); TIM1->SWEVGR = TIM_COMG; pp(); TIM1->INTFR = 0;
		TIM1->CHCTLR1 = 0x40; pp(); TIM1->CTLR2 = 0; pp(); E();
	}
	pins_off();
	pull(0); /* BKP = 1 with the pin low: no break */
	for (int l = 0; l < 4; l++) {
		id("lock"); D(l); C(' ');
		timers_reset();
		TIM1->BDTR = (uint16_t)(l << 8 | 0x05); H(TIM1->BDTR); C(' ');
		TIM1->BDTR = (uint16_t)(0xfcaa | l << 8); H(TIM1->BDTR); C(' ');
		TIM1->CTLR2 = 0x7f10; H(TIM1->CTLR2); C(' ');
		TIM1->CCER = 0x3fff; H(TIM1->CCER); C(' ');
		TIM1->CCER = 0; TIM1->CHCTLR1 = 0x6868; H(TIM1->CHCTLR1); C('/'); TIM1->CHCTLR1 = 0xffff; H(TIM1->CHCTLR1); C(' ');
		TIM1->BDTR = 0; H(TIM1->BDTR); C(' ');
		TIM1->BDTR = 0x300; H(TIM1->BDTR); E();
	}
	timers_reset();
	pin(PC_(2), FLOAT_);
}

// ------------------------------------------------------------------------------------------------ E: capture
static void pg_edge(void) { pg_cen(); j_n(j); j_w(&port_(ti1)->BSHR, bit(ti1, 1)); }
static void pg_edge_only(void) { j_w(&port_(ti1)->BSHR, bit(ti1, 1)); }
static void low(void) { set(ti1, 0); Delay_Us(1); load(); }
static void hi(int p) { set(p, 1); Delay_Us(2); }
static void lo(int p) { set(p, 0); Delay_Us(2); }

static void capture(void) {
	uint16_t moe = T == TIM1 ? TIM_MOE : 0;
	/* the output of channel 1 captured by channel 2 from the same pin: captured value minus the compare value, for the output modes active 1,
	 * toggle 3, PWM 2 (their bits are the place of the input filter of TI1); ~: 28 to 31 cycles more than without a filter */
	pin(ti1, AF_);
	id("capture.own-output");
	for (int m = 1; m < 8; m += m == 3 ? 4 : 2) {
		for (int psc = 0; psc < 4; psc += 3) {
			defaults(); c.arr = 999; c.c1 = 20; c.psc = psc; c.m1 = (uint16_t)(0x200 | m << 4); c.ccer = 0x11; c.bdtr = moe; c.ctlr1 = TIM_OPM;
			load();
			T->CTLR1 |= TIM_CEN; Delay_Us(120);
			int v = T->INTFR & TIM_CC2IF ? (int)T->CH2CVR - 20 : -1;
			D(m); C(':'); if (m == 7 && v >= (psc ? 7 : 30) && v <= (psc ? 8 : 33)) C('~'); else D(v); C(' ');
		}
	}
	E();
	/* an edge of the GPIO output: the captured value and the flag behind the write */
	pin(ti1, OUT_);
	defaults(); c.arr = 999; c.m1 = 0x01; c.ccer = TIM_CC1E;
	id("capture.gpio");
	for (j = 5; j < 8; j++) { low(); j_start(); pg_edge(); j_n(20); j_r(&T->CH1CVR); j_go(); D((int)r[0] - j); C(' '); }
	c.psc = 3;
	for (j = 5; j < 13; j++) { low(); j_start(); pg_edge(); j_n(20); j_r(&T->CH1CVR); j_go(); D((int)r[0]); C(' '); }
	E();
	c.psc = 0;
	setup_ = low; j = 5; tr("capture.flag", pg_edge, &T->INTFR, 0, 15, 10); tr("capture.value", pg_edge, &T->CH1CVR, 0, 0xffff, 10); setup_ = load;

	/* prescaler of the capture: edges 1 … 10, * where a capture came; the channel switched off and on behind the edge 1 (b) or the prescaler rewritten (c) */
	for (int ps = 0; ps < 4; ps++) for (int v = 0; v < (ps == 2 ? 4 : 1); v++) {
		id("icpsc"); D(ps); C((char)('a' + v)); C(' ');
		defaults(); c.m1 = (uint16_t)(1 | ps << 2); c.ccer = TIM_CC1E; lo(ti1); load();
		for (int i = 1; i < 11; i++) {
			T->CNT = i; hi(ti1); C(T->INTFR & TIM_CC1IF ? '*' : '.'); if (T->INTFR & TIM_CC1IF) { D(T->CH1CVR); } T->INTFR = 0; lo(ti1);
			if (i == 1 && v == 1) { T->CCER = 0; T->CCER = TIM_CC1E; }
			if (i == 1 && v == 2) { T->CHCTLR1 = 1; T->CHCTLR1 = c.m1; }
			if (i == 1 && v == 3) { T->SWEVGR = TIM_CC1G; C(T->INTFR & TIM_CC1IF ? 'g' : '-'); T->INTFR = 0; }
		}
		E();
	}
	/* edges by the polarity bits: rising r, falling f; CCxOF; what clears the flags */
	id("edges");
	for (int p = 0; p < 4; p++) {
		defaults(); c.m1 = 1; c.ccer = (uint16_t)(TIM_CC1E | (p & 1) << 1 | (p >> 1) << 3); lo(ti1); load();
		hi(ti1); C(T->INTFR & 2 ? 'r' : '-'); T->INTFR = 0; lo(ti1); C(T->INTFR & 2 ? 'f' : '-'); T->INTFR = 0; C(' ');
	}
	defaults(); c.m1 = 1; c.ccer = TIM_CC1E; load();
	hi(ti1); lo(ti1); hi(ti1); H(T->INTFR); C(' '); (void)T->CH1CVR; H(T->INTFR); C(' '); lo(ti1); hi(ti1); H(T->INTFR); C(' '); T->INTFR = (uint16_t)~TIM_CC1IF; H(T->INTFR); C(' '); T->INTFR = 0; H(T->INTFR); E();
	/* the polarity changed, or the channel enabled, with a constant level */
	id("edges.config");
	load(); T->CCER = TIM_CC1E | TIM_CC1P; Delay_Us(2); H(T->INTFR); T->INTFR = 0; T->CCER = TIM_CC1E; Delay_Us(2); H(T->INTFR); T->INTFR = 0; T->CCER = 0; T->CCER = TIM_CC1E; Delay_Us(2); H(T->INTFR); E();

	/* the software capture CC1G: prescaler 0 / 1, the input low / high, the counter stopped / running: the flag, read long after the event */
	id("capture.cc1g");
	for (int i = 0; i < 8; i++) {
		defaults(); c.arr = 0xffff; c.psc = 0xffff; c.cnt = 0x44; c.m1 = (uint16_t)(1 | (i & 1) << 2); c.ccer = TIM_CC1E; c.ctlr1 = i & 4 ? TIM_CEN : 0;
		set(ti1, (i >> 1) & 1); Delay_Us(1); load(); Delay_Us(2); T->INTFR = 0;
		ev(TIM_CC1G); H(T->INTFR); ev(TIM_CC1G); C('/'); H(T->INTFR); C('/'); H(T->CH1CVR); C(' ');
	}
	E();
	/* … read at once */
	id("capture.cc1g-at-once");
	for (int k = 0; k < 6; k++) { defaults(); c.cnt = 0x44; c.m1 = 1; c.ccer = TIM_CC1E; load(); j_start(); j_w(&T->SWEVGR, TIM_CC1G); j_n(k); j_r(&T->CH1CVR); j_n(8); j_r(&T->INTFR); j_go(); H(r[0]); C('/'); H(r[1]); C(' '); }
	E();
	/* CAPLVL and TMR_CAP_OV_EN: captures on both edges (TIM1: CC1P and CC1NP; channel 2 falling from the same pin), 32-bit reads */
	for (int b = 0; b < 4; b++) {
		id("capture.ext"); D(b); C(' ');
		defaults(); c.ctlr1 = (uint16_t)(b << 14); c.m1 = 0x201; c.ccer = 0x31 | (T == TIM1 ? 0x0a : 0); lo(ti1); load();
		T->CNT = 0x21; hi(ti1); H(T->CH1CVR); C(' '); T->CNT = 0x22; lo(ti1); H(T->CH1CVR); C(' '); H(T->CH2CVR); C(' ');
		/* an overflow, then a capture, another one; an update by UG, then a capture */
		T->CNT = 98; T->CTLR1 |= TIM_CEN; Delay_Us(1); T->CTLR1 &= ~TIM_CEN; T->CNT = 0x23; hi(ti1); H(T->CH1CVR); C(' '); T->CNT = 0x24; lo(ti1); hi(ti1); H(T->CH1CVR); C(' ');
		T->CNT = 98; T->CTLR1 |= TIM_CEN; Delay_Us(1); T->CTLR1 &= ~TIM_CEN; T->INTFR = 0; T->CNT = 0x25; lo(ti1); hi(ti1); H(T->CH1CVR); C(' ');
		ev(TIM_UG); T->CNT = 0x26; lo(ti1); hi(ti1); H(T->CH1CVR); C(' '); 
		/* two captures behind one overflow, read only then */
		T->CNT = 98; T->CTLR1 |= TIM_CEN; Delay_Us(1); T->CTLR1 &= ~TIM_CEN; T->CNT = 0x27; lo(ti1); hi(ti1); T->CNT = 0x28; lo(ti1); hi(ti1); H(T->CH1CVR); C(' '); H(T->INTFR); E();
	}
	/* TI1S: TI1 = CH1 xor CH2 xor CH3; the edges of CH1, CH2 and CH3 seen by channel 1 */
	if (T == TIM1) { pin(PA_(1), OUT_); pin(PC_(3), OUT_); } else { pin(PD_(3), OUT_); pin(PC_(0), OUT_); }
	int ti3 = T == TIM1 ? PC_(3) : PC_(0);
	id("ti1s");
	for (int s = 0; s < 2; s++) {
		lo(ti1); lo(ti2); lo(ti3);
		defaults(); c.ctlr2 = s ? TIM_TI1S : 0; c.m1 = 1; c.ccer = TIM_CC1E; load();
		int ps[3] = { ti1, ti2, ti3 };
		for (int i = 0; i < 6; i++) { set(ps[i % 3], i < 3); Delay_Us(2); C(T->INTFR & 2 ? '*' : '.'); T->INTFR = 0; }
		C(' ');
	}
	E();
	lo(ti1); lo(ti2);
}

// ------------------------------------------------------------------------------------------------ the filter
/* One pulse of `w` cycles on PD2 by TIM1, taken by channel 3 of TIM2 with the filter `f`, `ph` cycles later than it would be; 1: it was
 * captured (the value is `cap`). The reset of TIM2 starts the sampling clock, so the phase follows `ph`. */
static int cap;
static int pulse(int f, int ckd, int w, int ph) {
	j_start(); j_w(&TIM2->CTLR1, ckd << 8 | TIM_CEN); j_n(ph); j_w(&TIM1->CTLR1, TIM_OPM | TIM_CEN); j_build();
	timers_reset();
	defaults(); c.ctlr1 = TIM_OPM; c.arr = (uint16_t)(19 + w); c.c1 = 20; c.m1 = 0x70; c.ccer = 1; c.bdtr = TIM_MOE; load_t(TIM1);
	TIM2->ATRLR = 0xffff; TIM2->CTLR1 = (uint16_t)(ckd << 8); TIM2->CHCTLR2 = (uint16_t)(f << 4 | 1); TIM2->CCER = 0x100;
	j_run();
	Delay_Us(8 + (w >> 4));
	int f3 = (TIM2->INTFR >> 3) & 1; /* before the read that clears it */
	cap = (int)TIM2->CH3CVR - ph;
	return f3;
}
static void filter(void) {
	static const uint8_t div[] = { 1, 1, 1, 1, 2, 2, 4, 4, 8, 8, 16, 16, 16, 32, 32, 32 }, num[] = { 1, 2, 4, 8, 6, 8, 6, 8, 6, 8, 5, 6, 8, 5, 6, 8 };
	static const uint8_t more[] = { 0x10, 0x11, 0x14, 0x20, 0x21, 0x24, 0x34 }; /* CKD, filter */
	T = 0;
	remap(0, 1);
	pin(PD_(2), AF_);
	/* the shortest pulse that passes with some phase of the sampling clock, with every phase; the delay of a long pulse against no filter: least, most */
	pulse(0, 0, 900, 0);
	int ref = cap;
	for (int i = 0; i < 16 + 7; i++) {
		int f = i < 16 ? i : more[i - 16] & 15, ckd = i < 16 ? 0 : more[i - 16] >> 4;
		int d = div[f] * (f > 3 ? 1 << (ckd == 3 ? 2 : ckd) : 1), w = (num[f] - 2) * d + 1, some = 0;
		if (f == 0 && ckd) { d = 4; w = 1; }
		if (w < 1) w = 1;
		for (; w < (num[f] + 3) * d + 4; w++) {
			int n = 0;
			for (int ph = 0; ph < d; ph++) n += pulse(f, ckd, w, ph);
			if (n && !some) some = w;
			if (n == d) break;
		}
		int a = 9999, b = 0;
		for (int ph = 0; ph < d; ph++) { pulse(f, ckd, 900, ph); if (cap < a) a = cap; if (cap > b) b = cap; }
		id("filter"); D(ckd); C('.'); D(f); C(' '); D(some); C(' '); D(w); C(' '); D(a - ref); C(' '); D(b - ref); E();
	}
	/* the filter of eight samples under a signal that is high n of 6 cycles: do the low samples start the count anew? */
	id("filter.train");
	for (int n = 3; n < 7; n++) {
		timers_reset();
		defaults(); c.arr = 5; c.c1 = (uint16_t)(6 - n); c.m1 = 0x70; c.ccer = 1; c.bdtr = TIM_MOE; load_t(TIM1);
		TIM2->ATRLR = 0xffff; TIM2->CHCTLR2 = 0x31; TIM2->CCER = 0x100; Delay_Us(1); TIM2->INTFR = 0;
		TIM1->CTLR1 = TIM_CEN; Delay_Us(10);
		D(n); C(TIM2->INTFR & 8 ? '+' : '-'); C(' ');
	}
	E();
	remap(0, 0);
	timers_reset();
	pins_off();
}

/* PWM input: TIM1 channel 4 on PD4 (mapping 3) measured by TIM2 (period, high time); the trigger input of the capture channels (TRC) */
static void pwm_in(void) {
	T = 0;
	id("pwm-in");
	remap(3, 0);
	pin(PD_(4), AF_);
	for (int i = 0; i < 3; i++) {
		timers_reset();
		TIM2->ATRLR = 0xffff; TIM2->CHCTLR1 = 0x0201; TIM2->CCER = 0x31; TIM2->SMCFGR = 0x54; TIM2->CTLR1 = TIM_CEN | (i == 2 ? TIM_URS : 0);
		defaults(); c.arr = 99; c.c4 = i ? 30 : 50; c.m2 = 0x6000; c.ccer = 0x1000; c.bdtr = TIM_MOE; load_t(TIM1);
		TIM1->CTLR1 = TIM_CEN; Delay_Us(20);
		H(TIM2->INTFR); C(' '); D(TIM2->CH1CVR); C(' '); D(TIM2->CH2CVR); C(' ');
	}
	E();
	remap(0, 0);
	pins_off();
}

// ------------------------------------------------------------------------------------------------ F: encoder
static void encoder(void) {
	pin(ti1, OUT_); pin(ti2, OUT_);
	/* TI1 up, TI2 up, TI1 down, TI2 down, then the same way back; DIR behind every step */
	for (int m = 1; m < 4; m++) for (int p = 0; p < 4; p++) {
		id("encoder"); D(m); S(".pol"); D(p); C(' ');
		lo(ti1); lo(ti2);
		defaults(); c.arr = 999; c.cnt = 100; c.m1 = 0x0101; c.ccer = (uint16_t)(0x11 | (p & 1) << 1 | (p >> 1) << 5); c.smc = m; load();
		T->CTLR1 = TIM_CEN; Delay_Us(2); D((int)T->CNT - 100); C(' ');
		T->CNT = 100;
		static const uint8_t st[] = { 0x11, 0x21, 0x10, 0x20, 0x21, 0x11, 0x20, 0x10 };
		int was = 100;
		for (int i = 0; i < 8; i++) { set(st[i] & 0x10 ? ti1 : ti2, st[i] & 1); Delay_Us(2); int n = T->CNT; C(n > was ? '+' : n < was ? '-' : '.'); H((T->CTLR1 >> 4) & 1); was = n; }
		C(' '); D(was - 100); C(' '); H(T->INTFR); E();
	}
	/* without the channels enabled, without CCxS, with CEN = 0: one way round */
	id("encoder.config");
	for (int i = 0; i < 4; i++) {
		lo(ti1); lo(ti2);
		defaults(); c.arr = 999; c.cnt = 100; c.m1 = i == 1 || i == 3 ? 0 : 0x0101; c.ccer = i == 0 || i == 3 ? 0 : 0x11; c.smc = 3; load();
		if (i != 2) T->CTLR1 = TIM_CEN;
		hi(ti1); hi(ti2); lo(ti1); lo(ti2);
		D((int)T->CNT - 100); C(' ');
	}
	E();
	/* ends of the range with ATRLR = 3, forward from 2, backward; PSC = 1 */
	for (int ps = 0; ps < 2; ps++) {
		id(ps ? "encoder.psc1" : "encoder.ends");
		lo(ti1); lo(ti2);
		defaults(); c.arr = 3; c.cnt = 2; c.psc = ps; c.m1 = 0x0101; c.smc = 3; load(); T->CTLR1 = TIM_CEN;
		for (int i = 0; i < 12; i++) {
			int s = i < 6 ? i & 3 : (11 - i) & 3; /* forward: TI1 TI2 TI1 TI2 …; the same edges back */
			set(s & 1 ? ti2 : ti1, (s < 2) == (i < 6)); Delay_Us(2); H(T->CNT); if (T->INTFR & 1) C('u'); T->INTFR = 0;
		}
		E();
	}
	/* the delay of a step; both inputs changed at once (TIM2, both pins on port D): 00>11 11>00, 01>10 10>01 */
	defaults(); c.arr = 999; c.cnt = 100; c.m1 = 0x0101; c.smc = 3; c.ctlr1 = TIM_CEN;
	lo(ti2); setup_ = low; tr("encoder.delay", pg_edge_only, &T->CNT, 0, 15, 10); setup_ = load;
	if (T == TIM2) {
		id("encoder.both");
		lo(ti1); lo(ti2); load(); T->CNT = 100;
		static const uint32_t bs[] = { 0x18, 0x180000, 0x8, 0x80010, 0x100008 };
		for (int i = 0; i < 5; i++) { GPIOD->BSHR = bs[i]; Delay_Us(2); D((int)T->CNT - 100); C(' '); }
		E();
	}
	lo(ti1); lo(ti2);
}

// ------------------------------------------------------------------------------------------------ G: external clocks and slave modes
static void pg_ti2(void) { j_w(&port_(ti2)->BSHR, bit(ti2, 1)); }
static void pg_fall(void) { j_w(&T->CNT, 0); j_w(&port_(ti1)->BSHR, bit(ti1, 0)); }
static void pg_etr(void) { j_w(&GPIOD->BSHR, 1u << 4); }
static void lows(void) { lo(ti1); lo(ti2); lo(PD_(4)); load(); Delay_Us(1); T->INTFR = 0; }
static void highs(void) { hi(ti1); load(); Delay_Us(1); T->INTFR = 0; }

static void external(void) {
	remap(2, 0); /* ETR of TIM1 on PD4 */
	pin(PD_(4), OUT_); pin(ti1, OUT_); pin(ti2, OUT_);
	defaults(); c.arr = 999; c.ctlr1 = TIM_CEN;
	setup_ = lows;
	c.smc = TIM_ECE; tr("clock.etr2", pg_etr, &T->CNT, 0, 15, 10);
	c.smc = 0x77; tr("clock.etr1", pg_etr, &T->CNT, 0, 15, 10); tr("clock.etr1-tif", pg_etr, &T->INTFR, 6, 1, 10);
	c.smc = 0x57; c.m1 = 0x0101; tr("clock.ti1fp1", pg_edge_only, &T->CNT, 0, 15, 10);
	c.smc = 0x47; tr("clock.ti1f-ed", pg_edge_only, &T->CNT, 0, 15, 10);
	c.smc = 0x67; tr("clock.ti2fp2", pg_ti2, &T->CNT, 0, 15, 10);
	/* reset, gated and trigger mode from TI1FP1 */
	c.arr = 0x7000; c.cnt = 0x100; c.ctlr1 = 0; c.smc = 0x54;
	tr("slave.reset-cnt", pg_edge, &T->CNT, 0, 0xfff, 1);
	j = 3; tr("slave.reset-cnt", pg_edge, &T->CNT, 0, 0xfff, 12); tr("slave.reset-flags", pg_edge, &T->INTFR, 0, 0xfff, 12);
	c.ctlr1 = TIM_URS; tr("slave.reset-urs", pg_edge, &T->INTFR, 0, 0xfff, 10);
	c.ctlr1 = TIM_UDIS; tr("slave.reset-udis", pg_edge, &T->INTFR, 0, 0xfff, 10);
	c.ctlr1 = TIM_CEN; c.cnt = 0; c.smc = 0x55; tr("slave.gated-on", pg_edge_only, &T->CNT, 0, 0xfff, 12); tr("slave.gated-on-tif", pg_edge_only, &T->INTFR, 6, 1, 12);
	setup_ = highs; tr("slave.gated-off", pg_fall, &T->CNT, 0, 0xfff, 10); setup_ = lows;
	c.ctlr1 = 0; c.smc = 0x56; tr("slave.trigger-cnt", pg_edge_only, &T->CNT, 0, 0xfff, 12); tr("slave.trigger-cen", pg_edge_only, &T->CTLR1, 0, 1, 12); tr("slave.trigger-tif", pg_edge_only, &T->INTFR, 6, 1, 12);
	c.smc = 0xd6; tr("slave.trigger-msm", pg_edge_only, &T->CNT, 0, 0xfff, 12);
	c.smc = 0xd4; c.cnt = 0x100; tr("slave.reset-msm", pg_edge, &T->CNT, 0, 0xfff, 12);
	setup_ = load;
	/* the trigger input already high when the mode is selected; the gate closes; the edge detector in the reset mode */
	id("slave.level");
	for (int m = 4; m < 7; m++) { defaults(); c.arr = 0x7000; c.cnt = 0x1000; c.m1 = 0x0101; c.smc = (uint16_t)(0x50 | m); highs(); T->CTLR1 |= m == 6 ? 0 : TIM_CEN; Delay_Us(5); int n = T->CNT; Delay_Us(5); C(T->CNT != n ? 'r' : 's'); H(n < 0x1000 ? 0 : 1); H(T->INTFR); C(' '); }
	E();
	/* CNT (0: initialised, 1: not) and the flags after an edge of TI1: reset mode from the edge detector up and down, reset mode counting down; stopped and running */
	id("slave.reset");
	for (int i = 0; i < 2; i++) {
		defaults(); c.arr = 0x7000; c.m1 = 1; c.ctlr1 = i ? TIM_CEN : 0; c.smc = 0x44; c.cnt = 0x1000; lo(ti1); load(); Delay_Us(2); T->INTFR = 0; T->CNT = 0x1000;
		hi(ti1); H(T->CNT >> 12); C('/'); H(T->INTFR & 0x41); C(' '); T->INTFR = 0; T->CNT = 0x1000; lo(ti1); H(T->CNT >> 12); C('/'); H(T->INTFR & 0x41); C(' ');
		c.smc = 0x54; c.ctlr1 |= TIM_DIR; load(); T->INTFR = 0; T->CNT = 0x1000; hi(ti1); H(T->CNT >> 12); C('/'); H(T->INTFR & 0x41); C(' ');
	}
	E();
	id("slave.gate-close");
	defaults(); c.arr = 0x7000; c.m1 = 1; c.smc = 0x55; highs(); T->CTLR1 = TIM_CEN; Delay_Us(5); lo(ti1); int n = T->CNT; Delay_Us(5); C(T->CNT != n ? 'r' : 's'); H(T->INTFR); C(' ');
	E();
	/* external clock 2: polarity, prescaler (16 pulses), the prescaler with the polarity; together with the gated mode */
	id("etr.count");
	for (int i = 0; i < 6; i++) {
		static const uint16_t sm[] = { 0x4000, 0xc000, 0x5000, 0x6000, 0x7000, 0xf000 };
		lo(PD_(4)); defaults(); c.arr = 999; c.smc = sm[i]; load(); T->CTLR1 = TIM_CEN; Delay_Us(1); D(T->CNT); C('>');
		for (int k = 0; k < 17; k++) { hi(PD_(4)); lo(PD_(4)); if (k == 3) { D(T->CNT); C('>'); } } D(T->CNT); C(' ');
	}
	E();
	remap(0, 0);
	pins_off();
}

/* A train of 100 pulses by TIM1 (channel 4 on PD4, mapping 3, `per` cycles, high half of them): how many TIM2 counts */
static int train(int per, uint16_t smc) {
	timers_reset();
	TIM2->ATRLR = 0xffff; TIM2->CHCTLR1 = 1; TIM2->SMCFGR = smc; TIM2->CTLR1 = TIM_CEN;
	defaults(); c.ctlr1 = TIM_OPM; c.rpt = 99; c.arr = (uint16_t)(per - 1); c.c4 = (uint16_t)(per - per / 2); c.m2 = 0x7000; c.ccer = 0x1000; c.bdtr = TIM_MOE; load_t(TIM1);
	TIM2->CNT = 0;
	TIM1->CTLR1 |= TIM_CEN;
	Delay_Us(60);
	return TIM2->CNT;
}
static void trains(void) {
	static const struct { const char *s; uint16_t smc; } tc[] = { { "train.ece", 0x4000 }, { "train.ece-div2", 0x5000 }, { "train.ece-div4", 0x6000 }, { "train.ece-filter1", 0x4100 }, { "train.ece-filter2", 0x4200 }, { "train.etrf", 0x77 }, { "train.ti1fp1", 0x57 }, { "train.ti1f-ed", 0x47 } };
	T = 0;
	remap(3, 0);
	pin(PD_(4), AF_);
	for (int i = 0; i < 8; i++) { id(tc[i].s); for (int p = 2; p < 13; p++) { D(train(p, tc[i].smc)); C(' '); } E(); }
	remap(0, 0);
	pins_off();
}

/* master M, slave T */
static TIM_TypeDef *M;
static int its; /* TS of the connection */
static struct { uint16_t mms, smc, rpt, arr, c1, m1, opm; } g;
static void ms_load(void) {
	timers_reset();
	T->ATRLR = 0x7fff; T->SWEVGR = TIM_UG;
	defaults(); c.ctlr2 = (uint16_t)(g.mms << 4); c.arr = g.arr; c.c1 = c.c2 = c.c3 = c.c4 = g.c1; c.m1 = g.m1; c.m2 = g.m1; load_t(M);
	T->SMCFGR = (uint16_t)(g.smc | its << 4);
	T->INTFR = 0;
	if ((g.smc & 7) != 6 && (g.smc & 7) != 4) T->CTLR1 = TIM_CEN;
	Delay_Us(1);
	M->SMCFGR = g.rpt; /* MSM of the master */
}
static void pg_m(void) { if ((g.smc & 7) == 4) j_w(&T->CTLR1, TIM_CEN); j_w(&M->CTLR1, g.opm | TIM_CEN); }
static void cascade(void) {
	M = T == TIM1 ? TIM2 : TIM1;
	id("itr");
	its = 8;
	for (int t = 0; t < 4; t++) {
		timers_reset(); T->ATRLR = 999; T->SWEVGR = TIM_UG; T->SMCFGR = (uint16_t)(t << 4 | 7); T->CTLR1 = TIM_CEN; M->CTLR2 = TIM_MMS_1;
		for (int k = 0; k < 3; k++) M->SWEVGR = TIM_UG;
		Delay_Us(1); D(T->CNT); C(' ');
		if (T->CNT && its > 7) its = t;
	}
	E();
	/* every source of TRGO over one pulse of the master (ATRLR = 50, PWM 1 with the compare values 20): external clock, gated; then UG */
	for (int s = 0; s < 2; s++) {
		id(s ? "mms.gated" : "mms.clock");
		for (int m = 0; m < 8; m++) {
			g.mms = m; g.smc = s ? 5 : 7; g.rpt = 0; g.arr = 50; g.c1 = 20; g.m1 = 0x6060; g.opm = TIM_OPM; ms_load();
			int a = T->CNT; j_start(); pg_m(); j_go(); Delay_Us(4); int b = T->CNT; M->SWEVGR = TIM_UG; Delay_Us(1);
			if (s && a) C('x'); else D(a);
			C('/'); if (s && (m > 3 || m == 0)) C(b ? 'x' : '0'); else D(b - a); C('/'); if (s && T->CNT != b) C('x'); else D((int)T->CNT - b); C(' ');
		}
		E();
	}
	/* cycle by cycle behind the start of the master, whose counter comes first */
	setup_ = ms_load;
	g.arr = 5; g.c1 = 3; g.opm = 0;
	g.mms = 1; g.smc = 6; tr("ms.master", pg_m, &M->CNT, 0, 0xfff, 14); tr("ms.enable-trigger", pg_m, &T->CNT, 0, 0xfff, 14);
	g.rpt = TIM_MSM; tr("ms.enable-trigger-msm", pg_m, &T->CNT, 0, 0xfff, 14); g.rpt = 0;
	g.smc = 6 | TIM_MSM; tr("ms.enable-trigger-smsm", pg_m, &T->CNT, 0, 0xfff, 14);
	g.smc = 5; tr("ms.enable-gated", pg_m, &T->CNT, 0, 0xfff, 14);
	g.smc = 7;
	for (g.mms = 2; g.mms < 5; g.mms++) { static const char *const nn[] = { "ms.update-clock", "ms.compare-clock", "ms.ref-clock" }; tr(nn[g.mms - 2], pg_m, &T->CNT, 0, 0xfff, 16); }
	g.mms = 2; g.smc = 4; tr("ms.update-reset", pg_m, &T->CNT, 0, 0xfff, 16);
	g.mms = 4; g.smc = 5; g.m1 = 0x7070; tr("ms.ref-gated", pg_m, &T->CNT, 0, 0xfff, 16);
	setup_ = load;
	/* capture from TRC: the trigger of the other timer captures the running counter */
	id("trc");
	timers_reset(); T->ATRLR = 999; T->SWEVGR = TIM_UG; T->CNT = 0x77; T->SMCFGR = (uint16_t)(its << 4); T->CHCTLR1 = 0x0303; T->CCER = 0x11; T->INTFR = 0; M->CTLR2 = TIM_MMS_1; M->SWEVGR = TIM_UG;
	Delay_Us(1); H(T->INTFR); C(' '); H(T->CH1CVR); C(' '); H(T->CH2CVR); E();
	timers_reset();
}

int main(void) {
	probe_start();
	dead_time();
	output_table();
	brk();
	com_lock();
	for (int i = 0; i < 2; i++) { sel(i ? TIM2 : TIM1); capture(); encoder(); external(); cascade(); }
	filter();
	pwm_in();
	trains();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
