// What SPI1 does on the CH32V003 between two wired boards (docs/PRUZKUM-PERIFERII.md 9, group C and A2; D5 for SCK, MOSI and NSS). One image for both
// boards, the role from the UID (link.h); each board prints what it measured:
//   SPIPROBE <case> <values>
// Pins (mapping 0): NSS PC1 (5.1 kOhm pull-up on board A), SCK PC5, MOSI PC6, MISO PC7, each wired to the same pin of the other board. The counterpart is the
// SPI1 of the other board or a master made by its program on push-pull GPIO ("bit-bang", only on pins that this board has as inputs).
// Traces (the master alone): the case is run again for every cycle k behind the write of DATAR, the pins and STATR are read k cycles later; printed is every
// change as k=<pins>/<STATR & 0x83>, pins: bit 0 NSS, bit 1 SCK, bit 2 MOSI. Recordings (link.h): TIM1 mapping 11 captures SCK (CH3, PC5) and MISO (CH2,
// PC7); K and k are the rising and the falling edge of SCK, M and m of MISO.
// PART 1: registers, idle levels, traces of the master, the slave against a program (MISO delay, sampling), speed with DMA. PART 2: underrun, MISO levels,
// NSS, MODF, flags of the slave, overrun, CRC, one-line and receive-only modes, analog mode.
#ifndef PART
#define PART 1
#endif
#define PROBE_NAME "SPIPROBE"
#define SEQ_A0 SPI1_BASE
#define SEQ_A0_LOW TIM1_BASE
#define SEQ_MAX 60
#define SEQ_INPLACE
#define NCAP 48
#include "../probe_common/link.h"

#define SP1 SPI1
#define NSS_ PC_(1)
#define SCK_ PC_(5)
#define MOSI_ PC_(6)
#define MISO_ PC_(7)
#define CPHA_ 0x0001
#define CPOL_ 0x0002
#define MSTR_ 0x0004
#define SPE_ 0x0040
#define LSB_ 0x0080
#define SSI_ 0x0100
#define SSM_ 0x0200
#define RXONLY_ 0x0400
#define DFF_ 0x0800
#define CRCNEXT_ 0x1000
#define CRCEN_ 0x2000
#define BIDIOE_ 0x4000
#define BIDIMODE_ 0x8000
#define BR(n) ((n) << 3)
#define RXNE_ 0x01
#define TXE_ 0x02
#define CRCERR_ 0x10
#define MODF_ 0x20
#define OVR_ 0x40
#define BSY_ 0x80
#define HSCR_ R16(SPI1_BASE + 0x24)

__attribute__((unused)) static int is(int who) { return roleA ? who == 0 : who == 1; }
static const char *const AB[2] = { "A.", "B." };
__attribute__((unused)) static void id2(const char *what, int who) { S(PROBE_NAME " "); S(AB[who]); S(what); C(' '); }
static void spi_rst(void) { RCC->APB2PRSTR |= RCC_SPI1RST; RCC->APB2PRSTR &= ~RCC_SPI1RST; }
static void pins_in(void) { pin(NSS_, FLOAT_); pin(SCK_, FLOAT_); pin(MOSI_, FLOAT_); pin(MISO_, FLOAT_); }
/* the pins of a master (SCK, MOSI outputs of the peripheral, NSS too with SSOE) or of a slave (MISO) */
static void pins_master(int ssoe) { pin(SCK_, AF_); pin(MOSI_, AF_); pin(MISO_, FLOAT_); pin(NSS_, ssoe ? AF_ : FLOAT_); }
static void pins_slave(void) { pin(SCK_, FLOAT_); pin(MOSI_, FLOAT_); pin(MISO_, AF_); pin(NSS_, FLOAT_); }
/* the passive side of a trace: inputs with pull-downs, NSS (pull-up on board A) only an input */
static void pins_passive(void) { set(SCK_, 0); set(MOSI_, 0); set(MISO_, 0); pin(SCK_, PULL_); pin(MOSI_, PULL_); pin(MISO_, PULL_); pin(NSS_, FLOAT_); }
static void spi_off(void) { spi_rst(); pins_in(); HSCR_ = 0; }
static uint32_t ws(uint32_t m, int us) { for (int t = 0; t < us * 5; t++) { uint32_t s = SP1->STATR; if (s & m) return s; } return 0; }

/* the recorder on SCK and MISO (TIM1 mapping 11) */
__attribute__((unused)) static void rec_spi(int miso) {
	timers_reset();
	AFIO->PCFR1 = 3u << 6;
	rec_begin(TIM1);
	rec_in(3, 1, 0, DMA1_Channel6, 'K');
	rec_in(4, 2, 1, DMA1_Channel4, 'k');
	if (miso) { rec_in(2, 1, 0, DMA1_Channel3, 'M'); rec_in(1, 2, 1, DMA1_Channel2, 'm'); }
	rec_go();
}

