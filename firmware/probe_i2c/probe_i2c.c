// What I2C1 does on the CH32V003 between two wired boards (docs/PRUZKUM-PERIFERII.md 9, group B; D5 for SCL and SDA). One image for both boards, the role
// from the UID (link.h); each board prints what it measured:
//   I2CPROBE <case> <values>
// The lines: SCL PC2, SDA PC1 (mapping 00), 5.1 kOhm pull-ups on board A; mapping 1x (PC5, PC6) only in `remap`. The other board is the counterpart: its I2C1
// (a peripheral against a peripheral), or a master or a disturbance made by the program on open-drain GPIO ("bit-bang"). Recordings (link.h): TIM2 mapping 01
// captures SCL (CH2, PC2) and SDA (CH4, PC1); c and C are the falling and the rising edge of SCL, d and D of SDA. Marks: S START, a address or data written,
// s STAR2 read, r DATAR read, 1 CTLR1 written, g a GPIO written.
// PART 1: rise of the lines, registers, the master alone (SCL, START, STOP), reactions and stretching of the slave, the master against a stretched SCL.
// PART 2: flags, the master receiver (POS), DMA (LAST), errors, BUSY, addresses, PEC, the input filter, SWRST, mapping 1x, analog mode.
#ifndef PART
#define PART 1
#endif
#define PROBE_NAME "I2CPROBE"
#define SEQ_A0 I2C1_BASE
#define SEQ_MAX 60
#define SEQ_INPLACE
#if PART == 1
#define NCAP 96
#else
#define NCAP 48
#endif
#include "../probe_common/link.h"

#define I2 I2C1
#define SCL_ PC_(2)
#define SDA_ PC_(1)
#define PE_ 0x0001
#define START_ 0x0100
#define STOP_ 0x0200
#define ACK_ 0x0400
#define POS_ 0x0800
#define PEC_ 0x1000
#define SWRST_ 0x8000
#define SB_ 0x0001
#define ADDR_ 0x0002
#define BTF_ 0x0004
#define ADD10_ 0x0008
#define STOPF_ 0x0010
#define RXNE_ 0x0040
#define TXE_ 0x0080
#define BERR_ 0x0100
#define ARLO_ 0x0200
#define AF_F 0x0400
#define OVR_ 0x0800
#define BUSY_ 0x0002
#define OWN 0x74 /* own address 0x3A of a slave, as written to OADDR1 */

static void i2c_rst(void) { RCC->APB1PRSTR |= RCC_I2C1RST; RCC->APB1PRSTR &= ~RCC_I2C1RST; }
static void lines(int mode) { pin(SCL_, mode); pin(SDA_, mode); }
/* I2C1 after a reset of the peripheral: FREQ, the clock, the own address, CTLR1 */
static void i2c_cfg(int freq, int ck, int oaddr, int c1) {
	i2c_rst();
	I2->CTLR2 = (uint16_t)freq; I2->CKCFGR = (uint16_t)ck; I2->OADDR1 = (uint16_t)oaddr;
	I2->CTLR1 = (uint16_t)c1;
	lines(AFOD_);
}
static void i2c_off(void) { i2c_rst(); lines(FLOAT_); }
/* STAR1 once one of the flags `m` is set (polling, at most `us`), 0 when none came */
static uint32_t wf(uint32_t m, int us) {
	for (int t = 0; t < us * 5; t++) { uint32_t s = I2->STAR1; if (s & m) return s; }
	return 0;
}
static int wbusy(int us) { for (int t = 0; t < us * 5; t++) { if (!(I2->STAR2 & BUSY_)) return 1; } return 0; }

/* the recorder on SCL and SDA: pass 1 c, C, d; pass 2 c, D, d */
static void rec_i2c(int pass) {
	timers_reset();
	AFIO->PCFR1 = 1u << 8;
	rec_begin(TIM2);
	rec_in(1, 2, 1, DMA1_Channel5, 'c');
	if (pass == 1) rec_in(2, 1, 0, DMA1_Channel7, 'C');
	else rec_in(4, 1, 0, DMA1_Channel7, 'D');
	rec_in(3, 2, 1, DMA1_Channel1, 'd');
	rec_go();
}
/* the phases of SCL in the recording (pass 1): low from c to C and high from C to c, without the ones with a mark inside */
__attribute__((unused)) static void phases(mm_t *lo, mm_t *hi) {
	mm_clr(lo); mm_clr(hi);
	rq_start();
	uint32_t t, tc = 0, tC = 0;
	int k, have = 0; /* 1 after c, 2 after C */
	while ((k = rq_next(&t)) >= 0) {
		char c = rq_code(k, rq_.idx[k] - 1);
		if (k == nrec_) { have = 0; continue; }
		if ((c == 'd' || c == 'D') && have == 2) have = 0;
		if (c == 'C') { if (have == 1) mm_add(lo, (int)(t - tc)); tC = t; have = 2; }
		else if (c == 'c') { if (have == 2) mm_add(hi, (int)(t - tC)); tc = t; have = 1; }
	}
}
/* reactions in a recording: the edges of SDA (code e) within `win` cycles behind a falling edge of SCL */
__attribute__((unused)) static void react(mm_t *m, char e, int win) {
	rq_start();
	uint32_t t, tc = 0xffffffffu;
	int k;
	while ((k = rq_next(&t)) >= 0) {
		char c = rq_code(k, rq_.idx[k] - 1);
		if (c == 'c') tc = t;
		else if (c == e && tc != 0xffffffffu && t - tc < (uint32_t)win) mm_add(m, (int)(t - tc));
	}
}

// ------------------------------------------------------------------------------------------------ bit-bang on open-drain GPIO
static int bb_half = 4; /* microseconds of a half period */
__attribute__((unused)) static void bb_on(void) { set(SCL_, 1); set(SDA_, 1); lines(OD_); }
__attribute__((unused)) static void scl(int v) { set(SCL_, v); if (v) for (int t = 0; !get(SCL_) && t < 200000; t++) {} }
__attribute__((unused)) static void sda(int v) { set(SDA_, v); }
__attribute__((unused)) static void bb_d(void) { Delay_Us(bb_half); }
__attribute__((unused)) static void bb_start(void) { sda(1); scl(1); bb_d(); sda(0); bb_d(); scl(0); bb_d(); }
__attribute__((unused)) static void bb_stop(void) { sda(0); bb_d(); scl(1); bb_d(); sda(1); bb_d(); }
/* a clock with SDA = b (1: released); the level of SDA in the high period */
__attribute__((unused)) static int bb_bit(int b) { sda(b); bb_d(); scl(1); bb_d(); int v = get(SDA_); scl(0); Delay_Us(3); return v; }
__attribute__((unused)) static int bb_byte(int v) { for (int i = 7; i >= 0; i--) bb_bit((v >> i) & 1); return !bb_bit(1); }
__attribute__((unused)) static int bb_read(int ack) { int v = 0; for (int i = 0; i < 8; i++) v = v << 1 | bb_bit(1); bb_bit(!ack); return v; }

