// What the ADC does on the CH32V003, second part (docs/PRUZKUM-PERIFERII.md 3, groups D, E, F, H): the injected group, triggers of the timers and pins, the delay
// DLYR, interrupts, DMA, the analog watchdog, the operational amplifier. Assumptions A-024, A-057. Output as in probe_adc_a.
//   ADCPROBE <case> <values>
#include "../probe_common/adc.h"

#define DIV2 0
#define DIV4 8
#define DIV8 24
#define CV_ 0x2000000

/* An offset of the results that is big enough for a level of 0 to give exactly 0: the calibration with CALVOL = 00 (probe_adc_a, val.calvol) */
static void cal_bad(void) { AD->CTLR1 = a.c1; AD->CTLR2 |= 4; while (AD->CTLR2 & 4) {} AD->CTLR1 = a.c1 | CV_; (void)AD->RDATAR; }

// ------------------------------------------------------------------------------------------------ D: the injected group
static uint32_t isq_;
static void hk_isq(void) { AD->ISQR = isq_; }
static void both(const char *n, int to) { id(n); int e = when(2, 0, to), j = when(4, 0, to); D(e); C(' '); D(j); E(); }
static void group_d(void) {
	sync(DIV4); a.smp = 2;
	/* which places of the sequence and which data registers; SCAN on and off */
	hook = hk_isq;
	for (int s = 0; s < 2; s++) for (int l = 0; l < 4; l++) {
		a.c1 = s ? 0 : SCAN_; isq_ = (uint32_t)l << 20 | 0 | 1 << 5 | 2 << 10 | 3 << 15;
		Q(I_(CT2, JGO_), I_(WT, 1000)); ids(nm(s ? "inj.no-scan." : "inj.scan.", l + 1), 4, 1);
	}
	hook = 0;
	a.smp = 0; a.jsq = "0123"; a.c1 = SCAN_;
	for (int p = 0; p < 4; p++) { static const uint8_t ps[] = { DIV2, DIV4, 16, DIV8 }; sync(ps[p]); Q(I_(CT2, JGO_)); both(nm("inj.time.", div_()), 1000); }
	a.c1 = 0; Q(I_(CT2, JGO_)); both("inj.time-no-scan", 1000); Q(I_(CT2, JGO_)); t_sr("inj.sr-no-scan", 300);
	/* offsets: which register belongs to which result (the hundreds that are missing), the alignment, the sign */
	a.c1 = SCAN_; a.lv = 0xff; a.smp = 2;
	for (int l = 4; l; l -= 2) {
		a.jsq = l == 4 ? "0123" : "01"; Q(I_(IO1, 100), I_(IO2, 200), I_(IO3, 300), I_(IO4, 400), I_(CT2, JGO_), I_(WT, 3000)); one(0);
		id(nm("inj.offset.", l)); for (int i = 0; i < 4; i++) { D((1023 - (int)*areg(15 + i)) / 100); C(' '); } E();
	}
	a.jsq = "0"; hook = cal_bad;
	for (int l = 0; l < 2; l++) {
		a.lv = l; id(nm("inj.align.", l));
		for (int al = 0; al < 2; al++) for (int o = 0; o < 2; o++) { a.c2 = al ? ALIGN_ : 0; Q(I_(IO1, V), I_(CT2, JGO_), I_(WT, 1000), I_(RD, 15)); q_v(o ? 0x155 : 0); q_[1] = I_(CT2, JGO_ | a.c2); H(one(0)); C(' '); }
		a.c2 = ALIGN_; Q(I_(CT2, GO_ | ALIGN_), I_(WT, 1000), I_(RD, 19)); H(one(0)); a.c2 = 0; E();
	}
	hook = 0; a.lv = 0;
	/* CONT: does the injected group go on by itself? with SCAN as in adc_injection */
	a.smp = 0; a.jsq = "01"; a.c2 = CONT_;
	for (int s = 0; s < 2; s++) { a.c1 = s ? 0 : SCAN_; Q(I_(CT2, JGO_ | CONT_)); times(nm("inj.cont.", s), 4, 4, 1000); }
	a.c2 = 0;
	/* an injected start in a regular conversion: JEOC / the data of the regular one against the moment of the start, counted from the regular start */
	a.sq = "0"; a.jsq = "1"; a.c1 = 0; a.lv = 1;
	for (int p = 0; p < 3; p++) {
		static const uint8_t ps[] = { DIV8, DIV4, DIV2 }; sync(ps[p]); int d = div_(), n = p == 2 ? 30 : 18;
		a.smp = p == 2 ? 2 : 0;
		id(nm("inj.in-regular.", d));
		for (int w = 0; w < n * d; w += p == 2 ? 4 : p ? 6 : 12) {
			Q(I_(CT2, GO_), I_(WT, V), I_(CT2, JGO_)); q_v(w);
			int j = when(4, 0, 600), e = first(&AD->RDATAR, 0x200, 0x200, 0, 900);
			D(w); C('='); D(w + 2 + j); C('/'); D(e < 0 ? e : w + 2 + e); C(' '); cont();
		}
		E();
	}
	a.smp = 0; a.lv = 0;
	sync(DIV4);
	Q(I_(CT2, GO_), I_(WT, 30), I_(CT2, JGO_)); t_sr("inj.in-regular.sr", 300);
	/* in a scan: the order of the regular results and the time of the end */
	a.smp = 2; a.sq = "0123"; a.jsq = "47"; a.c1 = SCAN_; a.c2 = DMA_; a.dma = 10;
	for (int w = 30; w < 250; w += 100) { Q(I_(CT2, GO_ | DMA_), I_(WT, V), I_(CT2, JGO_ | DMA_), I_(WT, 2000)); q_v(w); ids(nm("inj.in-scan.", w), 8, 0); ids(nm("inj.in-scan.data.", w), 4, 1); }
	a.c2 = 0; a.dma = 0;
	for (int w = 30; w < 250; w += 100) { Q(I_(CT2, GO_), I_(WT, V), I_(CT2, JGO_)); q_v(w); times(nm("inj.in-scan.eoc.", w), 2, 3, 2000); }
	/* a regular start in the injected group, two injected starts, both at once */
	a.smp = 0; a.sq = "0"; a.jsq = "12";
	for (int w = 10; w < 110; w += 30) { Q(I_(CT2, JGO_), I_(WT, V), I_(CT2, GO_)); q_v(w); a.lv = 1; id(nm("inj.regular-in.", w)); int j = when(4, 0, 900); D(w + 2 + j); C(' '); int e = first(&AD->RDATAR, 0x200, 0x200, 0, 900); a.lv = 0; D(e < 0 ? e : w + 2 + e); E(); }
	Q(I_(CT2, JGO_), I_(WT, 38), I_(CT2, GO_)); t_sr("inj.regular-in.sr", 300); chg("inj.regular-in.c2", &AD->CTLR2, 0, ~0u, 0, 300);
	Q(I_(CT2, GO_ | JSW_)); t_sr("inj.both.sr", 300);
	Q(I_(CT2, GO_ | JSW_)); both("inj.both", 900); a.lv = 1; id("inj.both.data"); D(first(&AD->RDATAR, 0x200, 0x200, 0, 900)); E(); a.lv = 0;
	Q(I_(CT2, JGO_), I_(WT, 40), I_(CT2, JGO_)); times("inj.again", 4, 3, 900);
	/* CONT with both groups: the regular one starts first */
	a.c2 = CONT_; Q(I_(CT2, GO_ | CONT_), I_(WT, 100), I_(CT2, JGO_ | CONT_)); times("inj.cont-both.jeoc", 4, 3, 900);
	a.c2 = CONT_ | DMA_; a.dma = 20; Q(I_(CT2, GO_ | CONT_ | DMA_), I_(WT, 100), I_(CT2, JGO_ | CONT_ | DMA_), I_(WT, 1000)); one(0); id("inj.cont-both.regular"); D(20 - (int)DMA1_Channel1->CNTR); E(); a.c2 = 0; a.dma = 0;
	/* ALIGN changed behind the conversion */
	a.lv = 2; a.smp = 2; Q(I_(CT2, JGO_), I_(WT, 400), I_(RD, 15), I_(CT2, ON2 | ALIGN_), I_(RD, 15)); show("inj.align-late", 2); a.smp = 0; a.lv = 0;
	/* JAUTO */
	static const struct { const char *n; uint16_t c1, c2; } ja[] = { { "jauto.scan", SCAN_, 0 }, { "jauto.single", 0, 0 }, { "jauto.scan-cont", SCAN_, CONT_ }, { "jauto.single-cont", 0, CONT_ }, { "jauto.disc", SCAN_ | DISC_, 0 } };
	a.smp = 2; a.sq = "012"; a.jsq = "47";
	for (int i = 0; i < 5; i++) {
		a.c1 = ja[i].c1 | JAUTO_; a.c2 = ja[i].c2 | DMA_; a.dma = 8;
		Q(I_(CT2, V), I_(WT, 1200)); q_v(GO_ | a.c2); ids(ja[i].n, 8, 0); ids(cat(ja[i].n, ".data"), 4, 1);
		a.c2 = ja[i].c2; a.dma = 0;
		Q(I_(CT2, V)); q_v(GO_ | a.c2); times(cat(ja[i].n, ".eoc"), 2, 4, 1500); times(cat(ja[i].n, ".jeoc"), 4, 3, 1500);
	}
	a.c1 = JAUTO_; a.c2 = 0; a.smp = 0; Q(I_(CT2, GO_)); t_sr("jauto.sr", 300);
	a.c1 = JAUTO_; a.c2 = CONT_; a.smp = 0; for (int p = 0; p < 4; p++) { static const uint8_t ps[] = { DIV2, DIV4, 16, DIV8 }; sync(ps[p]); Q(I_(CT2, GO_ | CONT_)); times(nm("jauto.gap.", div_()), 2, 5, 900); }
	sync(DIV4); a.smp = 2;
	a.c2 = 0; a.c1 = SCAN_ | JAUTO_; Q(I_(CT2, JGO_)); both("jauto.jswstart", 1500);
	/* JDISCEN: the data after n starts and the flags (DISCNUM = 1: two at a time, if it counts) */
	a.sq = "0"; a.jsq = "1234";
	for (int dn = 0; dn < 2; dn++) for (int n = 1; n < 6; n++) {
		a.c1 = JDISC_ | SCAN_ | DN(dn);
		Q(I_(CT2, JGO_), I_(WT, 400), I_(CT2, JGO_), I_(WT, 400), I_(CT2, JGO_), I_(WT, 400), I_(CT2, JGO_), I_(WT, 400), I_(CT2, JGO_), I_(WT, 400));
		q_[2 * n - 2] = I_(WT, 10); q_[2 * n - 1] = I_(STA, 0); q_[2 * n] = I_(CT2, JGO_); q_[2 * n + 1] = I_(WT, 400); q_[2 * n + 2] = I_(RD, 0); q_[2 * n + 3] = END_;
		a.lv = 0xff; one(0); id(nm(nm("jdisc.", dn), n)); H(r[0]); C(' '); for (int i = 0; i < 4; i++) C(cls(*areg(15 + i))); E();
	}
	a.lv = 0; a.c1 = JDISC_; Q(I_(CT2, JGO_)); both("jdisc.no-scan", 1500);
	a.smp = 0; a.c1 = 0; a.c2 = 0; a.sq = "0"; a.jsq = "";
}