// ------------------------------------------------------------------------------------------------ bit-bang master (push-pull: the other board has the pins as inputs)
static int bb_us = 3;
static uint16_t bb_mode; /* CPOL | CPHA */
static void bb_on(void) {
	set(NSS_, 1); set(SCK_, bb_mode & CPOL_ ? 1 : 0); set(MOSI_, 0);
	pin(NSS_, OUT_); pin(SCK_, OUT_); pin(MOSI_, OUT_);
	set(MISO_, 0); pin(MISO_, FLOAT_);
}
static void bb_sck(int active) { set(SCK_, (bb_mode & CPOL_ ? 1 : 0) ^ active); }
static void bb_w(void) { Delay_Us(bb_us); }
/* one word of n bits, MSB first: what MISO gave */
static uint32_t bb_word(uint32_t v, int n) {
	uint32_t r = 0;
	for (int i = n - 1; i >= 0; i--) {
		int b = (v >> i) & 1;
		if (!(bb_mode & CPHA_)) { set(MOSI_, b); bb_w(); bb_sck(1); r = r << 1 | (uint32_t)get(MISO_); bb_w(); bb_sck(0); }
		else { bb_sck(1); set(MOSI_, b); bb_w(); bb_sck(0); r = r << 1 | (uint32_t)get(MISO_); bb_w(); }
	}
	return r;
}
static void bb_off(void) { pins_in(); }

static uint8_t tb[8], rb[8];
#if PART == 1
// ------------------------------------------------------------------------------------------------ C1: registers
static void group_regs(void) {
	sync();
	volatile uint32_t *w = (volatile uint32_t *)SPI1_BASE;
	spi_rst();
	id("regs.reset"); for (int i = 0; i < 12; i++) HS(w[i]); E();
	id("regs.ones");
	for (int i = 0; i < 12; i++) { spi_rst(); w[i] = i == 0 ? 0xffbf : 0xffff; HS(w[i]); }
	E();
	spi_rst();
	id("regs.c1"); for (int b = 0; b < 16; b++) { if (b == 6) continue; spi_rst(); w[0] = 1u << b; H(w[0]); C(' '); } E();
	/* STATR written: 0, ones; HSCR read back */
	spi_rst(); id("regs.statr"); w[2] = 0; HS(w[2]); w[2] = 0xffff; HS(w[2]); HSCR_ = 1; HS(HSCR_); HS(w[9]); E();
	spi_off();
	sync();
}

// ------------------------------------------------------------------------------------------------ A2: idle levels
/* The tested board puts SCK, MOSI and MISO into the alternate function (push-pull) in a configuration; the other board reads each pin with a pull-up and
 * with a pull-down: 1, 0 or z (nobody drives) for SCK, MOSI, MISO. */
static void group_idle(void) {
	static const uint16_t cfg[7] = { 0, MSTR_, MSTR_ | CPOL_, MSTR_ | SPE_ | SSM_ | SSI_, MSTR_ | CPOL_ | SPE_ | SSM_ | SSI_, SPE_ | SSM_ | SSI_, SPE_ | SSM_ };
	for (int who = 0; who < 2; who++) {
		if (!is(who)) id2("idle", who);
		for (int k = 0; k < 8; k++) {
			sync();
			if (is(who)) {
				spi_rst();
				if (k == 7) RCC->APB2PCENR &= ~RCC_APB2Periph_SPI1;
				else SP1->CTLR1 = cfg[k];
				pin(SCK_, AF_); pin(MOSI_, AF_); pin(MISO_, AF_);
			}
			Delay_Us(50);
			sync();
			if (!is(who)) {
				static const uint8_t p[3] = { SCK_, MOSI_, MISO_ };
				for (int i = 0; i < 3; i++) {
					int v[2];
					for (int u = 0; u < 2; u++) { set(p[i], !u); pin(p[i], PULL_); Delay_Us(20); v[u] = get(p[i]); }
					pin(p[i], FLOAT_);
					C(v[0] == v[1] ? (char)('0' + v[0]) : v[0] ? 'z' : '?');
				}
				C(' ');
			}
			sync();
			if (is(who)) { pins_in(); RCC->APB2PCENR |= RCC_APB2Periph_SPI1; spi_off(); }
		}
		if (!is(who)) E();
	}
}

