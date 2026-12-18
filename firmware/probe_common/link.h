// Shared parts of the probes of two wired boards (docs/PRUZKUM-PERIFERII.md 9): the role, the handshake, the ratio of the clocks and a recorder of the
// edges on the wires. One image runs on both boards at once; the role comes from the UID (board A: UNIID1 0xe8f1abcd, the emulator gets the same UID).
//
// Wires (the table in docs/PRUZKUM-PERIFERII.md 9): A PD5 - B PD6, A PD6 - B PD5, PC1, PC2, PC5, PC6, PC7 each to the same pin, 5.1 kOhm pull-ups from PC1 and
// PC2 on board A. On a wire at most one chip drives; until the boards agree on the roles of a case, both keep the wires inputs.
//
// The handshake: each board drives its own handshake pin push-pull (the other side has it as an input with a pull-down) and toggles it at every `sync`; it
// goes on when the pin of the other board has the same level. Both boards call `sync` the same number of times.
//
// The recorder: two channels of a timer capture the falling and the rising edge of one pin (one channel from its own input, the other from the input of its
// neighbour, CCxS = 10), each into a DMA channel; `mark` records the timer at a write of the program (a sequence in SRAM: the write and the read of the counter,
// exact to the cycle). `rec_print` prints the events in their order as <code><cycles since the event before>; a mark prints only its code (what was before it
// depends on the program).
#ifndef PROBE_LINK_H
#define PROBE_LINK_H
#include "steps.h"

#define OD_ 0x7     /* output, open drain, 50 MHz (TRM 7.2: MODE 11, CNF 01) */
#define AFOD_ 0xf   /* alternate function, open drain */
#define ANALOG_ 0x0 /* analog input */
#define R32(a) (*(volatile uint32_t *)(a))
#define R16(a) (*(volatile uint16_t *)(a))

static int roleA;          /* 1 on board A */
static int hs_out = PD_(5), hs_in = PD_(6), hs_ph, hs_ok = 1, hs_feed; /* hs_feed: the waits feed the IWDG */
__attribute__((unused)) static void SP(void) { C(' '); }
__attribute__((unused)) static void HS(uint32_t v) { H(v); C(' '); }
__attribute__((unused)) static void DS(int v) { D(v); C(' '); }

/* the handshake pins: the own one an output with the level of the phase, the other one an input with a pull-down */
static void hs_pins(int out, int in) {
	hs_out = out; hs_in = in;
	set(out, hs_ph); pin(out, OUT_);
	set(in, 0); pin(in, PULL_);
}
__attribute__((unused)) static void hs_release(void) { pin(hs_out, FLOAT_); pin(hs_in, FLOAT_); }
static int sync(void) {
	if (!hs_ok) return 0;
	hs_ph ^= 1;
	set(hs_out, hs_ph);
	for (uint32_t t = 0; get(hs_in) != hs_ph; t++) {
		if (hs_feed) IWDG->CTLR = 0xaaaa;
		if (t > 60000000u) { hs_ok = 0; S(PROBE_NAME " sync-fail"); E(); return 0; }
	}
	return 1;
}
/* a short wait that both boards keep apart from the handshake */
__attribute__((unused)) static void settle(void) { Delay_Us(30); }

// ------------------------------------------------------------------------------------------------ the ratio of the clocks
/* One board makes a PWM with a period of 60000 cycles on its PD5 (TIM2, mapping 11: CH4), the other one captures 32 periods on its PD6 (CH3, DMA channel 1)
 * and prints their length in its own cycles: 1920000 when the clocks are the same. */
