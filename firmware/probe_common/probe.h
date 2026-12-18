// Shared parts of the peripheral probes (docs/PRUZKUM-PERIFERII.md): compact output and cycle-exact register sequences.
// A sequence (writes, waits, reads) is generated as 32-bit instructions into SRAM and run from there, so its timing depends neither on
// the compiler nor on the flash. The pins a probe may drive: PC0, PC3, PC4, PD0, PD2, PD3, PD4, PA1, PA2 (docs/ukoly/README.md).
#ifndef PROBE_H
#define PROBE_H
#include "ch32fun.h"
#include <stdint.h>

// ------------------------------------------------------------------------------------------------ output
#ifndef LINE_MAX_ /* characters of a line */
#define LINE_MAX_ 220
#endif
static char line_[LINE_MAX_];
static int len_;
static void C(char c) { if (len_ < (int)sizeof(line_) - 1) line_[len_++] = c; }
static void S(const char *s) { while (*s) C(*s++); }
static void H(uint32_t v) {
	int s = 28;
	while (s > 0 && (v >> s) == 0) s -= 4;
	for (; s >= 0; s -= 4) { int d = (v >> s) & 15; C((char)(d < 10 ? '0' + d : 'a' + d - 10)); }
}
static void D(int v) {
	char b[12];
	int n = 0;
	if (v < 0) { C('-'); v = -v; }
	do { b[n++] = (char)('0' + v % 10); v /= 10; } while (v);
	while (n) C(b[--n]);
}
#ifdef PROBE_MUTE /* a board whose terminal is not read (two-board probes: the one that goes to standby) prints nothing */
static int mute_;
static void E(void) { C('\n'); if (!mute_) _write(0, line_, len_); len_ = 0; }
#else
static void E(void) { C('\n'); _write(0, line_, len_); len_ = 0; }
#endif

// ------------------------------------------------------------------------------------------------ pins
/* digits: the port (A, C, D) and the number of the pin */
#define PA_(n) (0x00 + (n))
#define PC_(n) (0x20 + (n))
#define PD_(n) (0x30 + (n))
static GPIO_TypeDef *port_(int p) { return (GPIO_TypeDef *)(GPIOA_BASE + 0x400 * (p >> 4)); }
#define FLOAT_ 0x4
#define PULL_ 0x8
#define OUT_ 0x3
#define AF_ 0xb
static void pin(int p, int cfg) {
	GPIO_TypeDef *g = port_(p);
	int s = 4 * (p & 15);
	g->CFGLR = (g->CFGLR & ~(0xfu << s)) | ((uint32_t)cfg << s);
}
static void set(int p, int v) { port_(p)->BSHR = v ? 1u << (p & 15) : 0x10000u << (p & 15); }
static int get(int p) { return (port_(p)->INDR >> (p & 15)) & 1; }
static const uint8_t free_pins[] = { PD_(2), PA_(1), PC_(3), PC_(4), PD_(0), PA_(2), PD_(4), PD_(3), PC_(0) };
__attribute__((unused)) static void pins_off(void) { for (unsigned i = 0; i < sizeof(free_pins); i++) pin(free_pins[i], FLOAT_); }

/* Who drives a pin whose mode is the alternate function: the pin is charged through its own GPIO output first, then given to the
 * peripheral. The same level as the charge both times: nobody (z). */
__attribute__((unused)) static char level_(int p, int mode) {
	int v[2];
	for (int i = 0; i < 2; i++) {
		set(p, i); pin(p, OUT_); Delay_Us(2);
		pin(p, mode); Delay_Us(3);
		v[i] = get(p);
	}
	pin(p, FLOAT_);
	return v[0] == v[1] ? (v[0] ? '1' : '0') : v[1] ? 'z' : '?';
}
__attribute__((unused)) static char level(int p) { return level_(p, AF_); }

// ------------------------------------------------------------------------------------------------ sequences
/* Registers of a sequence: a0 = TIM1 (or the peripheral a probe names in SEQ_A0), a1 = TIM2, a2 = GPIOC (all three ports are within its
 * reach), t0 t1 t2 s0 s1 = values to write, a3 a4 a5 = values read, tp = loop counter. */