/* the board `who` (0 A, 1 B) has the role in this round */
__attribute__((unused)) static int is(int who) { return roleA ? who == 0 : who == 1; }
static const char *const AB[2] = { "A.", "B." };
__attribute__((unused)) static void id2(const char *what, int who) { S(PROBE_NAME " "); S(AB[who]); S(what); C(' '); }

#if PART == 1
// ------------------------------------------------------------------------------------------------ rise of the lines
/* Each board alone: a pin pulled low by an open-drain output is released (the pull-up), or driven high push-pull (the other board has it as an input):
 * cycles from the write to the edge in the recording. */
static void group_rise(void) {
	for (int who = 0; who < 2; who++) {
		sync(); settle();
		if (!is(who)) { sync(); continue; }
		id2("rise", who);
		for (int k = 0; k < 4; k++) {
			int p = k & 1 ? SDA_ : SCL_, pp = k >= 2;
			set(p, 0); pin(p, pp ? OUT_ : OD_);
			Delay_Us(5);
			rec_i2c(k & 1 ? 2 : 1);
			Delay_Us(5);
			j_start(); j_r(&TIM2->CNT); j_w(&GPIOC->BSHR, 1u << (p & 15)); j_go();
			Delay_Us(10);
			rec_end();
			uint32_t e = rec_at(k & 1 ? 'D' : 'C', 0);
			D((int)(e - r[0])); C(' ');
			pin(p, FLOAT_);
		}
		E();
		sync();
	}
}

// ------------------------------------------------------------------------------------------------ B1: registers
static void group_regs(void) {
	if (!sync()) return;
	volatile uint32_t *w = (volatile uint32_t *)I2C1_BASE;
	i2c_rst();
	id("regs.reset"); for (int i = 0; i < 12; i++) HS(w[i]); E();
	/* ones into every register with PE = 0 (CTLR1 without PE, START, STOP, SWRST) */
	id("regs.ones");
	for (int i = 0; i < 12; i++) {
		i2c_rst();
		w[i] = i == 0 ? 0x7cfe : 0xffff;
		HS(w[i]);
	}
	E();
	i2c_rst();
	id("regs.c1"); for (int b = 1; b < 16; b++) { if (b == 8 || b == 9 || b == 15) continue; i2c_rst(); w[0] = 1u << b; H(w[0]); C(' '); } E();
	i2c_rst();
	/* STAR1 written with 0 and with ones; 0x20 (RTR in TRM 13.3) */
	/* with PE = 1: the bits that PE = 0 clears */
	id("regs.c1pe"); for (int b = 1; b < 15; b++) { if (b == 8 || b == 9) continue; i2c_rst(); w[0] = 1u << b | 1; H(w[0]); C(' '); w[0] = 0; } E();
	i2c_rst();
	id("regs.rtr"); w[5] = 0; HS(w[5]); w[8] = 0x3f; HS(w[8]); w[8] = 0x12; HS(w[8]); E();
	i2c_off();
	sync();
}

// ------------------------------------------------------------------------------------------------ B2, B3, B4: the master alone
/* START, the address of nobody (NACK), a repeated START, the address again, STOP and at once START again, the address, STOP. */
static void m_run(int freq, int ck, int pass) {
	i2c_cfg(freq, ck, 0, PE_);
	Delay_Us(20);
	rec_i2c(pass);
	wr(&I2->CTLR1, PE_ | START_, 'S');
	if (wf(SB_, 20000)) wr(&I2->DATAR, 0x10, 'a');
	wf(AF_F | ADDR_, 20000);
	I2->STAR1 = 0;
	wr(&I2->CTLR1, PE_ | START_, 'S');
	if (wf(SB_, 20000)) wr(&I2->DATAR, 0x13, 'a');
	wf(AF_F | ADDR_, 20000);
	I2->STAR1 = 0;
	/* STOP, and START 20 cycles later while the STOP is still pending (the bus free time) */
	j_start(); j_r(&TIM2->CNT); j_w(&I2->CTLR1, PE_ | STOP_); j_wait(20); j_r(&TIM2->CNT); j_w(&I2->CTLR1, PE_ | STOP_ | START_); j_go();
	mark(r[0], '1'); mark(r[1], 'S');
	if (wf(SB_, 20000)) wr(&I2->DATAR, 0x10, 'a');
	wf(AF_F | ADDR_, 20000);
	I2->STAR1 = 0;
	wr(&I2->CTLR1, PE_ | STOP_, '1');
	wbusy(20000);
	Delay_Us(30);
	rec_end();
}
static const struct { const char *n; uint8_t freq; uint16_t ck; } mcfg[] = {
	{ "sm", 24, 240 }, { "sm.f2", 2, 240 }, { "sm.f8", 8, 240 }, { "sm.f36", 36, 240 }, { "sm.f48", 48, 240 },
	{ "sm.ccr4", 24, 4 }, { "sm.ccr1", 24, 1 }, { "sm.ccr13", 24, 13 },
	{ "fm", 24, 0x8000 | 40 }, { "fm.duty", 24, 0xc000 | 5 }, { "fm.ccr1", 24, 0x8000 | 1 }, { "fm.ccr0", 24, 0x8000 }, { "fm.duty1", 24, 0xc000 | 1 },
	{ "fm.f8", 8, 0x8000 | 40 },
};
static void group_master(void) {
	for (int who = 0; who < 2; who++) {
		for (unsigned i = 0; i < sizeof(mcfg) / sizeof(mcfg[0]); i++) {
			sync(); settle();
			if (is(who)) {
				for (int pass = 1; pass <= 2; pass++) {
					m_run(mcfg[i].freq, mcfg[i].ck, pass);
					char nm2[24]; int n = 0;
					const char *s = AB[who]; while (*s) nm2[n++] = *s++;
					s = mcfg[i].n; while (*s) nm2[n++] = *s++;
					nm2[n++] = '.'; nm2[n++] = (char)('0' + pass); nm2[n] = 0;
					rec_print(nm2);
					if (pass == 1) {
						mm_t lo, hi; phases(&lo, &hi);
						nm2[n - 1] = 'p'; id(nm2); S("low="); mm_print(&lo); S(" high="); mm_print(&hi); E();
					}
				}
				i2c_off();
			}
			sync();
		}
	}
}

// ------------------------------------------------------------------------------------------------ B5, B6: reactions and stretching of the slave
/* The slave (peripheral, own address 0x3A) records; the master is the program of the other board: a write of 0x5A, a read of one byte (0xA5 from the
 * slave, NACK), a write of two bytes that the slave reads only after the second one (BTF). */