// ------------------------------------------------------------------------------------------------ C2, C3, C4, C10: traces of the master
static struct { uint16_t c1, c2, w1, w2, gap, hs; uint8_t start_spe; } tr;
static void tr_get(int k) {
	spi_rst();
	HSCR_ = tr.hs;
	SP1->CTLR2 = tr.c2;
	pins_master(tr.c2 & 4);
	if (!tr.start_spe) SP1->CTLR1 = tr.c1;
	else SP1->CTLR1 = tr.c1 & ~SPE_;
	Delay_Us(2);
	j_start();
	if (tr.start_spe) j_w(&SP1->CTLR1, tr.c1);
	else {
		j_w(&SP1->DATAR, tr.w1);
		if (tr.gap) { j_wait(tr.gap - 1); j_w(&SP1->DATAR, tr.w2); }
	}
	j_wait(k);
	j_r(&GPIOC->INDR); j_r(&SP1->STATR);
	j_go();
	nkey_ = 2;
	key_[0] = ((r[0] >> 1) & 1) | ((r[0] >> 4) & 6);
	key_[1] = r[1] & 0x83;
	SP1->CTLR1 = 0;
}
static const struct { const char *n; uint16_t c1, c2, w1, w2, gap, len; uint8_t hs, spe; } tcfg[] = {
	{ "t.br0", MSTR_ | SPE_ | SSM_ | SSI_, 0, 0xa5, 0, 0, 40, 0, 0 },
	{ "t.br1", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1), 0, 0xa5, 0, 0, 60, 0, 0 },
	{ "t.br2", MSTR_ | SPE_ | SSM_ | SSI_ | BR(2), 0, 0xa5, 0, 0, 90, 0, 0 },
	{ "t.br3", MSTR_ | SPE_ | SSM_ | SSI_ | BR(3), 0, 0xa5, 0, 0, 160, 0, 0 },
	{ "t.br7", MSTR_ | SPE_ | SSM_ | SSI_ | BR(7), 0, 0xa5, 0, 0, 2200, 0, 0 },
	{ "t.mode1", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | CPHA_, 0, 0xa5, 0, 0, 60, 0, 0 },
	{ "t.mode2", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | CPOL_, 0, 0xa5, 0, 0, 60, 0, 0 },
	{ "t.mode3", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | CPOL_ | CPHA_, 0, 0xa5, 0, 0, 60, 0, 0 },
	{ "t.16", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | DFF_, 0, 0xa5c3, 0, 0, 100, 0, 0 },
	{ "t.lsb", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | LSB_, 0, 0x0b, 0, 0, 60, 0, 0 },
	{ "t.lsb16", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | LSB_ | DFF_, 0, 0x000b, 0, 0, 100, 0, 0 },
	{ "t.two", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1), 0, 0xa5, 0x3c, 4, 100, 0, 0 },
	{ "t.two0", MSTR_ | SPE_ | SSM_ | SSI_, 0, 0xa5, 0x3c, 2, 60, 0, 0 },
	{ "t.late", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1), 0, 0xa5, 0x3c, 33, 100, 0, 0 },
	{ "t.ssoe", MSTR_ | SPE_ | BR(1), 4, 0xa5, 0, 0, 60, 0, 0 },
	{ "t.bidi", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | BIDIMODE_ | BIDIOE_, 0, 0xa5, 0, 0, 60, 0, 0 },
	{ "t.hsrxen", MSTR_ | SPE_ | SSM_ | SSI_, 0, 0xa5, 0, 0, 40, 1, 0 },
	{ "t.rxonly", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | RXONLY_, 0, 0, 0, 0, 90, 0, 1 },
	{ "t.bidirx", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1) | BIDIMODE_, 0, 0, 0, 0, 90, 0, 1 },
	{ "t.spe", MSTR_ | SPE_ | SSM_ | SSI_ | BR(1), 0, 0, 0, 0, 30, 0, 1 },
};
static void group_trace(void) {
	for (int who = 0; who < 2; who++) {
		sync();
		if (is(who)) {
			for (unsigned i = 0; i < sizeof(tcfg) / sizeof(tcfg[0]); i++) {
				tr.c1 = tcfg[i].c1; tr.c2 = tcfg[i].c2; tr.w1 = tcfg[i].w1; tr.w2 = tcfg[i].w2; tr.gap = tcfg[i].gap; tr.hs = tcfg[i].hs; tr.start_spe = tcfg[i].spe;
				scan_step = tcfg[i].len > 200 ? 8 : 1; chg_max = 60;
				char nm2[20]; int n = 0; const char *s = AB[who]; while (*s) nm2[n++] = *s++;
				s = tcfg[i].n; while (*s) nm2[n++] = *s++;
				nm2[n] = 0;
				scan(nm2, tr_get, 0, tcfg[i].len);
			}
			spi_off();
			scan_step = 4; chg_max = 99;
		} else pins_passive();
		sync();
		pins_in();
	}
}

// ------------------------------------------------------------------------------------------------ C5: the slave against a master by program
/* the slave (SSM = 0: NSS from the pin) sends 0x5A, 0xC3 and records SCK and MISO; the master (program) sends 0x96, 0x0F in mode m. Printed: the delay of the
 * MISO edges behind the edge of SCK before them, the words. */
static uint32_t got[4];
static void mm_miso(mm_t *m) {
	rq_start();
	uint32_t t, tk = 0xffffffffu;
	int k;
	while ((k = rq_next(&t)) >= 0) {
		char c = rq_code(k, rq_.idx[k] - 1);
		if (c == 'k' || c == 'K') tk = t;
		else if ((c == 'm' || c == 'M') && tk != 0xffffffffu && t - tk < 100) mm_add(m, (int)(t - tk));
	}
}
static void group_slave(void) {
	for (int who = 0; who < 2; who++) {
		for (int mode = 0; mode < 4; mode++) {
			mm_t mm; mm_clr(&mm);
			for (int rep = 0; rep < 4; rep++) {
				sync();
				if (is(who)) {
					spi_rst();
					SP1->CTLR1 = (uint16_t)mode;
					SP1->DATAR = 0x5a;
					SP1->CTLR1 = (uint16_t)(mode | SPE_);
					pins_slave();
					rec_spi(1);
					got[0] = ws(RXNE_, 3000) ? SP1->DATAR : 0x100;
					SP1->DATAR = 0xc3;
					got[1] = ws(RXNE_, 3000) ? SP1->DATAR : 0x100;
					Delay_Us(50);
					rec_end();
					mm_miso(&mm);
					spi_off();
				} else {
					bb_mode = (uint16_t)mode; bb_on();
					Delay_Us(100);
					set(NSS_, 0); Delay_Us(5);
					got[0] = bb_word(0x96, 8);
					Delay_Us(20);
					got[1] = bb_word(0x0f, 8);
					Delay_Us(5); set(NSS_, 1);
					Delay_Us(20);
					bb_off();
				}
				sync();
			}
			id2("slave.words", who); C('m'); D(mode); C(' '); H(got[0]); C(' '); H(got[1]);
			if (is(who)) { S(" miso="); mm_print(&mm); }
			E();
		}
	}
}