// ------------------------------------------------------------------------------------------------ E: triggers
/* One event of one timer: source 0 TRGO (the update), 1 … 4 the compare channels. The timer runs once, the event comes at 40. */
static int src, ccm = 7, cce = 1, moe = 0x8000;
static void hk_tim(void) {
	TIM_TypeDef *t = src < 5 ? TIM1 : TIM2;
	int s = src % 5;
	timers_reset();
	defaults();
	c.arr = s ? 300 : 40; c.ctlr1 = TIM_OPM | TIM_ARPE;
	if (s == 0) c.ctlr2 = 0x20;
	c.m1 = c.m2 = 0;
	if (s) {
		(&c.c1)[s - 1] = 40;
		uint16_t m = (uint16_t)(ccm << 4) << ((s - 1) & 1 ? 8 : 0);
		if (s < 3) c.m1 = m; else c.m2 = m;
		c.ccer = (uint16_t)(cce << 4 * (s - 1));
	}
	if (t == TIM1) c.bdtr = (uint16_t)moe;
	load_t(t);
}
static void hk_cap(void) { timers_reset(); TIM2->CHCTLR1 = 1; TIM2->CCER = (uint16_t)cce; TIM2->CTLR1 = 1; }
static uint32_t cen(void) { return src < 5 ? TR_(T1, CTLR1, 1 | TIM_OPM) : TR_(T2, CTLR1, 1 | TIM_OPM); }
static int fired(int inj) { Q(I_(WT, V), I_(WT, 500)); q_[0] = cen(); return when(inj ? 8 : 16, 0, 30) >= 0; }
static void hk_pin(void) { AFIO->PCFR1 = isq_; }
static const uint8_t tp_[2] = { PD_(3), PA_(2) };