#ifndef SEQ_A0
#define SEQ_A0 TIM1_BASE
#endif
#ifndef SEQ_A0_LOW /* the first address that is reached from a0, with a negative offset when it is below SEQ_A0 */
#define SEQ_A0_LOW SEQ_A0
#endif
#ifndef SEQ_A0_SIZE
#define SEQ_A0_SIZE 0x400
#endif
#ifndef SEQ_A2 /* a2 */
#define SEQ_A2 GPIOC_BASE
#endif
#ifndef SEQ_MAX /* instructions of a sequence */
#define SEQ_MAX 110
#endif
static uint32_t code_[SEQ_MAX + 18], val_[5];
#ifdef SEQ_INPLACE /* the body is generated where it runs: less memory, always five registers loaded */
#define body_ (code_ + 16)
#define SEQ_VALS 5
#else
static uint32_t body_[SEQ_MAX];
#define SEQ_VALS nval_
#endif
static int nbody_, nval_, nread_;
static uint32_t r[3];
static const uint8_t vreg_[5] = { 5, 6, 7, 8, 9 };
static void op_(uint32_t i) { if (nbody_ < SEQ_MAX) body_[nbody_++] = i; }
static int base_(uint32_t a, int *off) {
	if (a >= SEQ_A0_LOW && a < SEQ_A0 + SEQ_A0_SIZE) { *off = (int)(a - SEQ_A0); return 10; }
	if (a < TIM2_BASE + 0x400) { *off = (int)(a - TIM2_BASE); return 11; }
	if (a - SEQ_A2 + 0x800 >= 0x1000) { /* out of reach: the address is loaded into tp (one cycle before the access) */
		uint32_t hi = (a + 0x800) & 0xfffff000;
		op_(hi | 4u << 7 | 0x37);
		*off = (int)(a - hi);
		return 4;
	}
	*off = (int)(a - SEQ_A2);
	return 12;
}
static void j_start(void) { nbody_ = nval_ = nread_ = 0; }
/* write `v` to the register at `a` */
static void j_w(volatile void *a, uint32_t v) {
	int off, b = base_((uint32_t)a, &off), k, rs = 0;
	if (v) {
		for (k = 0; k < nval_ && val_[k] != v; k++) {}
		if (k == nval_) val_[nval_++] = v;
		rs = vreg_[k];
	}
	uint32_t o = (uint32_t)off & 0xfff;
	op_((o >> 5) << 25 | (uint32_t)rs << 20 | (uint32_t)b << 15 | 2u << 12 | (o & 31) << 7 | 0x23);
}
/* read the register at `a`: the result is r[0], r[1], r[2] in the order of the reads */
static void j_r(const volatile void *a) {
	int off, b = base_((uint32_t)a, &off);
	op_(((uint32_t)off & 0xfff) << 20 | (uint32_t)b << 15 | 2u << 12 | (uint32_t)(13 + nread_++) << 7 | 0x03);
}
static void j_n(int n) { while (n-- > 0) op_(0x13); }
/* a loop of n turns */
__attribute__((unused)) static void j_loop(int n) {
	op_((uint32_t)n << 20 | 4u << 7 | 0x13);                /* li tp, n */
	op_(0xfffu << 20 | 4u << 15 | 4u << 7 | 0x13);          /* addi tp, tp, -1 */
	op_(0xfe021ee3);                                        /* bnez tp, .-4 */
}
static int li_(int n, int rd, uint32_t v) {
	code_[n++] = ((v + 0x800) & 0xfffff000) | (uint32_t)rd << 7 | 0x37;
	code_[n++] = (v & 0xfff) << 20 | (uint32_t)rd << 15 | (uint32_t)rd << 7 | 0x13;
	return n;
}
/* build the code; run it: a caller that needs a fixed time before the sequence builds it first */
static void j_build(void) {
	int n = li_(0, 10, SEQ_A0);
	n = li_(n, 11, TIM2_BASE);
	n = li_(n, 12, SEQ_A2);
	for (int k = 0; k < SEQ_VALS; k++) n = li_(n, vreg_[k], val_[k]);
	for (int k = 0; k < nbody_; k++) code_[n++] = body_[k];
	n = li_(n, 10, (uint32_t)r);
	for (int k = 0; k < nread_; k++) code_[n++] = (uint32_t)(13 + k) << 20 | 10u << 15 | 2u << 12 | (uint32_t)(4 * k) << 7 | 0x23;
	code_[n++] = 0x8067;
}
static void j_run(void) {
	register uint32_t f asm("a0") = (uint32_t)code_;
	asm volatile("fence\n jalr a0" : "+r"(f) : : "ra", "tp", "t0", "t1", "t2", "s0", "s1", "a1", "a2", "a3", "a4", "a5", "memory");
}
static void j_go(void) { j_build(); j_run(); }