/* C5: when the slave samples MOSI (mode 0, sampling at the rising edge of SCK): the master (program) sends 0x00 and raises MOSI for bit 4 k cycles behind
 * the rising edge of SCK (k < 0: before); the slave prints k=word. Mode 1 (sampling at the falling edge) likewise. */
static void group_sample(void) {
	for (int who = 0; who < 2; who++) for (int mode = 0; mode < 2; mode++) {
		if (is(who)) id2(mode ? "sample.m1" : "sample.m0", who);
		for (int k = -6; k <= 6; k++) {
			sync();
			if (is(who)) {
				spi_rst();
				SP1->CTLR1 = (uint16_t)(mode | SPE_);
				pins_slave();
				uint32_t v = ws(RXNE_, 3000) ? SP1->DATAR : 0x100;
				D(k); C('='); H(v); C(' ');
				spi_off();
			} else {
				bb_mode = (uint16_t)mode; bb_on();
				Delay_Us(50);
				set(NSS_, 0); Delay_Us(5);
				bb_word(0, 3);
				/* bit 4: MOSI rises k cycles behind the sampling edge (mode 0: the first, rising edge; mode 1: the second, falling edge) */
				uint32_t sk = 1u << 5, mo = 1u << 6;
				if (mode == 1) { set(SCK_, 1); bb_w(); }
				uint32_t edge = mode == 0 ? sk : sk << 16;
				j_start();
				if (k < 0) { j_w(&GPIOC->BSHR, mo); j_wait(-k - 1); j_w(&GPIOC->BSHR, edge); }
				else if (k == 0) j_w(&GPIOC->BSHR, mo | edge);
				else { j_w(&GPIOC->BSHR, edge); j_wait(k - 1); j_w(&GPIOC->BSHR, mo); }
				j_go();
				bb_w();
				if (mode == 0) { set(SCK_, 0); bb_w(); }
				set(MOSI_, 0);
				bb_word(0, 4);
				Delay_Us(5); set(NSS_, 1);
				bb_off();
			}
			sync();
		}
		if (is(who)) E();
	}
}

// ------------------------------------------------------------------------------------------------ C6, C14: speed, HSRXEN, DMA
/* the master (peripheral, BR 0 … 3, with HSRXEN or without) and the slave (SSM, SSI = 0) both move 8 bytes by DMA (TX channel 3, RX channel 2): the bytes
 * that arrived on each side */
/* rx, tx: the channels are used; p16: the peripheral side is 16 bit */
static void spi_dma(int n, int rx, int tx, int p16) {
	uint32_t ps = p16 ? DMA_CFGR1_PSIZE_0 : 0;
	DMA1_Channel3->CFGR = 0; DMA1_Channel3->PADDR = (uint32_t)&SP1->DATAR; DMA1_Channel3->MADDR = (uint32_t)tb; DMA1_Channel3->CNTR = (uint16_t)n;
	DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)&SP1->DATAR; DMA1_Channel2->MADDR = (uint32_t)rb; DMA1_Channel2->CNTR = (uint16_t)n;
	if (rx) DMA1_Channel2->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_PL | ps | DMA_CFGR1_EN;
	if (tx) DMA1_Channel3->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_DIR | ps | DMA_CFGR1_EN;
}
static void group_speed(void) {
	/* k 6: the master writes by the CPU (TXE); 7: the master only transmits by DMA; 8: both sides with a 16 bit peripheral side (BR 3) */
	/* k 9: the master by the CPU, the slave reads by the CPU; 10: the same with the slave reading by DMA only */
	for (int who = 0; who < 2; who++) for (int k = 0; k < 11; k++) {
		int br = k < 4 ? k : k < 6 ? 0 : 3, hs = k == 4 || k == 5, mcpu = k == 6 || k >= 9;
		for (int i = 0; i < 8; i++) { tb[i] = (uint8_t)(is(who) ? 0x91 + 0x11 * i : 0x18 + 0x21 * i); rb[i] = 0; }
		sync();
		if (is(who)) {
			spi_rst();
			HSCR_ = (uint16_t)hs;
			SP1->CTLR1 = (uint16_t)(MSTR_ | SSM_ | SSI_ | BR(br) | (k == 5 ? CPHA_ : 0));
			pins_master(0);
			Delay_Us(150);
			SP1->CTLR2 = (uint16_t)(mcpu ? 0 : k == 7 ? 2 : 3);
			spi_dma(8, k < 6 || k == 8, !mcpu, k == 8);
			SP1->CTLR1 |= SPE_;
			if (mcpu) for (int i = 0; i < 8; i++) { ws(TXE_, 300); SP1->DATAR = tb[i]; }
			Delay_Us(100);
		} else {
			spi_rst();
			SP1->CTLR1 = (uint16_t)(SSM_ | (k == 5 ? CPHA_ : 0));
			SP1->CTLR2 = (uint16_t)(k == 9 ? 0 : k == 10 ? 1 : 3);
			spi_dma(8, k != 9, k < 9, k == 8);
			SP1->CTLR1 |= SPE_;
			pins_slave();
			if (k == 9) { for (int i = 0; i < 8; i++) rb[i] = ws(RXNE_, 400) ? (uint8_t)SP1->DATAR : 0xee; }
			else Delay_Us(400);
		}
		uint32_t st = SP1->STATR, left = DMA1_Channel2->CNTR;
		DMA1_Channel2->CFGR = DMA1_Channel3->CFGR = 0;
		spi_off();
		sync();
		static const char *const n[11] = { "speed.br0", "speed.br1", "speed.br2", "speed.br3", "speed.hsrxen", "speed.hsrxen-m1", "speed.cpu", "speed.txonly", "speed.p16", "speed.cpu-cpu", "speed.cpu-dma" };
		char nm2[24]; int q = 0; const char *s = n[k]; while (*s) nm2[q++] = *s++;
		nm2[q++] = '.'; nm2[q++] = is(who) ? 'm' : 's'; nm2[q] = 0;
		id2(nm2, who);
		for (int i = 0; i < 8; i++) H(rb[i]), C(i < 7 ? '/' : ' ');
		H(st); C(' '); D((int)left); E();
	}
}
#elif PART == 2
static uint32_t lgb[48];
static int nlg;
static void lg(uint32_t v) { if (nlg < 48) lgb[nlg++] = v; }
static void lg_print(const char *what, int who) {
	id2(what, who);
	for (int i = 0; i < nlg; i++) { H(lgb[i]); if (i + 1 < nlg) C('/'); cont(); }
	E();
	nlg = 0;
}
/* the level of the pin p of the other board: read with a pull-up and with a pull-down */
static char lvl(int p) {
	int v[2];
	for (int u = 0; u < 2; u++) { set(p, !u); pin(p, PULL_); Delay_Us(10); v[u] = get(p); }
	pin(p, FLOAT_);
	return v[0] == v[1] ? (char)('0' + v[0]) : v[0] ? 'z' : '?';
}
static void slave_on(uint16_t c1) { spi_rst(); SP1->CTLR1 = c1; SP1->CTLR1 = c1 | SPE_; pins_slave(); }
static void name2(char *d, const char *a, int who) { int n = 0; while (*a) d[n++] = *a++; d[n++] = '.'; d[n++] = is(who) ? 'm' : 's'; d[n] = 0; }

