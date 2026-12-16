// What the ADC does on the CH32V003, first part (docs/PRUZKUM-PERIFERII.md 3, groups A, B, C, G): registers and flags, the time of a conversion to the cycle, the
// regular group, values. Assumption A-024.
//   ADCPROBE <case> <values>
// A trace prints cycle=value, the cycles counted from the end of the last step of the case; every sequence begins at the same phase of ADCCLK (sync), the one
// with the shortest way to EOC. The lines `val…` are raw codes, which differ between boards and runs.
#include "../probe_common/adc.h"

#define RDAT 19 /* the numbers of registers for RD */
#define DIV2 0
#define DIV4 8
#define DIV8 24

// ------------------------------------------------------------------------------------------------ A: registers
static void regs(const char *n) { id(n); for (int i = 0; i < 21; i++) { H(*areg(i)); C(' '); } E(); }
static void group_a(void) {
	a_reset();
	regs("regs.reset");
	id("regs.ones");
	for (int i = 0; i < 21; i++) { a_reset(); *areg(i) = i == 2 ? ~1u : ~0u; H(*areg(i)); C(' '); cont(); }
	E();
	id("regs.byte");
	static const uint8_t br[] = { 1, 4, 5, 9, 11, 14, 20 };
	for (int i = 0; i < 7; i++) {
		volatile uint32_t *w = areg(br[i]);
		volatile uint8_t *b = (volatile uint8_t *)w;
		a_reset();
		*(volatile uint16_t *)b = 0x3156; H(*w); C('/');
		b[0] = 0x78; H(*w); C('/');
		b[1] = 0x12; H(*w); C('/');
		b[2] = 0x15; H(*w); C('/');
		H(b[0]); C('/'); H(b[1]); C(' '); cont();
	}
	E();
	/* flags: what a write leaves. All five are set first: the watchdog with the upper threshold 0 and a high level, both groups */
	id("statr.write");
	static const uint8_t sv[] = { 0x1f, 0, 0x1e, 0x1d, 0x1b, 0x17, 0xf };
	a.lv = 1; a.c1 = 0xc00000; a.jsq = "0";
	for (int i = 0; i < 7; i++) {
		Q(I_(HTR, 0), I_(CT2, GO_), I_(WT, 400), I_(CT2, JGO_), I_(WT, 400), I_(RD, 0), I_(STA, V), I_(RD, 0)); q_v(sv[i]);
		one(0); H(r[0]); C('/'); H(r[1]); C(' ');
	}
	a_reset(); AD->STATR = ~0u; H(AD->STATR); E();
	a.c1 = 0; a.jsq = "";
	/* EOC: what clears it */
	Q(I_(CT2, GO_), I_(WT, 400));
	id("eoc.clear");
	for (int i = 0; i < 9; i++) {
		one(0);
		volatile uint32_t *w = i < 5 ? areg(RDAT) : i == 5 ? areg(15) : i == 6 ? areg(18) : i == 7 ? areg(0) : areg(20);
		H(AD->STATR); C('/');
		if (i == 1) (void)*(volatile uint16_t *)w; else if (i > 1 && i < 5) (void)((volatile uint8_t *)w)[i - 2]; else (void)*w;
		H(AD->STATR); C(' ');
	}
	E();
	/* and by the DMA; a write to RDATAR */
	a.dma = 1; a.c2 = DMA_; Q(I_(CT2, GO_ | DMA_), I_(WT, 400), I_(RD, 0)); show("eoc.dma", 1); a.dma = 0;
	Q(I_(CT2, GO_ | DMA_), I_(WT, 400), I_(RD, 0)); show("eoc.dma-no-channel", 1); a.c2 = 0;
	Q(I_(CT2, GO_), I_(WT, 400), I_(RDR, 0x155), I_(RD, 0), I_(RD, RDAT)); show("rdatar.write", 2);
	/* without the clock: read, write; a conversion that stands still meanwhile */
	a_reset(); AD->SAMPTR2 = 0x1234; AD->WDLTR = 0x55; (void)AD->WDLTR;
	RCC->APB2PCENR &= ~RCC_APB2Periph_ADC1;
	id("clock-off"); H(AD->SAMPTR2); C(' '); H(AD->STATR); C(' '); AD->SAMPTR2 = 0x777; H(AD->SAMPTR2); C(' ');
	RCC->APB2PCENR |= RCC_APB2Periph_ADC1;
	H(AD->SAMPTR2); C(' ');
	sync(31); a.smp = 7; Q(I_(CT2, GO_)); one(0);
	RCC->APB2PCENR &= ~RCC_APB2Periph_ADC1; Delay_Us(1500); RCC->APB2PCENR |= RCC_APB2Periph_ADC1;
	H(AD->STATR); C(' '); Delay_Us(1500); H(AD->STATR); E();
	/* the reset of the peripheral in a conversion */
	id("reset-in-conversion"); one(0); Delay_Us(20); H(AD->STATR); C(' '); a_reset(); H(AD->STATR); C(' '); H(AD->CTLR2); C(' '); Delay_Us(1500); H(AD->STATR); E();
	a.smp = 0;
	/* SWSTART and JSWSTART read back, the start flags */
	sync(DIV8);
	Q(I_(CT2, GO_)); chg("start.c2", &AD->CTLR2, 0, ~0u, 0, 300); t_sr("start.sr", 300);
	Q(I_(CT2, GO_), I_(WT, 38), I_(CT2, GO_)); chg("start.c2-lost", &AD->CTLR2, 0, ~0u, 0, 300);
	a.jsq = "0"; Q(I_(CT2, JGO_)); chg("start.c2-injected", &AD->CTLR2, 0, ~0u, 0, 300); t_sr("start.sr-injected", 300); a.jsq = "";
	Q(I_(CT2, ON2)); t_sr("start.sr-adon", 300);
	Q(I_(CT2, 0x410001)); chg("start.c2-extsel0", &AD->CTLR2, 0, ~0u, 0, 300); t_sr("start.sr-extsel0", 300);
	Q(I_(CT2, GO_), I_(WT, 400), I_(STA, 0), I_(CT2, GO_), I_(WT, 400), I_(STA, 0xd), I_(CT2, GO_)); t_sr("start.sr-again", 300);
	/* the ADC switched off in a conversion */
	Q(I_(CT2, GO_), I_(WT, 60), I_(CT2, 0)); t_sr("off.sr", 300);
	Q(I_(CT2, GO_), I_(WT, 60), I_(CT2, 0), I_(WT, 10), I_(CT2, ON2)); t_sr("off-on.sr", 300);
	Q(I_(CT2, GO_), I_(WT, 400), I_(RD, RDAT), I_(CT2, 0), I_(RD, 0), I_(RD, RDAT)); a.lv = 1; one(0); id("off.rdatar"); C(cls(r[0])); C(' '); H(r[1]); C(' '); C(cls(r[2])); E(); a.lv = 0;
	Q(I_(CT2, 0), I_(WT, 10), I_(CT2, GO_), I_(WT, 400), I_(RD, 0), I_(RD, 2)); show("start.with-adon", 2);
	Q(I_(CT2, 0), I_(WT, 10), I_(CT2, GO_ & ~1), I_(RD, 2), I_(WT, 400), I_(CT2, ON2), I_(WT, 400), I_(RD, 0)); show("start.before-adon", 2);
}

