// Shared parts of the ADC probes (docs/PRUZKUM-PERIFERII.md 3). A case is a list of steps (register writes, waits of an exact number of cycles, edges on pins,
// reads) that runs as one sequence from SRAM (probe.h), so every result is exact to the cycle.
#ifndef PROBE_ADC_H
#define PROBE_ADC_H
#define PROBE_NAME "ADCPROBE"
/* a0 reaches ADC1 and TIM1, a1 TIM2, a2 the ports */
#define SEQ_A0 (ADC1_BASE + 0x400)
#define SEQ_A0_LOW ADC1_BASE
#define SEQ_A0_SIZE 0xc00
#define SEQ_MAX 160
#define SEQ_INPLACE
#include "steps.h"

#define AD ADC1
/* CTLR2: on, both groups started by software */
#define ON2 0xe7001
#define SW_ 0x400000
#define JSW_ 0x200000
#define GO_ (ON2 | SW_)
#define JGO_ (ON2 | JSW_)
#define CONT_ 2
#define DMA_ 0x100
#define ALIGN_ 0x800
#define ETR_ 0x100000
#define JETR_ 0x8000
/* CTLR1 */
#define SCAN_ 0x100
#define JAUTO_ 0x400
#define DISC_ 0x800
#define JDISC_ 0x1000
#define DN(n) ((n) << 13)

// ------------------------------------------------------------------------------------------------ steps
/* A step is one word: the operation << 27 | a value. Up to RDR the operation is the number of a register of ADC1 plus one. WT waits, RD reads the register
 * with the number v (at most three reads), PIN sets the output of a pin (the pin << 1 | level), PRE writes ADCPRE, STK reads SysTick, POL waits for the flags v of STATR (in steps of 6 cycles), T1 and T2 write a
 * register of a timer (offset / 4 << 16 | value). */
enum { END_, STA, CT1, CT2, SM1, SM2, IO1, IO2, IO3, IO4, HTR, LTR, RQ1, RQ2, RQ3, ISQ, JD1, JD2, JD3, JD4, RDR, DLR, WT, RD, PIN, PRE, STK, T1, T2, POL };
#define V 0x7ffffff /* stands in a step for the value that a case changes */
#define I_(op, v) ((uint32_t)(op) << 27 | (uint32_t)(v))
#define P_(p, l) I_(PIN, (p) << 1 | (l))
#define TR_(t, reg, v) I_(t, (offsetof(TIM_TypeDef, reg) / 4) << 16 | (v))
#define QMAX 40
static uint32_t q_[QMAX];
static int nq_, at_;
static void q_set(const uint32_t *s, int n) {
	at_ = QMAX - 1;
	for (nq_ = 0; nq_ < n; nq_++) { q_[nq_] = s[nq_]; if ((s[nq_] & V) == V) at_ = nq_; }
	q_[nq_] = END_;
}
#define Q(...) do { static const uint32_t s_[] = { __VA_ARGS__ }; q_set(s_, sizeof(s_) / 4); } while (0)
static void q_v(uint32_t v) { q_[at_] = (q_[at_] & ~V) | v; }
static void j_lui(int rd, uint32_t hi) { op_((hi & 0xfffff000) | (uint32_t)rd << 7 | 0x37); }
static volatile uint32_t *areg(int n) { return (volatile uint32_t *)AD + n; }
static void q_build(void) {
	for (int i = 0; q_[i]; i++) {
		int op = (int)(q_[i] >> 27), p;
		uint32_t v = q_[i] & V;
		switch (op) {
		case WT: j_wait((int)v); break;
		case RD: j_r(areg((int)v)); break;
		case PIN: p = (int)(v >> 1); j_wv(&port_(p)->BSHR, v & 1 ? 1u << (p & 15) : 0x10000u << (p & 15)); break;
		case PRE: /* tp and a5 are used: not in a case with three reads before */
			v = (RCC->CFGR0 & ~(31u << 11)) | v << 11;
			op_(((v + 0x800) & 0xfffff000) | 4u << 7 | 0x37); op_((v & 0xfff) << 20 | 4u << 15 | 4u << 7 | 0x13);
			j_lui(15, RCC_BASE); op_(4u << 20 | 15u << 15 | 2u << 12 | 4u << 7 | 0x23); break;
		case STK: j_lui(4, 0xe000f000); op_(8u << 20 | 4u << 15 | 2u << 12 | (uint32_t)(13 + nread_++) << 7 | 3); break;
		case POL: op_(0xc00u << 20 | 10u << 15 | 2u << 12 | 15u << 7 | 3); op_(v << 20 | 15u << 15 | 7u << 12 | 15u << 7 | 0x13); op_(0xfe078ce3); break; /* 1: lw a5, STATR; andi a5, a5, v; beqz a5, 1b */
		case T1: j_wv((volatile uint32_t *)TIM1 + (v >> 16), v & 0xffff); break;
		case T2: j_wv((volatile uint32_t *)TIM2 + (v >> 16), v & 0xffff); break;
		default: j_wv(areg(op - STA), v);
		}
	}
}