// ------------------------------------------------------------------------------------------------ C7, C8, C9: underrun, MISO levels, NSS
static void group_slave2(void) {
	for (int who = 0; who < 2; who++) {
		/* C7: a slave that was never written sends ...; one written once (0x96) sends it, then ...; the slave received 0x3C, 0x5A before */
		for (int kind = 0; kind < 2; kind++) {
			sync();
			if (!is(who)) {
				slave_on(0);
				if (kind) SP1->DATAR = 0x96;
				for (int i = 0; i < 3; i++) { if (ws(RXNE_, 3000)) lg(SP1->DATAR); }
				lg(SP1->STATR);
			} else {
				bb_mode = 0; bb_on(); Delay_Us(50);
				set(NSS_, 0); Delay_Us(5);
				lg(bb_word(0x3c, 8)); Delay_Us(20); lg(bb_word(0x5a, 8)); Delay_Us(20); lg(bb_word(0x11, 8));
				Delay_Us(5); set(NSS_, 1); bb_off();
			}
			spi_off();
			sync();
			char n[24]; name2(n, kind ? "underrun1" : "underrun0", who); lg_print(n, who);
		}
		/* C8: MISO of the slave (0xA5 written): NSS high; NSS low before the clocks; between the words; after the last bit; NSS high again. The master by
		 * program reads it with its pulls. */
		sync();
		if (!is(who)) {
			slave_on(0);
			SP1->DATAR = 0xa5;
			ws(RXNE_, 3000); (void)SP1->DATAR; SP1->DATAR = 0x0f;
			ws(RXNE_, 3000); (void)SP1->DATAR;
			Delay_Us(300);
		} else {
			bb_mode = 0; bb_on(); Delay_Us(40);
			C(lvl(MISO_));
			set(NSS_, 0); Delay_Us(20); C(lvl(MISO_));
			bb_word(0, 8); Delay_Us(5); C(lvl(MISO_));
			bb_word(0, 7); bb_sck(1); bb_w(); bb_sck(0); /* the last bit: MOSI unchanged */
			Delay_Us(5); C(lvl(MISO_));
			set(NSS_, 1); Delay_Us(20); C(lvl(MISO_));
			bb_off();
		}
		spi_off();
		sync();
		if (is(who)) { char n0[24]; int k = 0; const char *p = "A.miso-levels "; while (*p) n0[k++] = *p++; n0[k] = 0; n0[0] = (char)('A' + who);
			/* the levels are in the line buffer already: print them behind the name */
			char tmp[8]; int m = len_; for (int i = 0; i < m && i < 7; i++) tmp[i] = line_[i]; len_ = 0;
			S(PROBE_NAME " "); S(n0); for (int i = 0; i < m && i < 7; i++) C(tmp[i]); E(); }
		/* C9: NSS rises after 4 bits of 0xF0 and falls again, then 8 bits of 0x0F; the slave's words and STATR */
		sync();
		if (!is(who)) {
			slave_on(0);
			SP1->DATAR = 0x81;
			for (int i = 0; i < 2; i++) { if (ws(RXNE_, 3000)) lg(SP1->DATAR); else lg(0x100); }
			lg(SP1->STATR);
		} else {
			bb_mode = 0; bb_on(); Delay_Us(50);
			set(NSS_, 0); Delay_Us(5);
			lg(bb_word(0xf, 4));
			Delay_Us(5); set(NSS_, 1); Delay_Us(20); set(NSS_, 0); Delay_Us(5);
			lg(bb_word(0x0f, 8)); lg(bb_word(0x55, 8));
			Delay_Us(5); set(NSS_, 1); bb_off();
		}
		spi_off();
		sync();
		{ char n[24]; name2(n, "nss-mid", who); lg_print(n, who); }
		/* C9: MODF: a master without SSOE (NSS from the pin), the other board pulls NSS low (push-pull) and releases it */
		sync();
		if (is(who)) {
			spi_rst();
			SP1->CTLR1 = MSTR_ | SPE_ | BR(3);
			pin(SCK_, AF_); pin(MOSI_, AF_); pin(NSS_, FLOAT_); pin(MISO_, FLOAT_);
			lg(SP1->STATR); lg(SP1->CTLR1);
			Delay_Us(100);
			lg(SP1->STATR); lg(SP1->CTLR1);
			SP1->DATAR = 0x55; Delay_Us(20); lg(SP1->STATR);
			Delay_Us(100);
			lg(SP1->STATR); SP1->CTLR1 = MSTR_ | SPE_ | BR(3); lg(SP1->STATR); lg(SP1->CTLR1);
			lg(get(SCK_) | get(MOSI_) << 1);
		} else {
			Delay_Us(50);
			set(NSS_, 0); pin(NSS_, OUT_); Delay_Us(80); set(NSS_, 1); Delay_Us(5); pin(NSS_, FLOAT_);
		}
		spi_off();
		sync();
		if (is(who)) lg_print("modf", who);
	}
}