// ------------------------------------------------------------------------------------------------ B: time
static void group_b(void) {
	static const uint8_t ps[] = { DIV2, DIV4, 16, DIV8 };
	for (int i = 0; i < 4; i++) {
		sync(ps[i]);
		Q(I_(CT2, GO_));
		id(nm("time.phase.", div_())); for (off = 0; off < div_(); off++) { D(when(2, 0, 200)); C(' '); } E(); off = 0;
		id(nm("time.smp.", div_())); for (int s = 0; s < 8; s++) { a.smp = (uint8_t)s; D(when(2, 0, 4000)); C(' '); } E(); a.smp = 0;
		id(nm("time.data.", div_())); a.lv = 1; D(first(&AD->RDATAR, 0x200, 0x200, 0, 200)); a.lv = 0; E();
	}
	/* all codes of ADCPRE: from the start to EOC, the phase is not set (over 32 a conversion is long enough to see the divider) */
	id("time.adcpre");
	Q(I_(CT2, GO_)); a.smp = 3;
	for (int p = 0; p < 32; p++) { sync(p); a.smp = 3; D(when(2, 0, 8000)); C(' '); cont(); }
	E(); a.smp = 0;
	/* ADCPRE changed in a conversion of 42 cycles (sampling time 30) at w: the whole time. The next phase is not known, so one run and only within a tolerance */
	for (int d = 0; d < 2; d++) {
		id(nm("val.adcpre-late.", d));
		for (int w = 10; w < 330; w += 40) {
			sync(d ? DIV2 : DIV8); a.smp = 3; if (d && w > 70) break;
			Q(I_(STK, 0), I_(CT2, GO_), I_(WT, V), I_(PRE, 0), I_(POL, 2), I_(STK, 0)); q_v(w); if (d) q_[3] = I_(PRE, DIV8);
			one(0); D((int)(r[1] - r[0])); C(' ');
		}
		E();
	}
	a.smp = 0;
	/* the edge of a pin around the end of sampling: to 0 (the sampling capacitor follows fast), the first edge that comes too late */
	for (int i = 0; i < 4; i += 3) {
		sync(ps[i]); a.lv = 1;
		id(nm("sample.fall.", div_()));
		for (int s = 0; s < 4; s++) {
			a.smp = (uint8_t)s;
			Q(I_(CT2, GO_), I_(WT, V), I_(PIN, PA_(2) << 1), I_(WT, 400), I_(RD, RDAT));
			int lo = 0, hi = 60 * div_(); while (lo < hi) { int m = (lo + hi) / 2; q_v(m); if (one(0) > 512) hi = m; else lo = m + 1; }
			D(lo); C(' ');
		}
		E(); a.lv = 0;
		id(nm("val.sample.rise.", div_()));
		a.smp = 1;
		for (int w = i ? 10 * div_() - 26 : 0; w < 10 * div_() + 2; w++) { Q(I_(CT2, GO_), I_(WT, V), I_(PIN, PA_(2) << 1 | 1), I_(WT, 400), I_(RD, RDAT)); q_v(w); D(one(0)); C(' '); }
		E();
	}
	a.smp = 0;
	/* the start right behind ADON */
	sync(DIV4);
	a.lv = 1;
	id("tstab");
	for (int w = 0; w < 360; w += 48) { Q(I_(CT2, 0), I_(WT, 400), I_(CT2, ON2), I_(WT, V), I_(CT2, GO_)); q_v(w); D(when(2, 0, 800)); C(' '); } E();
	id("val.tstab"); sync(DIV4); a.lv = 1;
	for (int w = 0; w < 360; w += 24) { Q(I_(CT2, 0), I_(WT, 400), I_(CT2, ON2), I_(WT, V), I_(CT2, GO_), I_(WT, 800), I_(RD, RDAT)); q_v(w); D(one(0)); C(' '); } E();
	a.lv = 0;
	/* more conversions behind each other */
	for (int i = 0; i < 4; i += 3) {
		sync(ps[i]);
		a.sq = "0"; a.c2 = CONT_; Q(I_(CT2, GO_ | CONT_)); times(nm("cont.", div_()), 2, 5, 1000); a.c2 = 0;
		a.sq = "0123"; a.c1 = SCAN_; Q(I_(CT2, GO_)); times(nm("scan.", div_()), 2, 5, 1000); a.sq = "0"; a.c1 = 0;
	}
	/* calibration: the end of RSTCAL and CAL; CAL alone, behind RSTCAL, both at once */
	for (int i = 0; i < 4; i++) {
		sync(ps[i]);
		id(nm("cal.", div_()));
		Q(I_(CT2, ON2 | 8)); D(first(&AD->CTLR2, 8, 0, 0, 2000)); C(' ');
		Q(I_(CT2, ON2 | 4)); D(first(&AD->CTLR2, 4, 0, 0, 2000)); C(' ');
		Q(I_(CT2, ON2 | 8), I_(WT, 46), I_(CT2, ON2 | 4)); D(first(&AD->CTLR2, 4, 0, 0, 2000)); C(' ');
		Q(I_(CT2, ON2 | 12)); D(first(&AD->CTLR2, 8, 0, 0, 2000)); C(' '); D(first(&AD->CTLR2, 4, 0, 0, 2000));
		E();
	}
	id("cal.smp"); for (int s = 0; s < 8; s += 3) { a.smp = (uint8_t)s; Q(I_(CT2, ON2 | 4)); D(first(&AD->CTLR2, 4, 0, 0, 5000)); C(' '); } E(); a.smp = 0;
	Q(I_(CT2, ON2 | 4)); t_sr("cal.sr", 300); a.cv = 2; chg("cal.data", &AD->RDATAR, 9, 1, 0, 300); a.cv = 1;
	Q(I_(CT2, GO_), I_(WT, V), I_(CT2, ON2 | 4));
	for (int w = 38; w < 80; w += 40) { q_v(w); chg(nm("cal.in-conversion.c2.", w), &AD->CTLR2, 0, 12, 0, 300); t_sr(nm("cal.in-conversion.sr.", w), 300); }
	Q(I_(CT2, GO_), I_(WT, 38), I_(CT2, ON2 | 8)); t_sr("cal.rstcal-in-conversion", 300);
	Q(I_(CT2, ON2 | 4), I_(WT, V), I_(CT2, GO_));
	for (int w = 38; w < 180; w += 100) { q_v(w); chg(nm("cal.start-in-cal.c2.", w), &AD->CTLR2, 0, 12, 0, 500); t_sr(nm("cal.start-in-cal.sr.", w), 500); }
	Q(I_(CT2, 0), I_(WT, 20), I_(CT2, 4), I_(RD, 2), I_(CT2, 8), I_(RD, 2), I_(WT, 1000), I_(RD, 2)); show("cal.off", 3);
}