// ------------------------------------------------------------------------------------------------ runs
/* The pins of the channels, 5 and 6 are reserved for the wires between two boards and only get a weak pull. */
static const uint8_t in_[8] = { PA_(2), PA_(1), PC_(4), PD_(2), PD_(3), PD_(5), PD_(6), PD_(4) };
/* What every run starts from: the ADC after a reset of the peripheral, the levels of the inputs (bit n: channel n), the sequences (a digit for each channel),
 * the sampling time of all channels, ADCPRE, the other bits of CTLR1 and CTLR2, the length of the DMA transfer (0: none). */
static struct { uint8_t lv, smp, pre, dma, cv; uint32_t c1, c2, on; const char *sq, *jsq; } a; /* cv: CALVOL, on: CTLR2 of the ADC that is on, without c2 */
static fn_t hook;
static volatile uint16_t d_[20];
static void pre_(int p) { RCC->CFGR0 = (RCC->CFGR0 & ~(31u << 11)) | (uint32_t)p << 11; }
static void levels_(int m) { for (int i = 0; i < 8; i++) if (i < 5 || i == 7) set(in_[i], m >> i & 1); }
static void a_reset(void) { RCC->APB2PRSTR |= RCC_ADC1RST; RCC->APB2PRSTR &= ~RCC_ADC1RST; }
static void a_seq(void) {
	uint32_t rq[3] = { 0, 0, 0 }, n = 0, j = 0, jn = 0;
	for (; a.sq[n]; n++) rq[n / 6] |= (uint32_t)(a.sq[n] - '0') << 5 * (n % 6);
	AD->RSQR3 = rq[0]; AD->RSQR2 = rq[1]; AD->RSQR1 = rq[2] | (n ? n - 1 : 0) << 20;
	while (a.jsq[jn]) jn++;
	for (uint32_t i = 0; i < jn; i++) j |= (uint32_t)(a.jsq[i] - '0') << 5 * (4 - jn + i);
	AD->ISQR = j | (jn ? jn - 1 : 0) << 20;
}
static void a_load(void) {
	levels_(a.lv);
	a_reset();
	pre_(a.pre);
	AD->CTLR1 = a.c1 | (uint32_t)a.cv << 25;
	AD->SAMPTR1 = AD->SAMPTR2 = a.smp * 0x09249249u;
	a_seq();
	AD->CTLR2 = ADC_ADON;
	Delay_Us(8);
	AD->CTLR2 = a.on | a.c2;
	DMA1_Channel1->CFGR = 0;
	if (a.dma) {
		for (int i = 0; i < 20; i++) d_[i] = 0xffff;
		DMA1_Channel1->PADDR = (uint32_t)&AD->RDATAR;
		DMA1_Channel1->MADDR = (uint32_t)d_;
		DMA1_Channel1->CNTR = a.dma;
		DMA1_Channel1->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_PSIZE_0 | DMA_CFGR1_MSIZE_0 | DMA_CFGR1_EN;
	}
	if (hook) { hook(); Delay_Us(5); } /* a hook can cause an event: what it started is over */
	AD->STATR = 0;
}