// ------------------------------------------------------------------------------------------------ C10: flags of the slave against the edges of SCK
/* the master (program, 8 us half periods) sends one word; the slave reads its SCK pin and STATR in a loop and logs every change as edges/STATR */
static void group_flags(void) {
	for (int who = 0; who < 2; who++) {
		sync();
		if (!is(who)) {
			slave_on(0);
			uint32_t last = 0xffff; int edges = 0, sck = 0;
			for (int t = 0; t < 40000 && nlg < 40; t++) {
				int s = get(SCK_); if (s != sck) { edges++; sck = s; }
				uint32_t v = SP1->STATR | (uint32_t)get(NSS_) << 8;
				if (v != last) { lg((uint32_t)edges << 12 | v); last = v; }
				if (t == 20000) SP1->DATAR = 0x33;
			}
		} else {
			bb_mode = 0; bb_us = 8; bb_on(); Delay_Us(100);
			set(NSS_, 0); Delay_Us(20);
			bb_word(0x5a, 8);
			Delay_Us(20); set(NSS_, 1);
			Delay_Us(40); set(NSS_, 0); Delay_Us(20);
			bb_word(0x5a, 8); Delay_Us(20); set(NSS_, 1);
			bb_off(); bb_us = 3;
		}
		spi_off();
		sync();
		if (!is(who)) lg_print("flags", who);
	}
}

// ------------------------------------------------------------------------------------------------ C11: overrun
static void group_ovr(void) {
	for (int who = 0; who < 2; who++) {
		sync();
		if (!is(who)) {
			slave_on(0);
			Delay_Us(400);
			lg(SP1->STATR); lg(SP1->DATAR); lg(SP1->STATR); lg(SP1->STATR); lg(SP1->DATAR);
		} else {
			spi_rst(); SP1->CTLR1 = MSTR_ | SSM_ | SSI_ | BR(3) | SPE_; pins_master(0);
			Delay_Us(40);
			set(NSS_, 0); pin(NSS_, OUT_); Delay_Us(5);
			for (int i = 0; i < 3; i++) { SP1->DATAR = (uint16_t)(0x11 * (i + 1)); ws(RXNE_, 300); (void)SP1->DATAR; Delay_Us(20); }
			set(NSS_, 1); Delay_Us(5); pin(NSS_, FLOAT_);
		}
		spi_off();
		sync();
		if (!is(who)) lg_print("ovr", who);
	}
}

// ------------------------------------------------------------------------------------------------ C12: CRC
/* kind 0: 8 bit, both sides CRCEN, master 0x11 0x22 + CRC, slave 0xA1 0xA2 + CRC; kind 1: 16 bit, polynomial 0x8005; kind 2: the master without CRC
 * sends 0x11 0x22 0x00 (a wrong CRC) */
static void group_crc(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 3; kind++) {
		sync();
		uint16_t dff = kind == 1 ? DFF_ : 0;
		if (is(who)) {
			spi_rst();
			if (kind == 1) SP1->CRCR = 0x8005;
			SP1->CTLR1 = MSTR_ | SSM_ | SSI_ | BR(6) | dff | (kind < 2 ? CRCEN_ : 0);
			SP1->CTLR1 |= SPE_;
			pins_master(0);
			Delay_Us(60);
			SP1->DATAR = kind == 1 ? 0x1234 : 0x11; ws(TXE_, 300);
			SP1->DATAR = kind == 1 ? 0x5678 : 0x22;
			if (kind < 2) SP1->CTLR1 |= CRCNEXT_;
			lg(ws(RXNE_, 1000)); lg(SP1->DATAR);
			if (kind == 2) { ws(TXE_, 300); SP1->DATAR = 0; }
			lg(ws(RXNE_, 1000)); lg(SP1->DATAR);
			lg(ws(RXNE_, 1000)); lg(SP1->DATAR);
			Delay_Us(20);
			lg(SP1->STATR); lg(SP1->CTLR1); lg(R16(SPI1_BASE + 0x14)); lg(R16(SPI1_BASE + 0x18));
		} else {
			spi_rst();
			if (kind == 1) SP1->CRCR = 0x8005;
			SP1->CTLR1 = SSM_ | dff | CRCEN_;
			SP1->CTLR1 |= SPE_;
			pins_slave();
			SP1->DATAR = kind == 1 ? 0xa1b2 : 0xa1;
			ws(RXNE_, 3000); lg(SP1->DATAR);
			SP1->DATAR = kind == 1 ? 0xc3d4 : 0xa2; SP1->CTLR1 |= CRCNEXT_;
			ws(RXNE_, 3000); lg(SP1->DATAR);
			ws(RXNE_, 3000); lg(SP1->DATAR);
			Delay_Us(20);
			lg(SP1->STATR); lg(SP1->CTLR1); lg(R16(SPI1_BASE + 0x14)); lg(R16(SPI1_BASE + 0x18));
		}
		spi_off();
		sync();
		char n[16] = "crc.x"; n[4] = (char)('0' + kind);
		char n2[24]; name2(n2, n, who); lg_print(n2, who);
	}
}