static void group_e(void) {
	sync(DIV4);
	a.sq = "1"; a.jsq = "1"; a.c1 = 0; hook = hk_tim;
	/* each source (TIM1 TRGO CC1 … CC4, TIM2 the same) against each selection */
	for (int inj = 0; inj < 2; inj++) for (int e = 0; e < 8; e++) {
		if (inj && e == 6) continue; /* PD1, see below */
		id(nm(inj ? "trig.inj." : "trig.reg.", e)); a.on = 1 | (inj ? JETR_ | (uint32_t)e << 12 : ETR_ | (uint32_t)e << 17);
		for (src = 0; src < 10; src++) C(fired(inj) ? '1' : '0');
		E();
	}
	/* without EXTTRIG; the mode of the channel and CCxE: frozen, active, inactive, toggle, forced, PWM 1, PWM 2 */
	src = 1; a.on = 1 | 1 << 17; id("trig.no-exttrig"); C(fired(0) ? '1' : '0'); E();
	a.on = 1 | ETR_ | 1 << 17; id("trig.modes"); for (cce = 0; cce < 2; cce++) { for (ccm = 0; ccm < 8; ccm++) C(fired(0) ? '1' : '0'); C(' '); } ccm = 7; cce = 1; E();
	id("trig.modes-times"); for (ccm = 0; ccm < 8; ccm++) { Q(I_(WT, 0)); q_[0] = cen(); D(when(16, 0, 600)); C(' '); } E();
	/* the other polarity, the main output off, the opposite output of TIM1 alone */
	id("trig.output-times"); for (int k = 0; k < 8; k++) { static const struct { uint8_t m, e; uint16_t b; } o[] = { { 6, 3, 0x8000 }, { 7, 3, 0x8000 }, { 7, 1, 0 }, { 6, 1, 0 }, { 7, 4, 0x8000 }, { 6, 4, 0x8000 }, { 7, 5, 0x8000 }, { 6, 4, 0 } };
		ccm = o[k].m; cce = o[k].e; moe = o[k].b; Q(I_(WT, 0)); q_[0] = cen(); D(when(16, 0, 600)); C(' '); } ccm = 7; cce = 1; moe = 0x8000; E();
	/* TIM2 CH1 as an input, the edges from PD4: rising, falling, CC1G */
	hook = hk_cap; a.on = 1 | ETR_ | 4 << 17; id("trig.capture");
	for (int k = 0; k < 4; k++) { cce = k & 2 ? 3 : 1; a.lv = k & 1 ? 0 : 0x80; Q(I_(PIN, V), I_(WT, 0)); q_v(PD_(4) << 1 | (k & 1)); D(when(16, 0, 200)); C(' '); }
	cce = 1; a.lv = 0; Q(TR_(T2, SWEVGR, 2)); D(when(16, 0, 200)); cce = 0; Q(I_(PIN, PD_(4) << 1 | 1)); C(' '); D(when(16, 0, 200)); E(); cce = 1; hook = hk_tim;
	/* from the start of the counter to STRT and EOC, for every phase of ADCCLK; the same for TIM2 and the update */
	for (int p = 0; p < 2; p++) {
		a.on = ON2; hook = 0; sync(p ? DIV2 : DIV8); hook = hk_tim;
		for (int k = 0; k < 4; k++) {
			static const uint8_t ss[] = { 1, 0, 6, 8 }, es[] = { 1, 0, 4, 2 }; src = ss[k];
			a.on = 1 | (k == 3 ? JETR_ | 2 << 12 : ETR_ | (uint32_t)es[k] << 17);
			id(nm(nm("trig.time.", div_()), k)); for (off = 0; off < div_(); off++) { Q(I_(WT, 0)); q_[0] = cen(); D(when(k == 3 ? 8 : 16, 0, 600)); C('/'); D(when(2, 0, 600)); C(' '); } off = 0; E();
		}
	}
	/* DLYR: the time of EOC for the delay, for the group it belongs to */
	a.on = ON2; hook = 0; sync(DIV8); hook = hk_tim;
	static const uint16_t dl[] = { 0, 1, 2, 3, 10, 100, 511 };
	for (int inj = 0; inj < 2; inj++) for (int sr = 0; sr < 2; sr++) {
		src = inj ? 8 : 1; a.on = 1 | (inj ? JETR_ | 2 << 12 : ETR_ | 1 << 17);
		id(nm(nm("delay.", inj), sr)); for (int i = 0; i < 7; i++) { Q(I_(DLR, V), I_(WT, 0)); q_v(dl[i] | sr << 9); q_[1] = cen(); D(when(2, 0, 5000)); C(' '); } E();
	}
	src = 1; a.on = 1 | ETR_ | 1 << 17; Q(I_(DLR, 10), I_(WT, 0)); q_[1] = cen(); chg("delay.sr", &AD->STATR, 0, 0x1f, 0, 600);
	/* software starts: regular, injected, ADON, each with the delay of the regular and of the injected group */
	a.on = ON2; hook = 0; id("delay.software");
	for (int sr = 0; sr < 2; sr++) for (int k = 0; k < 3; k++) { Q(I_(DLR, 10), I_(CT2, GO_)); q_[0] = I_(DLR, 10 | sr << 9); if (k) q_[1] = I_(CT2, k == 1 ? JGO_ : ON2); D(when(2, 0, 1000)); C(' '); } E();
	/* a pin: PD3 and PA2, falling and rising, both values of the remapping bits; without any EXTI line. PD1 (SWIO, injected without the remapping) moves with the
	 * output of the probe, so this case is not printed. The second digit: one more conversion 400 cycles later (a level instead of an edge)? */
	hook = hk_pin;
	for (int inj = 0; inj < 2; inj++) for (int m = 0; m < 4; m++) {
		if (inj && !(m & 1)) continue;
		isq_ = (uint32_t)m << 17; a.on = 1 | (inj ? JETR_ | 6 << 12 : ETR_ | 6 << 17);
		id(nm(nm("pin.", inj), m));
		for (int p = 0; p < 2; p++) for (int l = 0; l < 2; l++) {
			a.lv = l ? 0 : 0x11; Q(I_(PIN, V), I_(WT, 100)); q_v((uint32_t)tp_[p] << 1 | l); C(when(inj ? 8 : 16, 0, 1) < 0 ? '0' : '1');
			q_[2] = I_(WT, 400); q_[3] = I_(STA, 0); q_[4] = END_; C(when(inj ? 8 : 16, 0, 100) < 0 ? '0' : '1'); C(' ');
		}
		E();
	}
	/* PC2 is reserved for the wires between two boards: only a weak pull moves it, so only whether it starts a conversion */
	a.on = 1 | ETR_ | 6 << 17; id("pin.pc2");
	for (int m = 0; m < 2; m++) for (int l = 0; l < 2; l++) { isq_ = (uint32_t)m << 18; set(PC_(2), !l); pin(PC_(2), PULL_); Q(I_(PIN, V), I_(WT, 1000)); q_v((uint32_t)PC_(2) << 1 | l); C(when(16, 0, 1) < 0 ? '0' : '1'); }
	E(); pin(PC_(2), FLOAT_);
	/* an edge in a conversion and behind it: how many conversions come */
	isq_ = 0; a.lv = 0; Q(I_(WT, 10)); one(0);
	for (int w = 30; w < 100; w += 60) { Q(P_(PD_(3), 1), I_(WT, 10), P_(PD_(3), 0), I_(WT, V), P_(PD_(3), 1), I_(WT, 400)); q_v(w); a.dma = 5; a.c2 = DMA_; one(0); id(nm("pin.again.", w)); D(5 - (int)DMA1_Channel1->CNTR); E(); } a.dma = 0; a.c2 = 0;
	/* from the rising edge to STRT and EOC for every phase; the shortest pulse that counts; modes of the pin */
	for (int inj = 0; inj < 2; inj++) {
		hook = 0; a.on = ON2; sync(DIV8); hook = hk_pin;
		a.lv = 0; isq_ = inj ? 1u << 17 : 0; a.on = 1 | (inj ? JETR_ | 6 << 12 : ETR_ | 6 << 17);
		Q(I_(PIN, V)); q_v((uint32_t)tp_[inj] << 1 | 1);
		id(nm("pin.time.", inj)); for (off = 0; off < 8; off++) { D(when(inj ? 8 : 16, 0, 100)); C('/'); D(when(2, 0, 300)); C(' '); } off = 0; E();
		id(nm("pin.pulse.", inj));
		for (int w = 0; w < 5; w++) { Q(I_(PIN, 0), I_(WT, V), I_(PIN, 0), I_(WT, 100)); q_v(w); q_[0] = I_(PIN, (uint32_t)tp_[inj] << 1 | 1); q_[2] = I_(PIN, (uint32_t)tp_[inj] << 1); C(when(inj ? 8 : 16, 0, 1) < 0 ? '0' : '1'); }
		E();
	}
	/* a second edge while the delay of 10 cycles of ADCCLK runs: two conversions, one, the delay anew? */
	a.on = 1 | ETR_ | 6 << 17; isq_ = 0; a.lv = 0;
	Q(I_(DLR, 10), P_(PD_(3), 1), I_(WT, 10), P_(PD_(3), 0), I_(WT, 10), P_(PD_(3), 1)); times("delay.again", 2, 3, 800);
	Q(I_(DLR, 10), P_(PD_(3), 1), I_(WT, 10), P_(PD_(3), 0), I_(WT, 10)); times("delay.once", 2, 3, 800);
	/* the trigger as the enable comes: the input is high already */
	a.on = ON2; hook = hk_pin; a.lv = 0x10; Q(I_(CT2, 1 | ETR_ | 6 << 17), I_(WT, 0)); id("pin.high-enable"); D(when(16, 0, 200)); a.lv = 0; C(' '); D(when(16, 0, 200)); E();
	a.lv = 0; a.on = ON2; hook = 0; AFIO->PCFR1 = 0;
	a.sq = "0"; a.jsq = "";
}