static int sl_err;
static void slave_side(int freq, int pass) {
	i2c_cfg(freq, 0, OWN, PE_ | ACK_);
	rec_i2c(pass);
	/* write */
	if (!wf(ADDR_, 4000)) sl_err |= 1;
	Delay_Us(30);
	(void)I2->STAR1; rd(&I2->STAR2, 's');
	if (!wf(RXNE_, 4000)) sl_err |= 2;
	rd(&I2->DATAR, 'r');
	if (!wf(STOPF_, 4000)) sl_err |= 4;
	(void)I2->STAR1; wr(&I2->CTLR1, PE_ | ACK_, '1');
	/* read */
	if (!wf(ADDR_, 4000)) sl_err |= 8;
	(void)I2->STAR1; rd(&I2->STAR2, 's');
	Delay_Us(30);
	wr(&I2->DATAR, 0xa5, 'a');
	if (!wf(AF_F, 4000)) sl_err |= 16;
	I2->STAR1 = 0;
	Delay_Us(150); /* no STOPF behind a NACK (TRM 13.11.6) */
	/* two bytes, BTF */
	if (!wf(ADDR_, 4000)) sl_err |= 64;
	Delay_Us(30);
	(void)I2->STAR1; rd(&I2->STAR2, 's');
	if (!wf(BTF_, 4000)) sl_err |= 128;
	Delay_Us(30);
	(void)I2->STAR1; rd(&I2->DATAR, 'r');
	if (!wf(RXNE_, 4000)) sl_err |= 256;
	rd(&I2->DATAR, 'r');
	if (!wf(STOPF_, 4000)) sl_err |= 512;
	(void)I2->STAR1; wr(&I2->CTLR1, PE_ | ACK_, '1');
	rec_end();
}
static int mast_res[8];
static void master_bb(void) {
	bb_on(); Delay_Us(40);
	bb_start(); mast_res[0] = bb_byte(OWN); mast_res[1] = bb_byte(0x5a); bb_stop(); Delay_Us(40);
	bb_start(); mast_res[2] = bb_byte(OWN | 1); mast_res[3] = bb_read(0); bb_stop(); Delay_Us(40);
	/* the master waits for SCL (stretching): bb_bit releases SCL and waits until it is high */
	bb_start(); mast_res[4] = bb_byte(OWN); mast_res[5] = bb_byte(0x11); mast_res[6] = bb_byte(0x22); bb_stop();
	lines(FLOAT_);
}
/* from a mark of code m (the n-th one) to the next C */
__attribute__((unused)) static int mark_to(char m, int n, char e) { uint32_t t = rec_at(m, n); uint32_t u = rec_after(e, t); return t == 0xffffffffu || u == 0xffffffffu ? -1 : (int)(u - t); }
static void group_slave(void) {
	for (int who = 0; who < 2; who++) {
		mm_t md[3], mD[3];
		for (int f = 0; f < 3; f++) { mm_clr(&md[f]); mm_clr(&mD[f]); }
		sl_err = 0;
		for (int rep = 0; rep < 10; rep++) {
			int f = rep < 4 ? 0 : rep < 7 ? 1 : 2, first = rep == 0 || rep == 4 || rep == 7;
			static const uint8_t fq[3] = { 24, 8, 48 };
			sync();
			if (is(who)) {
				slave_side(fq[f], first ? 1 : 2);
				if (!first) { react(&md[f], 'd', 100); react(&mD[f], 'D', 100); }
				else {
					/* from ADDR cleared (receiver), DATAR written (transmitter), DATAR read at BTF, ADDR cleared (the third transfer) to the rise of SCL */
					id2("slave.release.f", who); D(fq[f]); SP();
					D(mark_to('s', 0, 'C')); SP(); D(mark_to('a', 0, 'C')); SP(); D(mark_to('r', 1, 'C')); SP(); D(mark_to('s', 2, 'C')); E();
				}
				i2c_off();
			} else {
				Delay_Us(200);
				master_bb();
				if (rep == 0) { id2("slave.master", who); for (int i = 0; i < 7; i++) DS(mast_res[i]); E(); }
			}
			sync();
		}
		if (is(who)) {
			id2("slave.react", who);
			for (int f = 0; f < 3; f++) { S("d="); mm_print(&md[f]); S(" D="); mm_print(&mD[f]); C(' '); }
			S("err="); H((uint32_t)sl_err); E();
		}
	}
}

/* B6 NOSTRETCH: the slave does not read (overrun) and sends without a new byte (underrun): what the master gets */
static void group_nostretch(void) {
	for (int who = 0; who < 2; who++) {
		sync();
		if (is(who)) {
			i2c_cfg(24, 0, OWN, PE_ | ACK_ | 0x80);
			if (wf(ADDR_, 4000)) { (void)I2->STAR1; (void)I2->STAR2; }
			uint32_t s1 = 0, s2 = 0, s3, d1;
			Delay_Us(1000);
			s1 = I2->STAR1; d1 = I2->DATAR; s2 = I2->STAR1;
			I2->STAR1 = 0;
			/* underrun: one byte written before the master reads three */
			I2->DATAR = 0x5a;
			if (wf(ADDR_, 4000)) { (void)I2->STAR1; (void)I2->STAR2; }
			Delay_Us(1200);
			s3 = I2->STAR1;
			id2("nostretch.slave", who); HS(s1); HS(d1); HS(s2); HS(s3); HS(I2->STAR2); E();
			i2c_off();
		} else {
			Delay_Us(100);
			bb_on(); Delay_Us(20);
			bb_start(); int a0 = bb_byte(OWN), a1 = bb_byte(0x11), a2 = bb_byte(0x22), a3 = bb_byte(0x33); bb_stop(); Delay_Us(1500);
			bb_start(); int a4 = bb_byte(OWN | 1), v1 = bb_read(1), v2 = bb_read(1), v3 = bb_read(0); bb_stop();
			lines(FLOAT_);
			id2("nostretch.master", who); DS(a0); DS(a1); DS(a2); DS(a3); DS(a4); HS((uint32_t)v1); HS((uint32_t)v2); HS((uint32_t)v3); E();
		}
		sync();
	}
}

/* B5: when the slave samples SDA. The master (program) sends the address and the data byte 0xBF; the 0 of bit 6 is put on SDA k cycles before SCL is released
 * (setup), or the 1 of bit 5 k cycles after SCL is pulled low (hold, SDA released) / the 0 of bit 6 after the fall of bit 7 (hold, SDA pulled low). The slave
 * prints the byte it got and STAR1 for each k. */