static uint16_t hsi_buf_[33];
__attribute__((unused)) static void hsi_ratio(void) {
	for (int k = 0; k < 2; k++) {
		int drive = roleA ? k == 1 : k == 0;
		sync();
		timers_reset();
		AFIO->PCFR1 = 3u << 8;
		if (drive) {
			TIM2->ATRLR = 59999; TIM2->CH4CVR = 30000;
			TIM2->CHCTLR2 = 6u << 12; TIM2->CCER = 1u << 12;
			TIM2->SWEVGR = TIM_UG;
			pin(PD_(5), AF_);
			TIM2->CTLR1 = TIM_CEN;
			Delay_Ms(70);
			TIM2->CTLR1 = 0;
			if (hs_out == PD_(5)) { set(PD_(5), hs_ph); pin(PD_(5), OUT_); } else pin(PD_(5), FLOAT_);
		} else {
			Delay_Ms(5);
			DMA1_Channel1->CFGR = 0;
			DMA1_Channel1->PADDR = (uint32_t)&TIM2->CH3CVR;
			DMA1_Channel1->MADDR = (uint32_t)hsi_buf_;
			DMA1_Channel1->CNTR = 33;
			DMA1_Channel1->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_PSIZE_0 | DMA_CFGR1_MSIZE_0 | DMA_CFGR1_EN;
			TIM2->ATRLR = 0xffff;
			TIM2->CHCTLR2 = 1; TIM2->CCER = 1u << 8; TIM2->DMAINTENR = TIM_CC3DE;
			TIM2->CTLR1 = TIM_CEN;
			Delay_Ms(55);
			TIM2->CTLR1 = 0;
			DMA1_Channel1->CFGR = 0;
			uint32_t sum = 0;
			for (int i = 0; i < 32; i++) sum += (uint16_t)(hsi_buf_[i + 1] - hsi_buf_[i]);
			id("hsi"); D((int)sum); C(' '); D(33 - (int)DMA1_Channel1->CNTR); E();
			Delay_Ms(25);
		}
		timers_reset();
		AFIO->PCFR1 = 0;
	}
	sync();
}

// ------------------------------------------------------------------------------------------------ the recorder
#ifndef NCAP
#define NCAP 44
#endif
#define NMK 24
static TIM_TypeDef *recT;
static DMA_Channel_TypeDef *rec_d_[4];
static char rec_c_[4];
static int nrec_;
static uint16_t rec_b_[4][NCAP];
static uint16_t mk_t_[NMK];
static char mk_c_[NMK];
static int nmk_;
static uint32_t rec_psc;

/* start a recording on timer t (reset before): the channels follow with rec_in */
static void rec_begin(TIM_TypeDef *t) {
	recT = t; nrec_ = 0; nmk_ = 0;
	t->CHCTLR1 = t->CHCTLR2 = 0; t->CCER = 0; t->DMAINTENR = 0;
}
/* channel ch (1..4) captures its own input (src 1) or that of its neighbour (src 2) on the falling (fall = 1) or rising edge into the DMA channel d */
static void rec_in(int ch, int src, int fall, DMA_Channel_TypeDef *d, char code) {
	TIM_TypeDef *t = recT;
	volatile uint16_t *m = ch <= 2 ? &t->CHCTLR1 : &t->CHCTLR2;
	int s = ((ch - 1) & 1) ? 8 : 0;
	*m = (uint16_t)((*m & ~(3u << s)) | (uint32_t)src << s);
	t->CCER |= (uint16_t)((1u | (fall ? 2u : 0u)) << (4 * (ch - 1)));
	t->DMAINTENR |= (uint16_t)(1u << (8 + ch));
	d->CFGR = 0;
	d->PADDR = (uint32_t)&t->CH1CVR + 4u * (uint32_t)(ch - 1);
	d->MADDR = (uint32_t)rec_b_[nrec_];
	d->CNTR = NCAP;
	d->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_PSIZE_0 | DMA_CFGR1_MSIZE_0 | DMA_CFGR1_PL | DMA_CFGR1_EN;
	rec_d_[nrec_] = d; rec_c_[nrec_] = code; nrec_++;
}
static void rec_go(void) {
	TIM_TypeDef *t = recT;
	t->PSC = (uint16_t)rec_psc; t->ATRLR = 0xffff;
	t->SWEVGR = TIM_UG; t->INTFR = 0;
	t->CTLR1 = TIM_CEN;
}
static void rec_end(void) {
	recT->CTLR1 = 0;
	for (int i = 0; i < nrec_; i++) rec_d_[i]->CFGR &= ~DMA_CFGR1_EN;
}
static void mark(uint32_t cnt, char code) { if (nmk_ < NMK) { mk_t_[nmk_] = (uint16_t)cnt; mk_c_[nmk_++] = code; } }
/* write v to the register at a, with a mark */
__attribute__((unused)) static void wr(volatile void *a, uint32_t v, char code) { j_start(); j_w(a, v); j_r(&recT->CNT); j_go(); mark(r[0], code); }
/* read the register at a, with a mark */
__attribute__((unused)) static uint32_t rd(const volatile void *a, char code) { j_start(); j_r(a); j_r(&recT->CNT); j_go(); mark(r[1], code); return r[0]; }

