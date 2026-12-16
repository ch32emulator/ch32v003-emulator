// Shared parts of the USART1 probes (docs/PRUZKUM-PERIFERII.md 2). A case is a list of steps (register writes, waits of an exact number of cycles, edges on a
// pin, reads of STATR and DATAR) that runs as one sequence from SRAM (probe.h), so every result is exact to the cycle.
#ifndef PROBE_USART_H
#define PROBE_USART_H
#define PROBE_NAME "USARTPROBE"
#define SEQ_A0 USART1_BASE
#define SEQ_MAX 220
#define SEQ_INPLACE
#include "probe.h"

#define U USART1
#define UE_ USART_CTLR1_UE
#define TE_ USART_CTLR1_TE
#define RE_ USART_CTLR1_RE
#define SBK_ USART_CTLR1_SBK
#define M9_ USART_CTLR1_M
#define PCE_ USART_CTLR1_PCE
#define PS_ USART_CTLR1_PS
#define HD_ USART_CTLR3_HDSEL

/* name of a case with a number behind it */
static char nm_[28];
static const char *nm(const char *s, int v) {
	int n = 0, d = 1;
	while (*s) nm_[n++] = *s++;
	while (d * 10 <= v) d *= 10;
	for (; d; d /= 10) nm_[n++] = (char)('0' + v / d % 10);
	nm_[n] = 0;
	return nm_;
}
__attribute__((unused)) static const char *cat(const char *a, const char *b) {
	int n = 0;
	while (*a) nm_[n++] = *a++;
	while ((nm_[n] = *b++)) n++;
	return nm_;
}

// ------------------------------------------------------------------------------------------------ steps
/* wait exactly n cycles: a loop of 4 m - 1 cycles and nops */
static void j_wait(int n) {
	while (n >= 11) {
		int m = (n + 1) / 4;
		if (m > 2047) m = 2047;
		j_loop(m);
		n -= 4 * m - 1;
	}
	j_n(n);
}
/* write: the first five different values have registers, the others are loaded into tp right before (2 cycles more) */
static void j_wv(volatile void *a, uint32_t v) {
	int k = 0;
	while (k < nval_ && val_[k] != v) k++;
	if (v == 0 || k < 5) { j_w(a, v); return; }
	op_(((v + 0x800) & 0xfffff000) | 4u << 7 | 0x37);
	op_((v & 0xfff) << 20 | 4u << 15 | 4u << 7 | 0x13);
	int off, b = base_((uint32_t)a, &off);
	uint32_t o = (uint32_t)off & 0xfff;
	op_((o >> 5) << 25 | 4u << 20 | (uint32_t)b << 15 | 2u << 12 | (o & 31) << 7 | 0x23);
}

/* Pairs of an operation and a value: Q(BRR, 16, C1, UE_ | TE_, WT, 200, DR, 0x55). The registers of USART1 are written by their names, WT waits, SR_ and DR_
 * read STATR and DATAR, PC0, PC3 and PD6 set the output (PC0, PC3) or the weak pull (PD6) of the pin. At most three reads. */
enum { END_, STA, DR, BRR, C1, C2, C3, GPR_, WT, SR_, DR_, PC0_, PC3_, PD6_ };
#define V 0xabcd /* stands in the steps for the value a case changes */
#define QMAX 120
static uint16_t q_[QMAX];
static int nq_, at_;
static void q_set(const uint16_t *s, int n) {
	at_ = QMAX - 1;
	for (nq_ = 0; nq_ < n; nq_++) { q_[nq_] = s[nq_]; if ((nq_ & 1) && s[nq_] == V) at_ = nq_; }
	q_[nq_] = END_;
}
#define Q(...) do { static const uint16_t s_[] = { __VA_ARGS__ }; q_set(s_, sizeof(s_) / 2); } while (0)
static void q_add(int op, int v) {
	if (v == V) at_ = nq_ + 1;
	q_[nq_++] = (uint16_t)op; q_[nq_++] = (uint16_t)v; q_[nq_] = END_;
}
/* a frame on the pin: the bits from the lowest one (start and stop bits included), b cycles each */
static int line_pin = PC0_;
static void q_bits(uint32_t bits, int n, int b) {
	int lv = 2, run = 0;
	for (int i = 0; i < n; i++, bits >>= 1) {
		if ((int)(bits & 1) != lv) {
			if (run) q_add(WT, run * b - 2);
			lv = bits & 1; run = 0;
			q_add(line_pin, lv);
		}
		run++;
	}
	q_add(WT, run * b - 2);
}
__attribute__((unused)) static void q_byte(int v, int b) { q_bits((uint32_t)(v & 0xff) << 1 | 0x200, 10, b); }
__attribute__((unused)) static void q_byte9(int v, int b) { q_bits((uint32_t)(v & 0x1ff) << 1 | 0x400, 11, b); }
static void q_build(void) {
	for (int i = 0; q_[i]; i += 2) if (q_[i] >= PC0_) { /* an edge never costs the cycles of a load into tp */
		int s = q_[i] == PC0_ ? 0 : q_[i] == PC3_ ? 3 : 6;
		val_[0] = 0x10000u << s; val_[1] = 1u << s; nval_ = 2;
		break;
	}
	for (int i = 0; q_[i]; i += 2) {
		int v = q_[i + 1];
		switch (q_[i]) {
		case WT: j_wait(v); break;
		case SR_: j_r(&U->STATR); break;
		case DR_: j_r(&U->DATAR); break;
		case PC0_: j_wv(&GPIOC->BSHR, v ? 1 : 0x10000); break;
		case PC3_: j_wv(&GPIOC->BSHR, v ? 1u << 3 : 0x10000u << 3); break;
		case PD6_: j_wv(&GPIOD->BSHR, v ? 1u << 6 : 0x10000u << 6); break;
		default: j_wv((volatile uint32_t *)U + (q_[i] - STA), (uint32_t)v);
		}
	}
}