static void bb_clock(void) { bb_d(); scl(1); bb_d(); scl(0); Delay_Us(3); }
static void bb_ones(int n) { while (n-- > 0) bb_bit(1); }
static void group_sample(void) {
	for (int who = 0; who < 2; who++) {
		for (int kind = 0; kind < 3; kind++) {
			static const char *const kn[3] = { "sample.setup", "sample.hold-rise", "sample.hold-fall" };
			if (is(who)) id2(kn[kind], who);
			static const int8_t k0[3] = { -3, -10, -8 }, k1[3] = { 13, 5, 5 };
			for (int k = k0[kind]; k < k1[kind]; k++) {
				sync();
				if (is(who)) {
					i2c_cfg(24, 0, OWN, PE_ | ACK_);
					uint32_t s = wf(ADDR_, 4000);
					if (s) { (void)I2->STAR2; }
					uint32_t s1 = wf(RXNE_ | BERR_ | STOPF_, 3000);
					Delay_Us(300);
					uint32_t s2 = I2->STAR1, d = I2->DATAR;
					D(k); C('='); H(d); C('/'); H(s1); C('/'); H(s2); C(' ');
					cont();
					i2c_off();
				} else {
					Delay_Us(100);
					bb_on(); Delay_Us(20);
					bb_start(); bb_byte(OWN);
					uint32_t sc = 1u << 2, sd = 1u << 1;
					if (kind == 0) {
						/* bit 7 = 1, then SCL released and SDA pulled low k cycles later (k < 0: before) */
						bb_bit(1);
						j_start();
						if (k < 0) { j_w(&GPIOC->BCR, sd); j_wait(-k - 1); j_w(&GPIOC->BSHR, sc); }
						else if (k == 0) j_w(&GPIOC->BSHR, sc | sd << 16);
						else { j_w(&GPIOC->BSHR, sc); j_wait(k - 1); j_w(&GPIOC->BCR, sd); }
						j_go();
						for (int t = 0; !get(SCL_) && t < 10000; t++) {}
						bb_d(); scl(0); Delay_Us(3);
						bb_ones(6);
					} else if (kind == 1) {
						/* bit 6 = 0 in its high period; SCL falls and SDA is released k cycles later (k < 0: before) */
						bb_bit(1); sda(0); bb_d(); scl(1); bb_d();
						j_start();
						if (k < 0) { j_w(&GPIOC->BSHR, sd); j_wait(-k - 1); j_w(&GPIOC->BCR, sc); }
						else if (k == 0) j_w(&GPIOC->BSHR, sd | sc << 16);
						else { j_w(&GPIOC->BCR, sc); j_wait(k - 1); j_w(&GPIOC->BSHR, sd); }
						j_go();
						bb_clock();
						bb_ones(5);
					} else {
						/* bit 7 = 1 in its high period; SCL falls and SDA is pulled low k cycles later */
						sda(1); bb_d(); scl(1); bb_d();
						j_start();
						if (k < 0) { j_w(&GPIOC->BCR, sd); j_wait(-k - 1); j_w(&GPIOC->BCR, sc); }
						else if (k == 0) j_w(&GPIOC->BCR, sd | sc);
						else { j_w(&GPIOC->BCR, sc); j_wait(k - 1); j_w(&GPIOC->BCR, sd); }
						j_go();
						bb_clock();
						bb_ones(6);
					}
					bb_bit(1); /* acknowledge */
					bb_stop();
					lines(FLOAT_);
				}
				sync();
			}
			if (is(who)) E();
		}
	}
}

/* B7: the master against a stretched SCL. The other board pulls SCL low behind four falling edges of the master and releases it 20 us later; the master
 * records its SCL: the high period behind a stretched rise against the normal one. Standard (CCR 240) and fast mode (CCR 40). */
static void group_stretched(void) {
	for (int who = 0; who < 2; who++) {
		for (int f = 0; f < 2; f++) {
			mm_t lo, hi, hs; mm_clr(&hs);
			for (int rep = 0; rep < 4; rep++) {
				sync(); settle();
				if (is(who)) {
					i2c_cfg(24, f ? 0x8000 | 40 : 240, 0, PE_);
					Delay_Us(20);
					rec_i2c(1);
					wr(&I2->CTLR1, PE_ | START_, 'S');
					if (wf(SB_, 500)) wr(&I2->DATAR, 0x10, 'a');
					wf(AF_F | ADDR_, 3000);
					I2->STAR1 = 0;
					wr(&I2->CTLR1, PE_ | STOP_, '1');
					wbusy(2000);
					rec_end();
					phases(&lo, &hi);
					/* the high periods behind the rises that came late (the low period longer than 400 cycles) */
					rq_start();
					uint32_t t, tc = 0, tC = 0; int k, st = 0;
					while ((k = rq_next(&t)) >= 0) {
						char c = rq_code(k, rq_.idx[k] - 1);
						if (k == nrec_) { tc = 0; continue; }
						if (c == 'C') { st = tc && t - tc > 400; tC = t; }
						else if (c == 'c') { if (st) mm_add(&hs, (int)(t - tC)); st = 0; tc = t; }
					}
					i2c_off();
				} else {
					/* pull SCL low behind its falling edges 2 to 5 (after START: 1), keep it 20 us, release */
					set(SCL_, 1); pin(SCL_, OD_);
					for (int e = 0; e < 5; e++) {
						int t = 0;
						while (get(SCL_) && t < 400000) t++;
						if (e >= 1) { set(SCL_, 0); Delay_Us(20 + rep); set(SCL_, 1); }
						while (!get(SCL_) && t < 400000) t++;
					}
					pin(SCL_, FLOAT_);
				}
				sync();
			}
			if (is(who)) { id2(f ? "stretched.f" : "stretched.s", who); S("low="); mm_print(&lo); S(" high="); mm_print(&hi); S(" after-stretch="); mm_print(&hs); E(); }
		}
	}
}
#elif PART == 2
// ------------------------------------------------------------------------------------------------ logs of steps
static uint32_t lgb[56];
static int nlg;
static void lg(uint32_t v) { if (nlg < 56) lgb[nlg++] = v; }
static void lg_print(const char *what, int who) {
	id2(what, who);
	for (int i = 0; i < nlg; i++) { H(lgb[i]); if (i + 1 < nlg) C('/'); cont(); }
	E();
	nlg = 0;
}
static void st(void) { lg(I2->STAR1); }
static void st2(void) { lg(I2->STAR1); lg(I2->STAR2); }

/* a master (peripheral) sends START and the address byte, the result: STAR1 with ADDR or AF, 0 on a timeout */
static uint32_t m_addr(int a) {
	I2->CTLR1 |= START_;
	if (!wf(SB_, 3000)) return 0;
	I2->DATAR = (uint16_t)a;
	return wf(ADDR_ | AF_F, 3000);
}
static void m_stop(void) { I2->CTLR1 |= STOP_; wbusy(3000); }

// ------------------------------------------------------------------------------------------------ B8, B9: flags, the master receiver, POS
/* the slave (peripheral) of the transactions: receives, or sends 0xA1, 0xA2, … while the master acknowledges; logs its steps */
static void slave_txn(int clear_rw0) {
	i2c_cfg(24, 0, OWN, PE_ | ACK_);
	uint32_t s = wf(ADDR_, 5000);
	lg(s);
	if (!s) return;
	if (clear_rw0) { I2->STAR1 = (uint16_t)~ADDR_; lg(I2->STAR1); Delay_Us(50); }
	uint32_t s2 = I2->STAR2;
	lg(s2); lg(I2->STAR1);
	int n = 0, v = 0xa1;
	for (int t = 0; t < 12; t++) {
		s = wf(TXE_ | RXNE_ | STOPF_ | AF_F, 3000);
		lg(s);
		if (!s) break;
		if (s & AF_F) { I2->STAR1 = 0; lg(n); break; }
		if (s & STOPF_) { I2->CTLR1 = PE_ | ACK_; lg(n); break; }
		if (s & RXNE_) lg(I2->DATAR);
		else if (s & TXE_) { I2->DATAR = (uint16_t)v++; n++; }
	}
	Delay_Us(100);
	st2();
}
static int got[6];
/* the master transactions; kind 0 write 0x11 0x22, 1 read one byte, 2 read two with POS, 3 read two without POS, 4 read three, 5 write with the slave
 * clearing ADDR by a write of 0 */