/* the events of the recording in time order: stream k (nrec_ = the marks), its index and its time */
static struct { int idx[5]; uint32_t t[5], hi[5]; uint16_t last[5]; } rq_;
static int rec_n(int k) { return k == nrec_ ? nmk_ : NCAP - (int)rec_d_[k]->CNTR; }
static uint16_t rec_raw(int k, int i) { return k == nrec_ ? mk_t_[i] : rec_b_[k][i]; }
static void rq_load(int k) {
	if (rq_.idx[k] >= rec_n(k)) { rq_.t[k] = 0xffffffffu; return; }
	uint16_t v = rec_raw(k, rq_.idx[k]);
	if (rq_.idx[k] && v < rq_.last[k]) rq_.hi[k] += 0x10000;
	rq_.last[k] = v;
	rq_.t[k] = rq_.hi[k] + v;
}
static void rq_start(void) { for (int k = 0; k <= nrec_; k++) { rq_.idx[k] = 0; rq_.hi[k] = 0; rq_.last[k] = 0; rq_load(k); } }
/* the next event: its stream (-1 at the end) and time */
static int rq_next(uint32_t *t) {
	int b = -1;
	for (int k = 0; k <= nrec_; k++) if (rq_.t[k] != 0xffffffffu && (b < 0 || rq_.t[k] < rq_.t[b])) b = k;
	if (b < 0) return -1;
	*t = rq_.t[b];
	rq_.idx[b]++;
	rq_load(b);
	return b;
}
static char rq_code(int k, int i) { return k == nrec_ ? mk_c_[i] : rec_c_[k]; }

/* print the recording as one case */
static void rec_print(const char *what) {
	id(what);
	rq_start();
	uint32_t t, prev = 0;
	int k, first = 1;
	while ((k = rq_next(&t)) >= 0) {
		if (!first) C(' ');
		C(rq_code(k, rq_.idx[k] - 1));
		if (k != nrec_) D((int)(first ? 0 : t - prev));
		prev = t; first = 0;
		cont();
	}
	for (k = 0; k < nrec_; k++) if (rec_n(k) == NCAP) { S(" !"); C(rec_c_[k]); }
	E();
}

/* the time of event `n` of the code `c` in the recording (counted from 0), 0xffffffff when there is none */
__attribute__((unused)) static uint32_t rec_at(char c, int n) {
	rq_start();
	uint32_t t;
	int k;
	while ((k = rq_next(&t)) >= 0) if (rq_code(k, rq_.idx[k] - 1) == c && n-- == 0) return t;
	return 0xffffffffu;
}
/* the first event of the code c after the time t0 (0xffffffff: none) */
__attribute__((unused)) static uint32_t rec_after(char c, uint32_t t0) {
	rq_start();
	uint32_t t;
	int k;
	while ((k = rq_next(&t)) >= 0) if (t > t0 && rq_code(k, rq_.idx[k] - 1) == c) return t;
	return 0xffffffffu;
}

// ------------------------------------------------------------------------------------------------ minimum and maximum
typedef struct { int lo, hi, n; } mm_t;
__attribute__((unused)) static void mm_clr(mm_t *m) { m->lo = 0x7fffffff; m->hi = -0x7fffffff; m->n = 0; }
__attribute__((unused)) static void mm_add(mm_t *m, int v) { if (v < m->lo) m->lo = v; if (v > m->hi) m->hi = v; m->n++; }
__attribute__((unused)) static void mm_print(const mm_t *m) { if (!m->n) { C('-'); return; } D(m->lo); if (m->hi != m->lo) { C('.'); C('.'); D(m->hi); } }

static void link_start(void) {
	probe_start();
	roleA = ESIG->UNIID1 == 0xe8f1abcd;
	/* the wires are inputs until a case gives them a role */
	static const uint8_t w[] = { PC_(1), PC_(2), PC_(5), PC_(6), PC_(7) };
	for (unsigned i = 0; i < sizeof(w); i++) pin(w[i], FLOAT_);
#ifdef LINK_HS_PC67 /* the handshake on PC6 (board A drives) and PC7 (board B drives): PD5, PD6 are the USART */
	hs_pins(roleA ? PC_(6) : PC_(7), roleA ? PC_(7) : PC_(6));
#else
	hs_pins(PD_(5), PD_(6));
#endif
	S(PROBE_NAME " role "); C(roleA ? 'A' : 'B'); E();
	Delay_Ms(500);
	sync();
}
static void link_end(void) {
	sync();
	hs_release();
	S(PROBE_NAME ".END"); E();
	while (1) { if (hs_feed) IWDG->CTLR = 0xaaaa; }
}
#endif