// ------------------------------------------------------------------------------------------------ timers
static TIM_TypeDef *T; /* the timer of the current case */
static void timers_reset(void) {
	RCC->APB1PRSTR |= RCC_TIM2RST;
	RCC->APB1PRSTR &= ~RCC_TIM2RST;
	RCC->APB2PRSTR |= RCC_TIM1RST;
	RCC->APB2PRSTR &= ~RCC_TIM1RST;
}
__attribute__((unused)) static void remap(int tim1, int tim2) { AFIO->PCFR1 = (uint32_t)tim1 << 6 | (uint32_t)tim2 << 8; }
/* The start of an output line; the timer of the case is a part of its name. */
static void id(const char *s) { S(PROBE_NAME " "); if (T) { S(T == TIM1 ? "t1." : "t2."); } S(s); C(' '); }

/* What `load` writes into T (the compare registers that a case does not use stay out of the reach of the counter: after a reset they are
 * 0 and every turn of the counter would match them). */
static struct { uint16_t ctlr1, ctlr2, psc, arr, cnt, c1, c2, c3, c4, m1, m2, ccer, rpt, bdtr, smc; } c;
__attribute__((unused)) static void defaults(void) {
	for (unsigned i = 0; i < sizeof(c) / 2; i++) ((uint16_t *)&c)[i] = 0;
	c.arr = 100;
	c.c1 = c.c2 = c.c3 = c.c4 = 0xffff;
}
/* registers, UG (the shadow registers), no flag, the counter */
static void load_t(TIM_TypeDef *t) {
	t->PSC = c.psc;
	t->ATRLR = c.arr;
	t->CH1CVR = c.c1; t->CH2CVR = c.c2; t->CH3CVR = c.c3; t->CH4CVR = c.c4;
	t->CHCTLR1 = c.m1; t->CHCTLR2 = c.m2;
	t->CCER = c.ccer;
	if (t == TIM1) { t->RPTCR = c.rpt; t->BDTR = c.bdtr; }
	t->CTLR2 = c.ctlr2;
	t->CTLR1 = c.ctlr1;
	t->SWEVGR = TIM_UG;
	t->CNT = c.cnt;
	t->SMCFGR = c.smc;
	t->INTFR = 0;
}
static void load(void) { timers_reset(); load_t(T); }

/* A trace: for k = 0 … n−1 the case is set up anew, `prog` runs and the register is read k cycles behind its last write. Small values are
 * printed without separators. */
typedef void (*fn_t)(void);
static fn_t setup_ = load;
__attribute__((unused)) static void trace(const char *what, fn_t prog, const volatile void *reg, int shift, uint32_t mask, int n) {
	id(what);
	for (int k = 0; k < n; k++) {
		setup_();
		j_start();
		prog();
		j_n(k);
		j_r(reg);
		j_go();
		if (k && mask > 15) C(',');
		H((r[0] >> shift) & mask);
	}
	E();
}
__attribute__((unused)) static void pg_cen(void) { j_w(&T->CTLR1, c.ctlr1 | TIM_CEN); }
__attribute__((unused)) static void wait(void) { Delay_Us(50); }
/* one event of a stopped timer */
__attribute__((unused)) static void ev(uint16_t g) { T->SWEVGR = g; Delay_Us(2); }

static void probe_start(void) {
	SystemInit();
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1;
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	RCC->APB2PCENR |= RCC_APB2Periph_TIM1 | RCC_APB2Periph_GPIOA | RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
	Delay_Ms(20);
	S(PROBE_NAME " uid="); H(ESIG->UNIID1); H(ESIG->UNIID2); E();
}
#endif