static void master_txn(int kind) {
	i2c_cfg(24, 240, 0, PE_ | ACK_);
	Delay_Us(150);
	if (kind == 2) I2->CTLR1 = PE_ | ACK_ | POS_;
	I2->CTLR1 |= START_;
	st2();
	uint32_t s = wf(SB_, 3000);
	lg(s); lg(I2->STAR2);
	if (!s) return;
	I2->DATAR = (uint16_t)(kind == 0 || kind == 5 ? OWN : OWN | 1);
	s = wf(ADDR_ | AF_F, 3000);
	lg(s);
	if (!(s & ADDR_)) { m_stop(); return; }
	if (kind == 0 || kind == 5) {
		lg(I2->STAR2); st();
		I2->DATAR = 0x11; st();
		lg(wf(TXE_, 3000));
		I2->DATAR = 0x22;
		lg(wf(BTF_, 3000)); lg(I2->STAR2);
		I2->CTLR1 |= STOP_; st();
		wbusy(3000); st2();
		return;
	}
	if (kind == 1) {
		I2->CTLR1 = PE_;
		lg(I2->STAR2);
		I2->CTLR1 = PE_ | STOP_;
		lg(wf(RXNE_, 3000)); got[0] = I2->DATAR;
	} else if (kind == 2 || kind == 3) {
		lg(I2->STAR2);
		I2->CTLR1 = kind == 2 ? PE_ | POS_ : PE_;
		lg(wf(BTF_, 3000));
		I2->CTLR1 |= STOP_;
		got[0] = I2->DATAR; st(); got[1] = I2->DATAR;
	} else {
		lg(I2->STAR2);
		lg(wf(BTF_, 3000));
		I2->CTLR1 = PE_;
		got[0] = I2->DATAR;
		lg(wf(BTF_, 3000));
		I2->CTLR1 = PE_ | STOP_;
		got[1] = I2->DATAR;
		lg(wf(RXNE_, 3000)); got[2] = I2->DATAR;
	}
	wbusy(3000); st2();
	for (int i = 0; i < 3; i++) lg(got[i]);
}
static void group_txn(void) {
	static const char *const n[6] = { "txn.write", "txn.read1", "txn.read2-pos", "txn.read2", "txn.read3", "txn.addr-rw0" };
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 6; kind++) {
		got[0] = got[1] = got[2] = 0;
		sync();
		if (is(who)) master_txn(kind); else slave_txn(kind == 5);
		i2c_off();
		sync();
		char nm2[24]; int k = 0; const char *p = n[kind]; while (*p) nm2[k++] = *p++;
		nm2[k++] = '.'; nm2[k++] = is(who) ? 'm' : 's'; nm2[k] = 0;
		lg_print(nm2, who);
	}
}

// ------------------------------------------------------------------------------------------------ B10: DMA, LAST
static uint8_t dbuf[8];
static void dma_ch(DMA_Channel_TypeDef *d, int tx, int n) {
	d->CFGR = 0;
	d->PADDR = (uint32_t)&I2->DATAR;
	d->MADDR = (uint32_t)dbuf;
	d->CNTR = (uint16_t)n;
	d->CFGR = DMA_CFGR1_MINC | (tx ? DMA_CFGR1_DIR : 0) | DMA_CFGR1_EN;
}
static void master_dma(int kind) { /* 0 write 4 bytes, 1 read 4 with LAST, 2 read 4 without LAST */
	for (int i = 0; i < 8; i++) dbuf[i] = (uint8_t)(0x31 + i);
	i2c_cfg(24, 240, 0, PE_ | ACK_);
	Delay_Us(150);
	if (kind == 0) { dma_ch(DMA1_Channel6, 1, 4); I2->CTLR2 = 24 | 0x800; }
	else { for (int i = 0; i < 8; i++) dbuf[i] = 0; dma_ch(DMA1_Channel7, 0, 4); I2->CTLR2 = (uint16_t)(24 | 0x800 | (kind == 1 ? 0x1000 : 0)); }
	uint32_t s = m_addr(kind ? OWN | 1 : OWN);
	lg(s);
	if (!(s & ADDR_)) { m_stop(); return; }
	lg(I2->STAR2);
	DMA_Channel_TypeDef *d = kind ? DMA1_Channel7 : DMA1_Channel6;
	for (int t = 0; t < 20000 && d->CNTR; t++) {}
	lg(d->CNTR); st();
	if (kind == 0) lg(wf(BTF_, 3000));
	I2->CTLR1 |= STOP_;
	wbusy(3000);
	Delay_Us(50);
	st2(); lg(I2->DATAR);
	d->CFGR = 0;
	for (int i = 0; i < 5; i++) lg(dbuf[i]);
}
static void group_dma(void) {
	static const char *const n[3] = { "dma.write", "dma.read-last", "dma.read" };
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 3; kind++) {
		sync();
		if (is(who)) master_dma(kind); else slave_txn(0);
		i2c_off();
		sync();
		char nm2[24]; int k = 0; const char *p = n[kind]; while (*p) nm2[k++] = *p++;
		nm2[k++] = '.'; nm2[k++] = is(who) ? 'm' : 's'; nm2[k] = 0;
		lg_print(nm2, who);
	}
}