// ------------------------------------------------------------------------------------------------ runs
/* What every run starts from: USART1 after a reset of the peripheral, the mapping, the observed pin charged to `charge` and given the mode, more by `hook`. */
static struct { uint8_t mode, map, pin, charge, cts; } u; /* cts: the level of PC3 before the run */
static fn_t hook;
static void u_map(int m) { AFIO->PCFR1 = (uint32_t)(m >> 1) << 21 | (uint32_t)(m & 1) << 2; }
static void u_reset(void) {
	RCC->APB2PRSTR |= RCC_USART1RST;
	RCC->APB2PRSTR &= ~RCC_USART1RST;
}
static void u_load(void) {
	set(PC_(3), u.cts);
	Delay_Us(1);
	u_reset();
	u_map(u.map);
	set(u.pin, u.charge); pin(u.pin, OUT_);
	Delay_Us(1);
	pin(u.pin, u.mode);
	if (hook) hook();
}
static void q_start(void) { u_load(); j_start(); q_build(); }
/* one run; the result of the read `i` */
static uint32_t one(int i) { q_start(); j_go(); return r[i]; }
/* one run, the register read k cycles behind the last step */
static uint32_t behind(const volatile void *reg, int k) { q_start(); j_wait(k); j_r(reg); j_go(); return r[nread_ - 1]; }

/* A scan of a parameter: printed are the first value and every change as parameter=value[/value…]. With a step > 1 the scan is coarse and only the
 * step with a change is looked at one by one (the cases at slow rates, where nothing changes twice within a step). */
static int chg_max = 99, scan_step = 1, nofine; /* changes printed at most; the step; the step stays coarse (analog edges) */
static void cont(void) { if (len_ > 190) { E(); S(PROBE_NAME " +"); } }
static uint32_t key_[3];
static int nkey_;
static void scan(const char *what, void (*get)(int), int from, int to) {
	uint32_t last[3] = { ~0u, ~0u, ~0u };
	int left = chg_max, fine = 0;
	id(what);
	for (int v = from; v < to && left >= 0;) {
		get(v);
		int ch = 0;
		for (int i = 0; i < nkey_; i++) ch |= key_[i] != last[i];
		if (ch && v != from && scan_step > 1 && !fine && !nofine) { fine = scan_step; v -= scan_step - 1; continue; }
		if (ch) {
			left--;
			if (v != from) C(' ');
			D(v);
			for (int i = 0; i < nkey_; i++) { C(i ? '/' : '='); H(key_[i]); last[i] = key_[i]; }
			cont();
		}
		if (fine) { fine--; v++; } else v += scan_step;
	}
	E();
}
/* A trace over the cycles from … to - 1 behind the last step, a run for each */
static struct { const volatile void *reg; int shift; uint32_t mask; } w_;
static void get_chg(int k) { nkey_ = 1; key_[0] = (behind(w_.reg, k) >> w_.shift) & w_.mask; }
static void chg(const char *what, const volatile void *reg, int shift, uint32_t mask, int from, int to) {
	w_.reg = reg; w_.shift = shift; w_.mask = mask;
	scan(what, get_chg, from, to);
}
__attribute__((unused)) static void t_pin(const char *what, int n) { chg(what, &port_(u.pin)->INDR, u.pin & 15, 1, 0, n); }
static void t_sr(const char *what, int n) { chg(what, &U->STATR, 0, 0x3ff, 0, n); }
__attribute__((unused)) static void t_c1(const char *what, int n) { chg(what, &U->CTLR1, 0, 0xffff, 0, n); }

/* the reads of one run */
static void show(const char *what, int n) {
	id(what);
	one(0);
	for (int i = 0; i < n; i++) { if (i) C('/'); H(r[i]); }
	E();
}
/* The case over a parameter: the value V in the steps goes from `from` to `to`; printed are the results of the reads. */
static void get_swp(int v) { q_[at_] = (uint16_t)v; one(0); nkey_ = nread_; for (int i = 0; i < nread_; i++) key_[i] = r[i]; }
__attribute__((unused)) static void swp(const char *what, int from, int to) { scan(what, get_swp, from, to); }
/* the first value of the parameter for which the read `i` has the bits `want` under `mask`; -1: none */
__attribute__((unused)) static int fnd(int from, int to, int i, uint32_t mask, uint32_t want) {
	for (int v = from; v < to; v++) { q_[at_] = (uint16_t)v; if ((one(i) & mask) == want) return v; }
	return -1;
}
/* the first cycle behind the last step in which the pin has the level; -1: none */
__attribute__((unused)) static int edge(int lv, int from, int to) {
	for (int k = from; k < to; k++) if (((behind(&port_(u.pin)->INDR, k) >> (u.pin & 15)) & 1) == (uint32_t)lv) return k;
	return -1;
}

/* the first cycle behind the last step in which the pin changes */
__attribute__((unused)) static int turn(int to) {
	int lv = 2;
	for (int k = 0; k < to; k++) { int v = (behind(&port_(u.pin)->INDR, k) >> (u.pin & 15)) & 1; if (k && v != lv) return k; lv = v; }
	return -1;
}

static void u_start(void) {
	probe_start();
	RCC->APB2PCENR |= RCC_APB2Periph_USART1;
	T = 0;
	/* the inputs of the peripheral on the reserved pins: only a weak pull (RX on PD6 and PC1 with the mappings 0 and 3, CTS on PC6) */
	set(PD_(6), 1); pin(PD_(6), PULL_);
	set(PC_(1), 1); pin(PC_(1), PULL_);
	set(PC_(6), 1); pin(PC_(6), PULL_);
}
#endif