// ------------------------------------------------------------------------------------------------ C: the regular group
static void group_c(void) {
	sync(DIV4);
	a.c2 = DMA_; a.dma = 20;
#define G (GO_ | DMA_)
	/* SCAN, length */
	a.sq = "0123478901234789"; a.c1 = SCAN_; a.smp = 2; Q(I_(CT2, G), I_(WT, 4000)); ids("order.scan", 18, 0);
	a.c1 = 0; ids("order.no-scan", 4, 0);
	a.sq = "0123"; a.c2 = 0; a.dma = 0; Q(I_(CT2, GO_)); times("eoc.no-scan", 2, 3, 1000); a.c2 = DMA_; a.dma = 20;
	/* discontinuous mode: TRM 9.2.4 with eight channels, three at a time; a start more than needed */
	a.sq = "01234701"; a.c1 = SCAN_ | DISC_ | DN(2);
	for (int n = 1; n < 5; n++) {
		Q(I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400)); q_[2 * n] = END_; nq_ = 2 * n;
		ids(nm("disc.", n), 14, 0);
	}
	a.dma = 0; a.c2 = 0; Q(I_(CT2, GO_)); times("disc.eoc.1", 2, 5, 1000);
	Q(I_(CT2, GO_), I_(WT, 400), I_(CT2, GO_), I_(WT, 400), I_(STA, 0), I_(CT2, GO_)); times("disc.eoc.3", 2, 5, 1000);
	a.c2 = DMA_; a.dma = 20;
	a.c1 = DISC_ | DN(2); Q(I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400)); ids("disc.no-scan", 14, 0);
	a.c1 = SCAN_ | DISC_ | DN(2); a.c2 = DMA_ | CONT_; Q(I_(CT2, G | CONT_), I_(WT, 2000), I_(CT2, ON2 | DMA_), I_(WT, 400)); ids("disc.cont", 20, 0); a.c2 = DMA_;
	a.c1 = SCAN_ | DISC_; Q(I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400), I_(CT2, G), I_(WT, 400)); ids("disc.one", 6, 0);
	/* a start in a conversion (it takes 104 cycles, the next start is possible then): which channels come */
	for (int m = 0; m < 2; m++) for (int k = 0; k < 2; k++) for (int w = 30; w < 250; w += 100) {
		a.sq = m ? "0" : "0123"; a.c1 = m ? 0 : SCAN_;
		Q(I_(CT2, G), I_(WT, V), I_(CT2, G), I_(WT, 1000)); if (k) q_[2] = I_(CT2, ON2 | DMA_);
		q_v(w); ids(nm(nm(k ? "again.adon." : "again.sw.", m), w), 10, 0);
	}
	a.c2 = 0; a.dma = 0; a.smp = 0; a.sq = "0"; a.c1 = 0;
	/* the last start that is lost, and EOC of the second conversion */
	sync(DIV8);
	for (int k = 0; k < 2; k++) {
		id(k ? "again.last.adon" : "again.last.sw");
		for (int w = 98; w < 130; w += 2) { Q(I_(CT2, GO_), I_(WT, V), I_(CT2, GO_), I_(WT, 60), I_(STA, 0)); if (k) q_[2] = I_(CT2, ON2); q_v(w); int t = when(2, 0, 400); D(t < 0 ? -1 : w + 64 + t); C(' '); }
		E();
	}
	/* which start bits work: EXTSEL, EXTTRIG */
	a.sq = "0"; a.c1 = 0;
	id("start.extsel");
	for (int e = 0; e < 8; e++) for (int t = 0; t < 2; t++) {
		uint32_t c = 1 | (uint32_t)e << 17 | (t ? ETR_ : 0);
		for (int k = 0; k < 2; k++) { Q(I_(CT2, 0), I_(WT, 2), I_(CT2, V), I_(WT, 400), I_(CT2, 0)); q_v(c); q_[4] = I_(CT2, k ? c : c | SW_); C(when(2, 0, 300) < 0 ? '0' : '1'); }
		C(' ');
	}
	E();
	/* sequence, sampling time and SCAN written in a conversion (0: pin 0 high, 1: pin 1 low) */
	static const struct { const char *n; uint32_t w; const char *sq; uint16_t c1; } md[] = {
		{ "mid.rsqr3", I_(RQ3, 1), "0", 0 }, { "mid.rsqr3-same", I_(RQ3, 0), "0", 0 }, { "mid.rsqr1", I_(RQ1, 0), "0", 0 }, { "mid.rsqr2", I_(RQ2, 5), "0", 0 }, { "mid.samptr2", I_(SM2, 2), "0", 0 }, { "mid.samptr1", I_(SM1, 2), "0", 0 },
		{ "mid.scan", I_(CT1, SCAN_), "0", 0 }, { "mid.isqr", I_(ISQ, 5), "0", 0 }, { "mid.wdhtr", I_(HTR, 5), "0", 0 }, { "mid.align", I_(CT2, ON2 | ALIGN_), "0", 0 }, { "mid.cont", I_(CT2, ON2 | CONT_), "0", 0 }, { "mid.extsel", I_(CT2, 0x7001), "0", 0 } };
	sync(DIV8); a.lv = 1;
	for (unsigned i = 0; i < sizeof(md) / sizeof(md[0]); i++) {
		a.sq = md[i].sq; a.c1 = md[i].c1;
		id(md[i].n);
		for (int w = 4; w < 130; w += w == 100 ? 24 : 12) {
			Q(I_(CT2, GO_), I_(WT, V), I_(WT, 0)); q_v(w); q_[2] = md[i].w;
			int k = when(2, 0, 400); D(k < 0 ? -1 : w + 2 + k); C('/');
			q_[3] = I_(WT, 400); q_[4] = I_(RD, RDAT); q_[5] = END_; uint32_t v = one(0); C(v > 0x3ff ? 'L' : cls(v)); C(' ');
		}
		E();
	}
	a.lv = 0;
	/* written in a scan: what comes then */
	sync(DIV4); a.c2 = DMA_; a.dma = 20; a.smp = 2;
	static const struct { const char *n; uint32_t w; uint16_t c1, c2; } ms[] = {
		{ "scan.rsqr3", I_(RQ3, 7 | 4 << 5 | 3 << 10 | 2 << 15), SCAN_, 0 }, { "scan.rsqr1", I_(RQ1, 1 << 20), SCAN_, 0 }, { "scan.rsqr1-longer", I_(RQ1, 5 << 20), SCAN_, 0 }, { "scan.scan-off", I_(CT1, 0), SCAN_, 0 },
		{ "scan.cont-off", I_(CT2, ON2 | DMA_), SCAN_, CONT_ }, { "single.cont-off", I_(CT2, ON2 | DMA_), 0, CONT_ }, { "cont.scan-off", I_(CT1, 0), SCAN_, CONT_ }, { "cont.scan-on", I_(CT1, SCAN_), 0, CONT_ } };
	for (unsigned i = 0; i < sizeof(ms) / sizeof(ms[0]); i++) for (int w = 30; w < 200; w += 100) {
		a.sq = "0123"; a.c1 = ms[i].c1; a.c2 = DMA_ | ms[i].c2;
		Q(I_(CT2, V), I_(WT, 0), I_(WT, 0), I_(WT, 500), I_(CT2, 0)); q_v(G | ms[i].c2); q_[1] = I_(WT, w); q_[2] = ms[i].w;
		ids(nm(cat(ms[i].n, "."), w), 12, 0);
	}
	/* a result that nobody reads */
	a.c1 = 0; a.c2 = 0; a.dma = 0; a.lv = 2; a.sq = "0";
	a.smp = 3; Q(I_(CT2, GO_), I_(WT, 400), I_(RQ3, 1), I_(CT2, GO_), I_(WT, 400), I_(RD, RDAT)); one(0); id("unread"); C(cls(r[0])); E();
	a.lv = 0;
}