// ------------------------------------------------------------------------------------------------ B11: bus errors, arbitration
/* the slave sees a START (kind 0) or a STOP (kind 1) made by the program of the other board in the middle of a data byte */
static void group_berr(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 2; kind++) {
		sync();
		if (is(who)) {
			i2c_cfg(24, 0, OWN, PE_ | ACK_);
			uint32_t s = wf(ADDR_, 5000); lg(s);
			if (s) lg(I2->STAR2);
			Delay_Us(150); st2();
			Delay_Us(150); st2();
			lg(I2->DATAR);
		} else {
			Delay_Us(100);
			bb_on(); Delay_Us(20);
			bb_start(); lg(bb_byte(OWN));
			bb_bit(1); bb_bit(0); bb_bit(1);
			if (kind == 0) { sda(1); bb_d(); scl(1); bb_d(); sda(0); bb_d(); scl(0); bb_d(); }      /* SDA falls while SCL is high */
			else { sda(0); bb_d(); scl(1); bb_d(); sda(1); bb_d(); }                       /* SDA rises while SCL is high */
			Delay_Us(150);
			bb_stop();
			lines(FLOAT_);
		}
		i2c_off();
		sync();
		lg_print(kind ? "berr.stop" : "berr.start", who);
	}
	/* the master (peripheral) sends 0xFE to nobody; the other board pulls SDA low in the low period before the third bit and keeps it 10 us (dly 0: the
	 * master sends 1 and sees 0), or for 2 us in the high period of the third bit, `dly - 1` us behind the rising edge it saw */
	for (int who = 0; who < 2; who++) for (int dly = 0; dly < 4; dly++) {
		sync();
		if (is(who)) {
			i2c_cfg(24, 240, 0, PE_);
			Delay_Us(20);
			rec_i2c(1);
			wr(&I2->CTLR1, PE_ | START_, 'S');
			if (wf(SB_, 3000)) wr(&I2->DATAR, 0xfe, 'a');
			Delay_Us(300);
			st2(); lg(I2->CTLR1); lg(get(SCL_) | get(SDA_) << 1);
			wr(&I2->CTLR1, I2->CTLR1 | STOP_, '1');
			Delay_Us(200);
			st2(); lg(I2->CTLR1); lg(get(SCL_) | get(SDA_) << 1);
			rec_end();
		} else {
			set(SDA_, 1); pin(SDA_, OD_);
			int t = 0;
			if (dly == 0) {
				for (int e = 0; e < 3; e++) { while (get(SCL_) && t < 400000) t++; if (e < 2) while (!get(SCL_) && t < 400000) t++; }
				Delay_Us(1); set(SDA_, 0); Delay_Us(10); set(SDA_, 1);
			} else {
				for (int e = 0; e < 3; e++) { while (get(SCL_) && t < 400000) t++; while (!get(SCL_) && t < 400000) t++; }
				if (dly > 1) Delay_Us(dly - 1);
				set(SDA_, 0); Delay_Us(2); set(SDA_, 1);
			}
			pin(SDA_, FLOAT_);
		}
		i2c_off();
		sync();
		char nm3[16] = "arlo.x"; nm3[5] = (char)('0' + dly);
		lg_print(nm3, who);
	}
}

// ------------------------------------------------------------------------------------------------ B12: BUSY with a master of the other board
/* the other board (peripheral master) sends START, an address of nobody, keeps SCL low for 500 us and sends STOP; this board: PE = 0, PE = 1 without an
 * address, PE = 1 with an address; in the last two it asks for a START while the bus is busy (recorded) */
static void group_busy(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 5; kind++) {
		sync();
		if (is(who)) {
			int pe = kind > 0, oa = kind == 2 || kind == 4 ? OWN : 0;
			if (pe) i2c_cfg(24, 240, oa, PE_ | ACK_); else { i2c_rst(); lines(AFOD_); }
			if (kind >= 3) rec_i2c(1);
			Delay_Us(50); lg(I2->STAR2);
			Delay_Us(200); lg(I2->STAR2); st();
			if (kind >= 3) {
				wr(&I2->CTLR1, PE_ | ACK_ | START_, 'S');
				uint32_t s = wf(SB_, 3000); lg(s); lg(I2->STAR2);
				if (s) { wr(&I2->DATAR, 0x10, 'a'); lg(wf(AF_F | ADDR_ | ARLO_ | BERR_, 3000)); I2->STAR1 = 0; wr(&I2->CTLR1, PE_ | STOP_, '1'); wbusy(3000); }
				Delay_Us(100);
				rec_end();
			} else {
				Delay_Us(700); lg(I2->STAR2); st();
			}
			st2();
			/* the START asked for during the busy bus: from the last rise of SCL (the STOP of the other master) to its falling SDA */
			if (kind >= 3) { uint32_t ts = rec_at('S', 0), td = rec_after('d', ts); uint32_t tc = 0; rq_start(); uint32_t t; int k; while ((k = rq_next(&t)) >= 0) if (t < td && rq_code(k, rq_.idx[k] - 1) == 'C') tc = t; lg(td - tc); }
		} else {
			i2c_cfg(24, 240, 0, PE_);
			Delay_Us(100);
			uint32_t s = m_addr(0x10);
			Delay_Us(500);
			I2->STAR1 = 0;
			m_stop();
			lg(s);
		}
		i2c_off();
		sync();
		char nm3[16] = "busy.x"; nm3[5] = (char)('0' + kind);
		lg_print(nm3, who);
	}
}

// ------------------------------------------------------------------------------------------------ B13: addresses
/* kind 0: 10 bit (write one byte, repeated START, read one byte); 1: the second address (ENDUAL); 2: general call with ENGC; 3: general call without */
static void slave_addr(int kind) {
	i2c_rst();
	I2->CTLR2 = 24;
	I2->OADDR1 = kind == 0 ? 0x8000 | 0x2a5 : OWN;
	if (kind == 1) I2->OADDR2 = 0x8b;
	I2->CTLR1 = (uint16_t)(PE_ | ACK_ | (kind == 2 ? 0x40 : 0));
	lines(AFOD_);
	for (int t = 0; t < 8; t++) {
		uint32_t s = wf(ADDR_ | RXNE_ | TXE_ | STOPF_ | AF_F, 4000);
		lg(s);
		if (!s) break;
		if (s & ADDR_) lg(I2->STAR2);
		else if (s & RXNE_) lg(I2->DATAR);
		else if (s & AF_F) { I2->STAR1 = 0; }
		else if (s & STOPF_) { I2->CTLR1 = I2->CTLR1; break; }
		else if (s & TXE_) I2->DATAR = 0xb1;
	}
	st2();
}
static void master_addr(int kind) {
	i2c_cfg(24, 240, 0, PE_ | ACK_);
	Delay_Us(150);
	uint32_t s;
	if (kind == 0) {
		I2->CTLR1 |= START_;
		lg(wf(SB_, 3000));
		I2->DATAR = 0xf4;
		lg(s = wf(ADD10_ | AF_F, 3000));
		if (s & ADD10_) { I2->DATAR = 0xa5; lg(s = wf(ADDR_ | AF_F, 3000)); lg(I2->STAR2); }
		I2->DATAR = 0x33;
		lg(wf(BTF_ | AF_F, 3000));
		I2->CTLR1 |= START_;
		lg(wf(SB_, 3000));
		I2->DATAR = 0xf5;
		lg(s = wf(ADDR_ | AF_F, 3000));
		I2->CTLR1 = PE_;
		lg(I2->STAR2);
		I2->CTLR1 = PE_ | STOP_;
		lg(wf(RXNE_, 3000)); lg(I2->DATAR);
	} else {
		lg(s = m_addr(kind == 1 ? 0x8a : 0));
		if (s & ADDR_) { lg(I2->STAR2); I2->DATAR = 0x44; lg(wf(BTF_ | AF_F, 3000)); }
		I2->CTLR1 |= STOP_;
	}
	wbusy(3000); st2();
}
static void group_addr(void) {
	static const char *const n[4] = { "addr.10bit", "addr.dual", "addr.gc", "addr.gc-off" };
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 4; kind++) {
		sync();
		if (is(who)) master_addr(kind); else slave_addr(kind);
		i2c_off();
		sync();
		char nm2[24]; int k = 0; const char *p = n[kind]; while (*p) nm2[k++] = *p++;
		nm2[k++] = '.'; nm2[k++] = is(who) ? 'm' : 's'; nm2[k] = 0;
		lg_print(nm2, who);
	}
	/* a master that addresses its own address */
	for (int who = 0; who < 2; who++) {
		sync();
		if (is(who)) { i2c_cfg(24, 240, OWN, PE_ | ACK_); Delay_Us(20); lg(m_addr(OWN)); lg(I2->STAR2); I2->STAR1 = 0; m_stop(); st2(); }
		i2c_off();
		sync();
		if (is(who)) lg_print("addr.own", who);
	}
}