// ------------------------------------------------------------------------------------------------ C13, C14: one line, receive only, DMA requests
static void group_oneline(void) {
	for (int who = 0; who < 2; who++) {
		/* the master receives (RXONLY, kind 0; one line with BIDIOE = 0, kind 1 with the other board holding MOSI high, 2 low) four words by DMA, then SPE = 0 */
		for (int kind = 0; kind < 3; kind++) {
			for (int i = 0; i < 8; i++) { tb[i] = (uint8_t)(0x51 + i); rb[i] = 0xee; }
			sync();
			if (is(who)) {
				spi_rst();
				SP1->CTLR1 = MSTR_ | SSM_ | SSI_ | BR(5) | (kind ? BIDIMODE_ : RXONLY_);
				pin(SCK_, AF_); pin(MOSI_, kind ? AF_ : FLOAT_); pin(MISO_, FLOAT_); pin(NSS_, FLOAT_);
				Delay_Us(100);
				DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)&SP1->DATAR; DMA1_Channel2->MADDR = (uint32_t)rb; DMA1_Channel2->CNTR = 4;
				DMA1_Channel2->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_EN;
				SP1->CTLR2 = 1;
				SP1->CTLR1 |= SPE_;
				for (int t = 0; t < 4000 && DMA1_Channel2->CNTR; t++) {}
				SP1->CTLR1 &= ~SPE_;
				Delay_Us(30);
				lg(DMA1_Channel2->CNTR); lg(SP1->STATR); lg(SP1->DATAR); lg(SP1->STATR);
				DMA1_Channel2->CFGR = 0;
				for (int i = 0; i < 4; i++) lg(rb[i]);
			} else if (kind == 0) {
				spi_rst(); SP1->CTLR1 = SSM_; SP1->CTLR2 = 2;
				DMA1_Channel3->CFGR = 0; DMA1_Channel3->PADDR = (uint32_t)&SP1->DATAR; DMA1_Channel3->MADDR = (uint32_t)tb; DMA1_Channel3->CNTR = 8;
				DMA1_Channel3->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_DIR | DMA_CFGR1_EN;
				SP1->CTLR1 |= SPE_; pins_slave();
				Delay_Us(400);
				lg(DMA1_Channel3->CNTR); DMA1_Channel3->CFGR = 0;
			} else {
				Delay_Us(20); set(MOSI_, kind == 1); pin(MOSI_, OUT_); Delay_Us(350); pin(MOSI_, FLOAT_);
			}
			spi_off();
			sync();
			char n[16] = "rx.x"; n[3] = (char)('0' + kind);
			char n2[24]; name2(n2, n, who); lg_print(n2, who);
		}
		/* the slave in one-line mode: transmits on MISO (BIDIOE = 1, kind 0) to the master by program, or receives on MISO (kind 1) what the program
		 * drives; RXONLY slave (kind 2): MISO levels and the word received */
		for (int kind = 0; kind < 3; kind++) {
			sync();
			if (is(who)) {
				spi_rst();
				uint16_t c1 = (uint16_t)(kind == 0 ? BIDIMODE_ | BIDIOE_ : kind == 1 ? BIDIMODE_ : RXONLY_);
				SP1->CTLR1 = c1;
				if (kind == 0) SP1->DATAR = 0xc5;
				SP1->CTLR1 = c1 | SPE_;
				pin(SCK_, FLOAT_); pin(MOSI_, FLOAT_); pin(NSS_, FLOAT_); pin(MISO_, kind == 1 ? FLOAT_ : AF_);
				lg(ws(RXNE_, 3000)); lg(SP1->DATAR); lg(SP1->STATR);
			} else {
				bb_mode = 0; bb_on(); Delay_Us(50);
				if (kind == 1) { set(MISO_, 0); pin(MISO_, OUT_); }
				set(NSS_, 0); Delay_Us(5);
				if (kind == 2) C(lvl(MISO_));
				uint32_t r = 0;
				for (int i = 7; i >= 0; i--) {
					if (kind == 1) set(MISO_, (0x3a >> i) & 1);
					set(MOSI_, (0x6c >> i) & 1); bb_w(); bb_sck(1); r = r << 1 | (uint32_t)get(MISO_); bb_w(); bb_sck(0);
				}
				if (kind != 2) lg(r); /* RXONLY: the floating MISO follows MOSI (crosstalk), not printed */
				if (kind == 2) C(lvl(MISO_));
				Delay_Us(5); set(NSS_, 1); bb_off();
				if (kind == 2) { lg((uint32_t)line_[0] << 8 | (uint32_t)line_[1]); len_ = 0; }
			}
			spi_off();
			sync();
			char n[16] = "sl1.x"; n[4] = (char)('0' + kind);
			char n2[24]; name2(n2, n, who); lg_print(n2, who);
		}
	}
	/* C14: which channel serves which request: the master (BR 3) sends 4 words written by the CPU, channels 2 and 3 both read DATAR (8 transfers each);
	 * CTLR2 = RXDMAEN (kind 0) or TXDMAEN (kind 1). Printed: what each channel read and how many transfers were left. Each board alone. */
	/* kind 6: the slave with RXDMAEN, written 4 times by the CPU; 7: the slave with RXDMAEN set before SPE */
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 8; kind++) {
		sync();
		if (is(who)) {
			static uint8_t b2[8], b3[8];
			for (int i = 0; i < 8; i++) b2[i] = b3[i] = 0xee;
			spi_rst();
			/* kinds 3 to 5: a slave (selected by SSM, no clock) with the same enables */
			if (kind < 3) { SP1->CTLR1 = MSTR_ | SSM_ | SSI_ | BR(3) | SPE_; pins_master(0); }
			else if (kind == 7) { SP1->CTLR1 = SSM_; SP1->CTLR2 = 1; pins_slave(); }
			else { SP1->CTLR1 = SSM_ | SPE_; pins_slave(); }
			DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)&SP1->DATAR; DMA1_Channel2->MADDR = (uint32_t)b2; DMA1_Channel2->CNTR = 8;
			DMA1_Channel3->CFGR = 0; DMA1_Channel3->PADDR = (uint32_t)&SP1->DATAR; DMA1_Channel3->MADDR = (uint32_t)b3; DMA1_Channel3->CNTR = 8;
			DMA1_Channel2->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_EN;
			DMA1_Channel3->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_EN;
			if (kind == 7) SP1->CTLR1 = SSM_ | SPE_;
			else SP1->CTLR2 = (uint16_t)(kind >= 6 ? 1 : kind % 3 + 1);
			for (int i = 0; i < 4; i++) { if (kind < 3 || kind == 6) SP1->DATAR = (uint16_t)(0x11 * (i + 1)); Delay_Us(20); }
			lg(DMA1_Channel2->CNTR); lg(DMA1_Channel3->CNTR); lg(SP1->STATR);
			DMA1_Channel2->CFGR = DMA1_Channel3->CFGR = 0;
			for (int i = 0; i < 8; i++) lg(b2[i]);
			for (int i = 0; i < 8; i++) lg(b3[i]);
			spi_off();
		} else pins_passive();
		sync();
		pins_in();
		static const char *const dn[8] = { "dmamap.rx", "dmamap.tx", "dmamap.both", "dmamap.slave-rx", "dmamap.slave-tx", "dmamap.slave-both", "dmamap.slave-write", "dmamap.slave-spe" };
		if (is(who)) lg_print(dn[kind], who);
	}
}