/* ADCCLK runs freely from HCLK, so a sequence begins at a chosen phase of it: the code waits for the cycle until_ of SysTick, whose rest after a division by
 * the divider is ph_ + off. sync() finds ph_: the start with the shortest way to EOC; `off` then puts the first step that many cycles later. */
static volatile uint32_t until_;
static int ph_, off;
static int div_(void) { int b = (a.pre >> 3) * 2 + 2, l = a.pre & 7; return l < 4 ? b : b << (l - 3); }
static void j_align(void) {
	uint32_t u = (uint32_t)&until_;
	j_lui(4, u + 0x800); op_((u & 0xfff) << 20 | 4u << 15 | 2u << 12 | 4u << 7 | 3); /* tp = until_ */
	j_lui(15, 0xe000f000); op_(8u << 20 | 15u << 15 | 2u << 12 | 13u << 7 | 3);      /* a3 = SysTick->CNT */
	op_(0x40u << 24 | 13u << 20 | 4u << 15 | 4u << 7 | 0x33);                        /* sub tp, tp, a3 */
	op_(3u << 20 | 4u << 15 | 7u << 12 | 14u << 7 | 0x13);                           /* andi a4, tp, 3 */
	op_(2u << 20 | 4u << 15 | 5u << 12 | 4u << 7 | 0x13);                            /* srli tp, tp, 2 */
	op_(0xfffu << 20 | 4u << 15 | 4u << 7 | 0x13); op_(0xfe021ee3);                  /* 1: addi tp, tp, -1; bnez tp, 1b */
	op_(2u << 20 | 14u << 15 | 1u << 12 | 14u << 7 | 0x13);                          /* slli a4, a4, 2 */
	op_(15u << 7 | 0x17);                                                            /* auipc a5, 0 */
	op_(0x40u << 24 | 14u << 20 | 15u << 15 | 15u << 7 | 0x33);                      /* sub a5, a5, a4 */
	op_(24u << 20 | 15u << 15 | 0x67);                                               /* jr 24(a5) */
	j_n(3);
}
static void a_run(void) {
	int d = div_();
	j_build();
	uint32_t t = SysTick->CNT;
	until_ = t + 900 + (uint32_t)d - (t + 900 - (uint32_t)(ph_ + off)) % (uint32_t)d;
	j_run();
}
static void q_start(void) { a_load(); j_start(); j_align(); q_build(); }
/* one run; the result of the read `i` */
static uint32_t one(int i) { q_start(); a_run(); return r[i]; }
/* one run, the register read k cycles behind the last step */
static uint32_t behind(const volatile void *reg, int k) { q_start(); j_wait(k); j_r(reg); a_run(); return r[nread_ - 1]; }
static void sync(int pre) {
	uint32_t s[2] = { q_[0], q_[1] };
	int n = nq_, smp = a.smp, f0 = 0, o = off, i, f = 0;
	a.pre = (uint8_t)pre; a.smp = 0; off = 0;
	int d = div_();
	uint32_t c1 = a.c1, c2 = a.c2, on = a.on;
	fn_t h = hook;
	a.c1 = a.c2 = 0; a.on = ON2; hook = 0;
	q_[0] = I_(CT2, GO_); q_[1] = END_;
	for (i = 0; i <= d; i++) {
		ph_ = i % d;
		f = (behind(&AD->STATR, 15 * d + 2 + d / 2 - 1) & 2) != 0;
		if (i && f0 && !f) break;
		f0 = f;
	}
	ph_ = i - 1;
	a.c1 = c1; a.c2 = c2; a.on = on; hook = h;
	q_[0] = s[0]; q_[1] = s[1]; nq_ = n; a.smp = (uint8_t)smp; off = o;
}
/* A trace over the cycles from … to - 1 behind the last step, a run for each */
static struct { const volatile void *reg; int shift; uint32_t mask; } w_;
static void get_chg(int k) { nkey_ = 1; key_[0] = (behind(w_.reg, k) >> w_.shift) & w_.mask; }
__attribute__((unused)) static void chg(const char *what, const volatile void *reg, int shift, uint32_t mask, int from, int to) {
	w_.reg = reg; w_.shift = shift; w_.mask = mask;
	scan(what, get_chg, from, to);
}
__attribute__((unused)) static void t_sr(const char *what, int n) { chg(what, &AD->STATR, 0, 0x1f, 0, n); }
/* the first cycle behind the last step in which STATR has a bit of the mask that then stays; -1: none up to `to` */
__attribute__((unused)) static int when(uint32_t m, int from, int to) {
	if (!(behind(&AD->STATR, to) & m)) return -1;
	while (from < to) { int k = (from + to) / 2; if (behind(&AD->STATR, k) & m) to = k; else from = k + 1; }
	return to;
}
/* the first cycle behind the last step in which the register has the value under the mask that then stays */
__attribute__((unused)) static int first(const volatile void *reg, uint32_t m, uint32_t want, int from, int to) {
	if ((behind(reg, to) & m) != want) return -1;
	while (from < to) { int k = (from + to) / 2; if ((behind(reg, k) & m) == want) to = k; else from = k + 1; }
	return to;
}
/* A write takes two cycles, so a step behind WT w comes w + 2 cycles after the one before.
 * The times at which a flag is set, n of them at most: the flag is cleared 5 cycles behind each and looked for again. Counted from the last step of the case. */