// ------------------------------------------------------------------------------------------------ B14: PEC
static uint8_t crc8(uint8_t c, uint8_t v) { c ^= v; for (int i = 0; i < 8; i++) c = (uint8_t)(c & 0x80 ? c << 1 ^ 7 : c << 1); return c; }
static void group_pec(void) {
	/* kind 0: master (peripheral) sends 0x11 0x22 and the PEC to the slave (peripheral); 1, 2: the program of the other board sends them with the right PEC
	 * and with a wrong one; 3: the master reads 0x11 and the PEC from the slave */
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 5; kind++) {
		sync();
		if (is(who)) {
			if (kind == 4) {
				i2c_cfg(24, 240, 0, PE_ | ACK_);
				Delay_Us(150);
				uint32_t s = m_addr(OWN | 1); lg(s);
				if (s & ADDR_) {
					lg(I2->STAR2);
					lg(wf(BTF_, 3000));
					I2->CTLR1 = PE_;
					lg(I2->DATAR);
					lg(wf(BTF_, 3000));
					I2->CTLR1 = PE_ | STOP_;
					lg(I2->DATAR);
					lg(wf(RXNE_, 3000)); lg(I2->DATAR);
				}
				wbusy(3000); st2();
			} else if (kind == 0) {
				i2c_cfg(24, 240, 0, PE_ | ACK_ | 0x20);
				Delay_Us(150);
				uint32_t s = m_addr(OWN); lg(s);
				if (s & ADDR_) {
					lg(I2->STAR2);
					I2->DATAR = 0x11; lg(wf(TXE_, 3000)); lg(I2->STAR2);
					I2->DATAR = 0x22; lg(wf(TXE_, 3000)); lg(I2->STAR2);
					I2->CTLR1 |= PEC_; lg(I2->CTLR1);
					lg(wf(BTF_ | AF_F, 3000)); lg(I2->STAR2); lg(I2->CTLR1);
				}
				I2->CTLR1 |= STOP_; wbusy(3000); st2();
			} else if (kind == 3) {
				i2c_cfg(24, 240, 0, PE_ | ACK_ | 0x20 | POS_);
				Delay_Us(150);
				uint32_t s = m_addr(OWN | 1); lg(s);
				if (s & ADDR_) {
					lg(I2->STAR2);
					I2->CTLR1 = PE_ | 0x20 | POS_ | PEC_;
					lg(wf(BTF_, 3000)); lg(I2->STAR2);
					I2->CTLR1 |= STOP_;
					lg(I2->DATAR); lg(I2->DATAR);
				}
				wbusy(3000); st2();
			} else {
				Delay_Us(100);
				bb_on(); Delay_Us(20);
				uint8_t c = crc8(crc8(crc8(0, OWN), 0x11), 0x22);
				bb_start(); lg(bb_byte(OWN)); lg(bb_byte(0x11)); lg(bb_byte(0x22)); lg(bb_byte(kind == 1 ? c : c ^ 1)); bb_stop();
				lines(FLOAT_);
				lg(c);
			}
		} else {
			i2c_cfg(24, 0, OWN, PE_ | ACK_ | 0x20);
			uint32_t s = wf(ADDR_, 5000); lg(s);
			if (s) lg(I2->STAR2);
			if (kind == 4) {
				I2->DATAR = 0x11;
				lg(wf(TXE_, 3000)); lg(I2->STAR2);
				I2->DATAR = 0x22;
				lg(wf(TXE_, 3000)); lg(I2->STAR2);
				I2->CTLR1 |= PEC_;
				lg(wf(AF_F, 3000)); lg(I2->STAR2);
				Delay_Us(100);
			} else if (kind == 3) {
				I2->DATAR = 0x11;
				lg(wf(TXE_, 3000)); lg(I2->STAR2);
				I2->CTLR1 |= PEC_;
				lg(wf(AF_F | TXE_, 3000));
				Delay_Us(100);
			} else {
				/* PEC is set behind the last data byte: the next one is the PEC */
				lg(wf(RXNE_, 3000)); lg(I2->DATAR); lg(I2->STAR2);
				lg(wf(RXNE_, 3000)); lg(I2->DATAR); lg(I2->STAR2);
				I2->CTLR1 |= PEC_; lg(I2->CTLR1);
				lg(wf(RXNE_ | STOPF_ | 0x1000, 3000)); lg(I2->DATAR); lg(I2->STAR2);
				Delay_Us(100);
			}
			st2(); lg(I2->CTLR1);
		}
		i2c_off();
		sync();
		char nm3[16] = "pec.x"; nm3[4] = (char)('0' + kind);
		lg_print(nm3, who);
	}
}

// ------------------------------------------------------------------------------------------------ B15: input filter
/* The program of the other board sends the address and 0xA5 to the slave; in the high period of bit 6 (value 0) it pulls SCL low for n cycles (kind 0), or
 * in the high period of bit 7 (value 1) SDA (kind 1). The slave prints n=DATAR/STAR1. */
static void group_filter(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 2; kind++) {
		if (is(who)) id2(kind ? "filter.sda" : "filter.scl", who);
		for (int n = 1; n <= 12; n++) {
			sync();
			if (is(who)) {
				i2c_cfg(24, 0, OWN, PE_ | ACK_);
				if (wf(ADDR_, 4000)) (void)I2->STAR2;
				Delay_Us(400);
				uint32_t s = I2->STAR1;
				D(n); C('='); H(I2->DATAR); C('/'); H(s); C(' '); cont();
			} else {
				Delay_Us(100);
				bb_on(); Delay_Us(20);
				bb_start(); bb_byte(OWN);
				uint32_t pm = kind ? 1u << 1 : 1u << 2;
				if (kind) { sda(1); bb_d(); scl(1); Delay_Us(2); }
				else { bb_bit(1); sda(0); bb_d(); scl(1); Delay_Us(2); }
				j_start(); j_w(&GPIOC->BCR, pm); j_wait(n - 1); j_w(&GPIOC->BSHR, pm); j_go();
				Delay_Us(2); scl(0); Delay_Us(3);
				for (int i = kind ? 6 : 5; i >= 0; i--) bb_bit((0xa5 >> i) & 1);
				bb_bit(1);
				bb_stop();
				lines(FLOAT_);
			}
			i2c_off();
			sync();
		}
		if (is(who)) E();
	}
}