// ------------------------------------------------------------------------------------------------ F: interrupts, DMA, watchdog
static volatile uint16_t n_irq, sr_irq;
static volatile uint32_t t_irq;
void ADC1_IRQHandler(void) __attribute__((interrupt));
void ADC1_IRQHandler(void) { uint32_t t = SysTick->CNT; if (!n_irq) t_irq = t; sr_irq = AD->STATR; if (++n_irq >= 3) AD->CTLR1 &= ~0xe0; }
static void hk_htr(void) { AD->WDHTR = 5; }
static void group_f(void) {
	sync(DIV4);
	a.sq = "0"; a.jsq = "1"; a.lv = 0xff; a.smp = 2;
	NVIC_EnableIRQ(ADC_IRQn); hook = hk_htr;
	/* enabled EOCIE, AWDIE, JEOCIE against a regular and an injected conversion, both outside of the thresholds: entries (3: again and again) and STATR */
	for (int g = 0; g < 3; g++) {
		id(g == 0 ? "irq.regular" : g == 1 ? "irq.injected" : "irq.regular-dma");
		a.dma = g == 2; a.c2 = g == 2 ? DMA_ : 0;
		for (int e = 1; e < 8; e <<= 1) {
			a.c1 = (uint32_t)e << 5 | 0xc00000; n_irq = sr_irq = 0; Q(I_(CT2, V), I_(WT, 1000)); q_v((g == 1 ? JGO_ : GO_) | a.c2); one(0); Delay_Us(20);
			D(n_irq); C('/'); H(sr_irq); C(' ');
		}
		E();
	}
	a.dma = 0; a.c2 = 0; hook = 0;
	/* from the start to the handler: EOC comes after 110 cycles; the rest belongs to the CPU and to the place of the handler in the flash */
	a.c1 = 0x20; Q(I_(STK, 0), I_(CT2, GO_), I_(WT, 1000)); n_irq = 0; one(0); Delay_Us(20); id("val.irq.latency"); D((int)(t_irq - r[0])); E();
	a.c1 = 0;
	NVIC_DisableIRQ(ADC_IRQn);
	/* DMA: how long EOC lasts; the widths of the peripheral side */
	a.dma = 4; a.c2 = DMA_; a.smp = 0; Q(I_(CT2, GO_ | DMA_)); scan_step = 1; chg("dma.sr", &AD->STATR, 0, 0x1f, 50, 80); scan_step = 4;
	a.smp = 2; Q(I_(CT2, GO_ | DMA_), I_(WT, 400));
	id("dma.width"); for (int w = 0; w < 3; w++) { q_start(); DMA1_Channel1->CFGR &= ~1; DMA1_Channel1->CFGR = DMA_CFGR1_MINC | (uint32_t)w << 8 | 2u << 10 | 1; a_run(); H(d_[0]); C('.'); H(d_[1]); C('/'); H(AD->STATR); C(' '); } E();
	a.dma = 0; a.c2 = 0;
	/* the watchdog: thresholds around the codes 1023 and 0 */
	a.smp = 2; a.jsq = "0";
	static const uint16_t hi[] = { 0x3ff, 0x3fe, 0x3ff, 0x3fe }, lo[] = { 0x3ff, 0x3ff, 0, 0 };
	hook = cal_bad;
	for (int inj = 0; inj < 2; inj++) {
		id(nm("awd.high.", inj)); a.lv = 1; a.c1 = inj ? 0x400000 : 0x800000;
		for (int i = 0; i < 4; i++) { Q(I_(HTR, V), I_(LTR, 0), I_(CT2, GO_), I_(WT, 400), I_(RD, 0)); q_v(hi[i]); q_[1] = I_(LTR, lo[i]); q_[2] = I_(CT2, inj ? JGO_ : GO_); H(one(0)); C(' '); } E();
		id(nm("awd.low.", inj)); a.lv = 0;
		for (int i = 0; i < 3; i++) { Q(I_(HTR, 0x3ff), I_(LTR, V), I_(CT2, GO_), I_(WT, 400), I_(RD, 0)); q_v(i); q_[2] = I_(CT2, inj ? JGO_ : GO_); H(one(0)); C(' '); } E();
	}
	/* which value is compared: Vcal 2/4 gives 512 and 409 behind the bad calibration, the limit lies between; IOFR1; left alignment */
	a.sq = "9"; a.jsq = "9"; a.c1 = 0xc00000;
	id("awd.value");
	Q(I_(HTR, 460), I_(CT2, GO_), I_(WT, 400), I_(RD, 0)); H(one(0)); C(' ');
	Q(I_(HTR, 460), I_(CT2, JGO_), I_(WT, 400), I_(RD, 0)); H(one(0)); C(' ');
	hook = 0; H(one(0)); C(' ');
	Q(I_(HTR, 460), I_(IO1, 200), I_(CT2, JGO_), I_(WT, 400), I_(RD, 0)); H(one(0)); C(' ');
	Q(I_(HTR, 560), I_(LTR, 460), I_(CT2, GO_ | ALIGN_), I_(WT, 400), I_(RD, 0)); H(one(0)); E();
	/* single channel; enables */
	a.sq = "0"; a.jsq = "0"; a.lv = 1;
	id("awd.single"); for (int i = 0; i < 6; i++) { static const uint32_t cc[] = { 0x800200, 0x800201, 0x400200, 0x400201, 0xc00000, 0 }; for (int inj = 0; inj < 2; inj++) { a.c1 = cc[i]; Q(I_(HTR, 5), I_(CT2, GO_), I_(WT, 400), I_(RD, 0)); if (inj) q_[1] = I_(CT2, JGO_); C(one(0) & 1 ? '1' : '0'); } C(' '); } E();
	/* does the flag stay? a conversion outside, then: inside, injected inside (not guarded, guarded), another channel */
	a.sq = "0"; a.jsq = "1"; a.lv = 1; a.smp = 2; id("awd.sticky");
	for (int i = 0; i < 4; i++) {
		a.c1 = i == 2 ? 0xc00000 : i == 3 ? 0x800200 : 0x800000;
		Q(I_(HTR, 5), I_(CT2, GO_), I_(WT, 400), I_(RD, 0), I_(RQ3, 1), I_(CT2, GO_), I_(WT, 400), I_(RD, 0)); if (i == 1 || i == 2) q_[5] = I_(CT2, JGO_);
		one(0); H(r[0] & 1); C('/'); H(r[1] & 1); C(' ');
	}
	E();
	/* when the flag comes; a threshold changed in the conversion */
	a.smp = 0; a.c1 = 0x800000; a.jsq = "";
	sync(DIV8);
	Q(I_(HTR, 5), I_(CT2, GO_)); chg("awd.sr", &AD->STATR, 0, 0x1f, 0, 200);
	id("awd.threshold-late"); for (int w = 4; w < 124; w += 8) { Q(I_(CT2, GO_), I_(WT, V), I_(HTR, 5), I_(WT, 300), I_(RD, 0)); q_v(w); H(one(0) & 1); } C(' ');
	for (int w = 4; w < 124; w += 8) { Q(I_(HTR, 5), I_(CT2, GO_), I_(WT, V), I_(HTR, 0x3ff), I_(WT, 300), I_(RD, 0)); q_v(w); H(one(0) & 1); } E();
	/* does the interrupt of the watchdog end a scan? (TRM: AWDIE) */
	sync(DIV4); a.lv = 2; a.sq = "0123"; a.dma = 10; a.c2 = DMA_; a.smp = 2;
	for (int i = 0; i < 2; i++) { a.c1 = SCAN_ | 0x800000 | (i ? 0x40 : 0); Q(I_(HTR, 5), I_(CT2, GO_ | DMA_), I_(WT, 1000)); one(0); id(nm("awd.scan.", i)); D(10 - (int)DMA1_Channel1->CNTR); C(' '); H(AD->STATR); E(); }
	a.dma = 0; a.c1 = a.c2 = 0; a.lv = 0; a.sq = "0"; a.smp = 0;
}