__attribute__((unused)) static void times(const char *what, uint32_t m, int n, int to) {
	int s = nq_, t = 0;
	id(what);
	for (int i = 0; i < n; i++) {
		if (i) { q_[s] = I_(WT, t + 3); q_[s + 1] = I_(STA, 0x1f & ~m); q_[s + 2] = END_; t += 5; }
		int k = when(m, 0, to);
		if (i) C(' ');
		if (k < 0) { C('-'); break; }
		D(t += k);
	}
	q_[s] = END_;
	E();
}
/* the class of a result: 0 and 1 the ends of the range, r Vref (1.2 V of 3.3 V), h and q the calibration voltage 2/4 and 3/4, ? anything else, - nothing */
static char cls(uint32_t v) {
	if (v == 0xffff) return '-';
	return v < 64 ? '0' : v > 960 && v < 1024 ? '1' : v > 290 && v < 450 ? 'r' : v > 470 && v < 560 ? 'h' : v > 710 && v < 820 ? 'q' : '?';
}
/* Which channels were converted: three runs with a code of the channel on the pins. Printed are the numbers of the channels, r (Vref) and h, q (calibration
 * voltage) for the internal ones, x for a low level in all runs (the reserved pins), - for no result. Read are the DMA buffer (inj = 0) or IDATARx. */
__attribute__((unused)) static void ids(const char *what, int n, int inj) {
	static const uint8_t code[8] = { 1, 2, 3, 4, 5, 0, 0, 6 };
	uint8_t v[20];
	for (int i = 0; i < n; i++) v[i] = 0;
	for (int b = 0; b < 3; b++) {
		a.lv = 0;
		for (int c = 0; c < 8; c++) a.lv |= (code[c] >> b & 1) << c;
		one(0);
		Delay_Us(150);
		for (int i = 0; i < n; i++) {
			char c = cls(inj ? (AD->STATR & 4 ? areg(15 + i)[0] : 0xffff) : d_[i]);
			if (c == '1') v[i] |= 1 << b; else if (c != '0') v[i] = (uint8_t)c;
		}
	}
	a.lv = 0;
	id(what);
	for (int i = 0; i < n; i++) C(v[i] > 8 ? (char)v[i] : "x012347?"[v[i]]);
	E();
}
/* the reads of one run */
__attribute__((unused)) static void show(const char *what, int n) {
	id(what);
	one(0);
	for (int i = 0; i < n; i++) { if (i) C('/'); H(r[i]); }
	E();
}

static void a_start(void) {
	probe_start();
	RCC->APB2PCENR |= RCC_APB2Periph_ADC1;
	T = 0;
	set(PD_(5), 0); pin(PD_(5), PULL_);
	set(PD_(6), 0); pin(PD_(6), PULL_);
	for (int i = 0; i < 8; i++) if (i < 5 || i == 7) { set(in_[i], 0); pin(in_[i], OUT_); }
	a.smp = 0; a.cv = 1; a.on = ON2; a.pre = 8; a.sq = "0"; a.jsq = "";
}
#endif