// ------------------------------------------------------------------------------------------------ B16: SWRST and PE = 0 in a transfer
static void group_swrst(void) {
	/* the master in the address byte (0xAA, 100 us after the write): PE = 0 (kind 0) or SWRST (kind 1); the slave stretching after ADDR: PE = 0 (kind 2) */
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 3; kind++) {
		sync();
		if (is(who)) {
			if (kind < 2) {
				i2c_cfg(24, 240, 0, PE_);
				Delay_Us(20);
				rec_i2c(1);
				wr(&I2->CTLR1, PE_ | START_, 'S');
				if (wf(SB_, 3000)) wr(&I2->DATAR, 0xaa, 'a');
				Delay_Us(100);
				if (kind == 0) wr(&I2->CTLR1, 0, '1');
				else { wr(&I2->CTLR1, SWRST_, '1'); st2(); lg(I2->CTLR1); wr(&I2->CTLR1, 0, '1'); }
				Delay_Us(50);
				st2(); lg(I2->CTLR1); lg(get(SCL_) | get(SDA_) << 1);
				I2->CTLR1 = PE_; Delay_Us(20); st2();
				rec_end();
			} else {
				i2c_cfg(24, 0, OWN, PE_ | ACK_);
				rec_i2c(1);
				lg(wf(ADDR_, 4000));
				Delay_Us(50);
				wr(&I2->CTLR1, 0, '1');
				Delay_Us(50); st2(); lg(get(SCL_) | get(SDA_) << 1);
				I2->CTLR1 = PE_ | ACK_; Delay_Us(20); st2();
				Delay_Us(400); st2();
				rec_end();
			}
			if (kind < 2) { char nm2[16] = "A.swrst.x"; nm2[0] = (char)('A' + who); nm2[8] = (char)('0' + kind); rec_print(nm2); }
		} else if (kind == 2) {
			Delay_Us(100);
			bb_on(); Delay_Us(20);
			bb_start(); lg(bb_byte(OWN)); lg(bb_byte(0x5a)); bb_stop();
			lines(FLOAT_);
		}
		i2c_off();
		sync();
		char nm3[16] = "swrst.x"; nm3[6] = (char)('0' + kind);
		lg_print(nm3, who);
	}
}

// ------------------------------------------------------------------------------------------------ B17: mapping 1x (SCL PC5, SDA PC6)
/* The slave on PC5 / PC6; the other board is the master by program, with the pull-ups of its pins (low: output 0, released: input with pull-up), slowly. Then
 * the master (peripheral) on PC5 / PC6 sends an address of nobody against the pull-ups of the other board; it records SCL on TIM2 CH1 (mapping 01). */
static void od(int p, int v) { if (v) { set(p, 1); pin(p, PULL_); } else { set(p, 0); pin(p, OUT_); } }
static void q_d(void) { Delay_Us(20); }
static int q_bit(int b) { od(PC_(6), b); q_d(); od(PC_(5), 1); for (int t = 0; !get(PC_(5)) && t < 100000; t++) {} q_d(); int v = get(PC_(6)); od(PC_(5), 0); q_d(); return v; }
static void group_remap(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 2; kind++) {
		sync();
		if (is(who) == (kind == 0)) {
			if (kind == 0) Delay_Us(100);
			AFIO->PCFR1 = 1u << 22;
			i2c_rst();
			I2->CTLR2 = 24; I2->OADDR1 = OWN; I2->CKCFGR = 2400;
			I2->CTLR1 = PE_ | ACK_;
			pin(PC_(5), AFOD_); pin(PC_(6), AFOD_);
			if (kind == 0) {
				uint32_t s = wf(ADDR_, 20000); lg(s);
				if (s) lg(I2->STAR2);
				lg(wf(RXNE_, 20000)); lg(I2->DATAR);
				Delay_Us(400); st2();
			} else {
				Delay_Us(100);
				timers_reset();
				TIM2->CHCTLR1 = 1; TIM2->CCER = 1; /* not needed for the count: the falling edges of SCL are counted by the flag */
				lg(m_addr(0x10)); st2();
				I2->STAR1 = 0; m_stop(); st2();
			}
			i2c_off();
			pin(PC_(5), FLOAT_); pin(PC_(6), FLOAT_);
			AFIO->PCFR1 = 0;
		} else {
			if (kind == 0) {
				od(PC_(5), 1); od(PC_(6), 1);
				Delay_Us(300);
				od(PC_(6), 0); q_d(); od(PC_(5), 0); q_d();
				for (int i = 7; i >= 0; i--) q_bit((OWN >> i) & 1);
				lg(q_bit(1));
				for (int i = 7; i >= 0; i--) q_bit((0x5c >> i) & 1);
				lg(q_bit(1));
				od(PC_(6), 0); q_d(); od(PC_(5), 1); q_d(); od(PC_(6), 1); q_d();
			} else {
				od(PC_(5), 1); od(PC_(6), 1);
				/* count the falling edges of SCL */
				int n = 0, last = 1;
				for (int t = 0; t < 300000; t++) { int v = get(PC_(5)); if (!v && last) n++; last = v; }
				lg(n);
			}
			pin(PC_(5), FLOAT_); pin(PC_(6), FLOAT_);
		}
		sync();
		lg_print(kind ? "remap.master" : "remap.slave", who);
	}
}

// ------------------------------------------------------------------------------------------------ D5: analog mode on SCL and SDA
/* each board alone, its slave enabled: SCL to analog and back, SDA to analog and back (the lines stay high through the pull-ups) */
static void group_analog(void) {
	for (int who = 0; who < 2; who++) {
		sync();
		if (is(who)) {
			i2c_cfg(24, 0, OWN, PE_ | ACK_);
			Delay_Us(20); st2();
			pin(SDA_, ANALOG_); Delay_Us(20); st2();
			pin(SDA_, AFOD_); Delay_Us(20); st2();
			pin(SCL_, ANALOG_); Delay_Us(20); st2();
			pin(SCL_, AFOD_); Delay_Us(20); st2();
			pin(SCL_, ANALOG_); Delay_Us(20); pin(SDA_, ANALOG_); Delay_Us(20); st2();
			pin(SDA_, AFOD_); Delay_Us(20); pin(SCL_, AFOD_); Delay_Us(20); st2();
			i2c_off();
		}
		sync();
		if (is(who)) lg_print("analog", who);
	}
}
#endif

int main() {
	link_start();
	RCC->APB1PCENR |= RCC_APB1Periph_I2C1;
	hsi_ratio();
#if PART == 1
	group_rise();
	group_regs();
	group_master();
	group_slave();
	group_nostretch();
	group_sample();
	group_stretched();
#elif PART == 2
	group_txn();
	group_dma();
	group_berr();
	group_busy();
	group_addr();
	group_pec();
	group_filter();
	group_swrst();
	group_remap();
	group_analog();
#endif
	link_end();
}