// ------------------------------------------------------------------------------------------------ D5: analog mode on SCK, MOSI and NSS of a slave
/* the master by program (mode 2: SCK idle high) selects the slave; the slave puts SCK into the analog mode and back (kind 0), or NSS with NSS high (kind 1:
 * MISO seen by the master), or MOSI while 0xFF is sent (kind 2); then one word 0xA5 (kind 0, 1). The slave prints its words and STATR. */
static void group_analog(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 3; kind++) {
		sync();
		if (is(who)) {
			slave_on(CPOL_);
			SP1->DATAR = 0x3c;
			Delay_Us(60);
			int p = kind == 0 ? SCK_ : kind == 1 ? NSS_ : MOSI_;
			pin(p, ANALOG_); lg(SP1->STATR); Delay_Us(kind == 2 ? 200 : 40); lg(SP1->STATR);
			pin(p, FLOAT_); Delay_Us(10); lg(SP1->STATR);
			lg(ws(RXNE_, 2000)); lg(SP1->DATAR); lg(SP1->STATR);
		} else {
			bb_mode = CPOL_; bb_on(); Delay_Us(20);
			if (kind != 1) set(NSS_, 0);
			Delay_Us(kind == 1 ? 50 : 30);
			if (kind == 1) { Delay_Us(10); lg(lvl(MISO_)); set(NSS_, 0); }
			if (kind == 2) lg(bb_word(0xff, 8));
			Delay_Us(kind == 2 ? 10 : 40);
			lg(bb_word(0xa5, 8));
			Delay_Us(5); set(NSS_, 1); bb_off();
		}
		spi_off();
		sync();
		char n[16] = "analog.x"; n[7] = (char)('0' + kind);
		char n2[24]; name2(n2, n, who); lg_print(n2, who);
	}
}
#endif

int main() {
	link_start();
	RCC->APB2PCENR |= RCC_APB2Periph_SPI1;
	hsi_ratio();
#if PART == 1
	group_regs();
	group_idle();
	group_trace();
	group_slave();
	group_sample();
	group_speed();
#elif PART == 2
	group_slave2();
	group_flags();
	group_ovr();
	group_crc();
	group_oneline();
	group_analog();
#endif
	link_end();
}