// ------------------------------------------------------------------------------------------------ G: values
static int conv(void) { AD->CTLR2 = GO_; while (!(AD->STATR & 2)) {} return (int)AD->RDATAR; }
static void meas(const char *n, int ch, int cal) { /* min avg max of 256 conversions */
	static char s[2]; s[0] = (char)('0' + ch); a.sq = s;
	j_start();
	a_load();
	if (cal) { AD->CTLR2 |= 8; while (AD->CTLR2 & 8) {} AD->CTLR2 |= 4; while (AD->CTLR2 & 4) {} }
	int mn = 9999, mx = 0, sum = 0;
	for (int i = 0; i < 260; i++) { int v = conv(); if (i < 4) continue; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
	id(n); D(mn); C(' '); D((sum + 128) / 256); C(' '); D(mx); E();
}
static char cl1(int ch) { static char s[2]; s[0] = (char)('0' + ch); a.sq = s; Q(I_(CT2, GO_), I_(WT, 4000), I_(RD, RDAT)); return cls(one(0)); }
static void group_g(void) {
	static const uint8_t ps[] = { DIV8, DIV4, DIV2 };
	for (int p = 0; p < 3; p++) for (int cal = 0; cal < 2; cal++) {
		sync(ps[p]);
		a.smp = 7;
		for (int c = 0; c < 9; c++) if (c < 5 || c > 6) for (int l = 0; l < (c == 8 ? 1 : 2); l++) {
			if (c > 1 && c < 8 && (p || !cal)) continue;
			a.lv = l ? 0x9f : 0; meas(nm(nm(nm(nm("val.", div_() / 2), cal), c), l), c, cal);
		}
		for (int k = 0; k < 4; k++) { if (p && k % 3 == 0) continue; a.cv = (uint8_t)k; meas(nm(nm(nm("val.vcal.", div_() / 2), cal), k), 9, cal); a.cv = 1; }
	}
	/* what a calibration with the voltage CALVOL = k does to the next results: RDATAR behind it, 0, Vref, 2/4, 3/4, VDD */
	sync(DIV8); a.smp = 7; a.lv = 2; a.sq = "0";
	for (int k = 0; k < 7; k++) {
		a_load(); AD->CTLR1 = (uint32_t)(k & 3) << 25; Delay_Us(50);
		AD->CTLR2 |= 4; while (AD->CTLR2 & 4) {} int code = (int)AD->RDATAR;
		if (k == 4) AD->CTLR2 |= 8; /* does RSTCAL take it back, ADON off and on, a second calibration? */
		if (k == 5) { AD->CTLR1 = 0; AD->CTLR2 |= 4; while (AD->CTLR2 & 4) {} AD->CTLR2 = 0; Delay_Us(20); AD->CTLR2 = ON2; Delay_Us(20); }
		if (k == 6) { AD->CTLR1 = 0; AD->CTLR2 |= 4; while (AD->CTLR2 & 4) {} AD->CTLR1 = 2u << 25; AD->CTLR2 |= 4; while (AD->CTLR2 & 4) {} }
		id(nm("val.calvol.", k)); D(code);
		static const uint8_t ch[] = { 0, 8, 9, 0x19, 1 };
		for (int i = 0; i < 5; i++) { AD->CTLR1 = ch[i] & 0x10 ? 2u << 25 : 1u << 25; AD->RSQR3 = ch[i] & 15; conv(); conv(); conv(); C(' '); D(conv()); }
		E();
	}
	a.lv = 0;
	/* the classes, Vcal for all settings */
	a.smp = 7; id("class.vcal"); for (int k = 0; k < 3; k++) { a.cv = (uint8_t)k; C(cl1(9)); } a.cv = 1; C(' '); C(cl1(8)); E();
	/* internal channels against the sampling time, after a conversion of 0 and of VDD */
	for (int c = 8; c < 10; c++) for (int l = 0; l < 2; l++) {
		id(nm(nm("val.smp.", c), l)); a.lv = l ? 1 : 0; a.c1 = SCAN_; sync(DIV8);
		for (int s = 0; s < 8; s++) { a.smp = (uint8_t)s; a.sq = c == 8 ? "08" : "09"; Q(I_(CT2, GO_), I_(WT, 5000), I_(RD, RDAT)); D(one(0)); C(' '); } E();
	}
	a.c1 = 0; a.lv = 0;
	/* channels that do not exist */
	id("val.none"); a.smp = 7; a.sq = "0"; for (int c = 10; c < 32; c++) { Q(I_(RQ3, V), I_(CT2, GO_), I_(WT, 4000), I_(RD, RDAT)); q_v(c); D(one(0)); C(' '); } E();
	/* modes of the pin, charged to both levels first: output, analog, floating, pulls, alternate function of nobody */
	static const uint8_t md[] = { OUT_, 0, FLOAT_, 0x18, PULL_, AF_, 7 };
	for (int c = 2; c < 4; c++) {
		id(nm("val.mode.", c)); a.smp = 3;
		for (int m = 0; m < 7; m++) for (int l = 0; l < 2; l++) {
			static char s[2]; s[0] = (char)('0' + c); a.sq = s;
			a.lv = l ? 1 << c : 0; pin(in_[c], OUT_); Q(I_(CT2, GO_), I_(WT, 500), I_(RD, RDAT));
			q_start(); 
			pin(in_[c], md[m] & 15);
			if (md[m] == 0x18) set(in_[c], 1); else if (md[m] == PULL_) set(in_[c], 0);
			if ((md[m] & 15) == PULL_) Delay_Us(20);
			a_run(); D((int)r[0]); C(l ? ' ' : '/'); pin(in_[c], OUT_);
		}
		E();
	}
	/* the charge of the channel before: 0 drives, 1 has a weak pull to the other level */
	for (int l = 0; l < 2; l++) {
		id(nm("val.charge.", l)); a.c1 = SCAN_; a.sq = "01";
		for (int s = 0; s < 8; s++) {
			a.smp = (uint8_t)s; a.lv = l ? 1 : 2; pin(PA_(1), PULL_); Q(I_(CT2, GO_), I_(WT, 5000), I_(RD, RDAT)); one(0); D(r[0]); C(' ');
		}
		E(); pin(PA_(1), OUT_); a.c1 = 0;
	}
	a.smp = 0; a.lv = 0;
}

int main(void) {
	a_start();
	group_a();
	group_b();
	group_c();
	group_g();
	pins_off();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