// ------------------------------------------------------------------------------------------------ H: the operational amplifier as a comparator
static int opa_in7(void) { a.sq = "7"; a.smp = 7; Q(I_(CT2, GO_), I_(WT, 4000), I_(RD, 19)); return (int)one(0); }
static void group_h(void) {
	sync(DIV8);
	/* PD4 is only an input here: the amplifier drives it. + PA2, - PA1 (NSEL 0) or PD0 (NSEL 1). For each combination of the levels +, PA1, PD0 */
	pin(PD_(0), OUT_);
	static const uint8_t md[] = { 0, FLOAT_, PULL_, AF_ };
	for (int ns = 0; ns < 2; ns++) {
		EXTEN->EXTEN_CTR = (EXTEN->EXTEN_CTR & ~(7u << 16)) | 1u << 16 | (uint32_t)ns << 17;
		for (int m = 0; m < (ns ? 1 : 4); m++) {
			if (md[m] == AF_) RCC->APB1PCENR &= ~RCC_APB1Periph_TIM2; /* nobody drives the alternate function */
			pin(PD_(4), md[m]);
			id(nm(nm("opa.adc.", ns), m)); char b[9]; b[8] = 0;
			for (int i = 0; i < 8; i++) {
				if ((i & 1) == (ns ? i >> 2 & 1 : i >> 1 & 1)) { C('='); b[i] = '='; continue; } /* equal inputs: the offset of the chip decides */
				a.lv = (uint8_t)(i & 3); set(PD_(0), i >> 2 & 1); levels_(a.lv); Delay_Us(20);
				C(cls((uint32_t)opa_in7())); b[i] = (char)('0' + get(PD_(4)));
			}
			C(' '); S(b); E();
		}
	}
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	EXTEN->EXTEN_CTR = (EXTEN->EXTEN_CTR & ~(7u << 16)) | 1u << 16;
	id("val.opa.equal"); for (int i = 0; i < 2; i++) { a.lv = i ? 3 : 0; levels_(a.lv); Delay_Us(20); D(opa_in7()); C(' '); } E();
	/* TIM2 CH1 and TIM1 ETR on PD4: does a timer count the edges of the output? TIM2 in the external clock mode 1 from TI1FP1 */
	for (int m = 0; m < 2; m++) {
		pin(PD_(4), m ? FLOAT_ : 0); timers_reset(); TIM2->CHCTLR1 = 1; TIM2->CCER = 1; TIM2->SMCFGR = 5 << 4 | 7; TIM2->CTLR1 = 1;
		for (int i = 0; i < 5; i++) { GPIOA->BSHR = 0x20004; Delay_Us(10); GPIOA->BSHR = 0x40002; Delay_Us(10); }
		id(nm("opa.tim2.", m)); D((int)TIM2->CNT); E();
	}
	timers_reset();
	/* the delay of the comparator in cycles, from the edge of + to INDR: depends on the chip */
	for (int l = 0; l < 2; l++) {
		pin(PD_(4), FLOAT_); a.lv = l ? 2 : 1; hook = 0;
		if (l) Q(P_(PA_(2), 1), P_(PA_(1), 0)); else Q(P_(PA_(1), 1), P_(PA_(2), 0));
		id(nm("val.opa.delay.", l)); D(first(&GPIOD->INDR, 0x10, l ? 0x10 : 0, 0, 400)); E();
	}
	/* off: the pin belongs to the GPIO again */
	EXTEN->EXTEN_CTR &= ~(7u << 16);
	id("opa.off"); for (int i = 0; i < 2; i++) { set(PD_(4), i); pin(PD_(4), PULL_); Delay_Us(20); a.lv = i ? 0x80 : 0; C(cls((uint32_t)opa_in7())); } E();
}

int main(void) {
	a_start();
	group_d();
	group_e();
	group_f();
	pin(PD_(4), FLOAT_);
	group_h();
	pins_off();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
