// What USART1 does on the CH32V003, second part (docs/PRUZKUM-PERIFERII.md 2, group C, the receiver of D and E): where a bit is sampled, start bit, errors, idle
// line, interrupts and DMA of the receiver, mute mode, half duplex, LIN. Assumption A-017.
//   USARTPROBE <case> <values>
// The receiver listens on PC0 (mapping 3, half duplex, TE = 0) and the GPIO output of the same pin draws the line. RX of the mapping 0 (PD6) has only a weak
// pull, slowly. `swp` prints parameter=STATR/DATAR when they change.
#include "../probe_common/usart.h"
#define RX_ (UE_ | RE_)
#define RX16(...) Q(BRR, 16, C3, HD_, C1, RX_, WT, 320, __VA_ARGS__)
#define RX160(...) Q(BRR, 160, C3, HD_, C1, RX_, WT, 3200, __VA_ARGS__)
#define SRDR q_add(SR_, 0); q_add(DR_, 0)
static void rx16(int c1) { RX16(WT, 0); q_[5] = RX_ | c1; }
static void nl(int v) { D(v); C(' '); }

// ------------------------------------------------------------------------------------------------ C: receiver
static void group_c(void) {
	/* the line goes up (down) V cycles behind the start edge (the start of bit 0): which bits, NE, FE, IDLE */
	static const uint8_t bs[] = { 16, 39, 160, 167 };
	for (int i = 0; i < 4; i++) {
		int b = bs[i];
		scan_step = b > 100 ? 5 : 4;
		Q(BRR, 0, C3, HD_, C1, RX_, WT, 0, PC0_, 0, WT, V, PC0_, 1, WT, 0, SR_, 0, DR_, 0); q_[1] = b; q_[7] = 20 * b; q_[15] = 14 * b;
		swp(nm("rise.", b), 1, 10 * b + b / 2);
		Q(BRR, 0, C3, HD_, C1, RX_, WT, 0, PC0_, 0, WT, 0, PC0_, 1, WT, V, PC0_, 0, WT, 0, SR_, 0, DR_, 0); q_[1] = b; q_[7] = 20 * b; q_[11] = b - 2; q_[19] = 14 * b;
		swp(nm("fall.", b), 1, 9 * b + b / 2);
		/* the start edge moved by a cycle: RXNE, the last sample of bit 0 and of the start bit */
		id(nm("align.rxne.", b)); for (int d = 0; d < 24; d++) { Q(BRR, 0, C3, HD_, C1, RX_, WT, 0, PC0_, 0, WT, 0, PC0_, 1, WT, V, SR_, 0, DR_, 0); q_[1] = b; q_[7] = 20 * b + d; q_[11] = b - 2; nl(fnd(9 * b - 2, 10 * b, 0, 0x20, 0x20) - 9 * b); } E();
		id(nm("align.bit0.", b)); for (int d = 0; d < 24; d++) { Q(BRR, 0, C3, HD_, C1, RX_, WT, 0, PC0_, 0, WT, 0, PC0_, 1, WT, V, PC0_, 0, WT, 0, SR_, 0, DR_, 0); q_[1] = b; q_[7] = 20 * b + d; q_[11] = b - 2; q_[19] = 14 * b; nl(fnd(b / 2 - 4, b, 1, 1, 1)); } E();
	}
	scan_step = 5;
	/* a glitch of w cycles: high in the start bit, high in a low bit, low in a high bit */
	for (int w = 10; w < 40; w += 10) for (int c = 0; c < 3; c++) {
		static const char *const gn[] = { "glitch.start.", "glitch.low.", "glitch.high." };
		static uint32_t l0, l1;
		id(nm(gn[c], w));
		for (int t = 1; t < 120; t++) {
			if (c < 2) { RX160(PC0_, 0, WT, 0, PC0_, 1, WT, 0, PC0_, 0, WT, 0, PC0_, 1, WT, 2240, SR_, 0, DR_, 0); q_[11] = c * 160 + t; q_[15] = w - 2; q_[19] = 160 - t - 4 - w; }
			else { RX160(PC0_, 0, WT, 158, PC0_, 1, WT, 0, PC0_, 0, WT, 0, PC0_, 1, WT, 2240, SR_, 0, DR_, 0); q_[15] = t; q_[19] = w - 2; }
			uint32_t v = one(0);
			if (t > 1 && v == l0 && r[1] == l1) continue;
			D(t); C('='); H(v); C('/'); H(r[1]); C(' '); l0 = v; l1 = r[1];
		}
		E();
	}
	/* a pulse that is no start bit (w cycles low), V cycles high, then a real start bit */
	for (int w = 2; w < 60; w += 8) { RX160(PC0_, 0, WT, 0, PC0_, 1, WT, V, PC0_, 0, WT, 158, PC0_, 1, WT, 2240, SR_, 0, DR_, 0); q_[11] = w - 2; swp(nm("false-start.", w), 1, 200); }
	/* the stop bit is high from a for V cycles, then the next start bit comes */
	for (int a = 0; a < 60; a += 10) { RX160(PC0_, 0, WT, 0, PC0_, 1, WT, V, PC0_, 0, WT, 158, PC0_, 1, WT, 3000, SR_, 0, DR_, 0); q_[11] = 1438 + a; swp(nm("next-start.", a), 1, 100); }
	/* the settings of the stop bit: the level at its samples, the next start bit */
	for (int s = 0; s < 4; s++) {
		scan_step = 5;
		Q(BRR, 160, C3, HD_, C2, 0, C1, RX_, WT, 3200, PC0_, 0, WT, 1438, PC0_, 1, WT, V, PC0_, 0, WT, 158, PC0_, 1, WT, 3000, SR_, 0, DR_, 0); q_[5] = s << 12;
		swp(nm("stop.next.", s), 1, 360);
		Q(BRR, 160, C3, HD_, C2, 0, C1, RX_, WT, 3200, PC0_, 0, WT, V, PC0_, 1, WT, 400, SR_, 0, DR_, 0); q_[5] = s << 12; swp(nm("stop.rise.", s), 1400, 1900);
		scan_step = 4;
		Q(BRR, 16, C3, HD_, C2, 0, C1, RX_, WT, 320, PC0_, 0, WT, 142, PC0_, 1); q_[5] = s << 12; t_sr(nm("stop.when.", s), 400);
	}
	/* when the flags come */
	rx16(0); q_byte(0x55, 16); t_sr("when.byte", 400);
	rx16(M9_); q_byte9(0x55, 16); t_sr("when.byte9", 400);
	rx16(PCE_); q_bits(0x3fc, 10, 16); q_[nq_ - 1] -= 30; t_sr("when.pe", 300);
	rx16(M9_ | PCE_); q_bits(0x7fe, 11, 16); q_[nq_ - 1] -= 30; t_sr("when.pe9", 300);
	RX160(PC0_, 0, WT, 318, PC0_, 1, WT, V, SR_, 0); q_[5] = RX_ | PCE_; id("when.pe-160"); nl(fnd(1100, 1300, 0, 1, 1)); nl(fnd(1200, 1400, 0, 0x20, 0x20)); E();
	RX16(PC0_, 0); t_sr("when.low", 1000);
	RX16(PC0_, 0, WT, 300, PC0_, 1); t_sr("when.low-high", 300);
	rx16(0); q_byte(0x55, 16); q_bits(0, 10, 16); q_add(PC0_, 1); t_sr("when.ore", 300);
	/* an error of the byte that overruns: FE, NE, PE */
	rx16(0); q_byte(0x55, 16); q_bits(0x2fe, 10, 16); q_bits(0, 10, 16); q_add(PC0_, 1); q_add(WT, 20); SRDR; show("overrun.fe", 2);
	RX160(PC0_, 0, WT, 158, PC0_, 1, WT, 1600, PC0_, 0, WT, 60, PC0_, 1, WT, 8, PC0_, 0, WT, 86, PC0_, 1, WT, 2000, SR_, 0, DR_, 0); show("overrun.ne", 2);
	rx16(PCE_); q_byte(0x55, 16); q_byte(0x07, 16); q_add(WT, 20); SRDR; show("overrun.pe", 2);
	/* words and parity: 7 and 8 data bits in DATAR with the parity bit or without it */
	static const struct { uint16_t c1, v; } wp[] = { { 0, 0x187 }, { M9_, 0x187 }, { M9_, 0x087 }, { PCE_, 0x87 }, { PCE_, 0x07 }, { PCE_ | PS_, 0x87 }, { PCE_ | PS_, 0x07 }, { M9_ | PCE_, 0x187 }, { M9_ | PCE_, 0x87 } };
	id("word");
	for (int i = 0; i < 9; i++) { rx16(wp[i].c1); if (wp[i].c1 & M9_) q_byte9(wp[i].v, 16); else q_byte(wp[i].v, 16); q_add(WT, 20); SRDR; H(one(0)); C('/'); H(r[1]); C(' '); }
	E();
	/* clearing: the state (0 FE IDLE RXNE, 1 IDLE, 2 ORE, 3 ORE IDLE), the action (nothing; SR; DR; SR DR; DR SR; STATR = 0; SR and a write of DATAR) */
	for (int c = 0; c < 4; c++) {
		id(nm("clear.", c));
		for (int m = 0; m < 7; m++) {
			rx16(0);
			if (c == 0) { q_bits(0, 10, 16); q_add(PC0_, 1); q_add(WT, 300); }
			else { q_byte(0x55, 16); if (c == 1) { q_add(WT, 20); q_add(DR_, 0); } if (c != 2) q_add(WT, 300); if (c > 1) q_byte(0x11, 16); q_add(WT, 20); }
			if (m == 1 || m == 3 || m == 6) q_add(SR_, 0);
			if (m >= 2 && m <= 4) q_add(DR_, 0);
			if (m == 4) q_add(SR_, 0);
			if (m == 5) q_add(STA, 0x200);
			if (m == 6) q_add(DR, 0x33);
			one(0); H(U->STATR); C('/'); H(U->DATAR); C('/'); H(U->STATR); C(' ');
		}
		E();
	}
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(SR_, 0); q_add(WT, 300); q_add(DR_, 0); q_add(SR_, 0); show("clear.flag-behind-sr", 3); /* IDLE comes between the two reads */
	rx16(0); q_byte(0x55, 16); q_add(WT, 300); q_add(SR_, 0); q_add(DR, 0); q_add(DR_, 0); q_add(SR_, 0); show("clear.dr-write-between", 3);
	/* idle line */
	RX16(PC0_, 1); t_sr("idle.no-frame", 1000);
	for (int b = 160; b < 170; b += 7) { id(nm("idle.align.", b)); for (int d = 0; d < 11; d += 2) { Q(BRR, 0, C3, HD_, C1, RX_, WT, 0, PC0_, 0, WT, 158, PC0_, 1, WT, V, SR_, 0); q_[1] = b; q_[7] = 20 * b + d; nl(fnd(19 * b + 90, 20 * b, 0, 0x10, 0x10)); } E(); }
	rx16(0); q_byte(0x55, 16); q_add(WT, 400); SRDR; t_sr("idle.again", 300);
	rx16(0); q_byte(0x55, 16); q_add(WT, 80); q_add(PC0_, 0); q_add(WT, 3); q_add(PC0_, 1); t_sr("idle.glitch", 400);
	/* a pulse of one sample, then of three, across a bit of the idle time: which samples count? */
	for (int w = 10; w < 40; w += 20) { RX160(PC0_, 0, WT, 158, PC0_, 1, WT, V, PC0_, 0, WT, 8, PC0_, 1, WT, 0, SR_, 0); id(nm("idle.sample.", w)); for (int t = 2302; t < 2470; t += 5) { q_[11] = 158; q_[15] = t; q_[19] = w - 2; q_[23] = 3148 - t - w - 2 + 2; H(one(0) >> 4 & 1); } E(); }
	RX160(PC0_, 0, WT, 158, PC0_, 1, WT, 1500, DR_, 0, C1, RX_ | 2); scan_step = 10; t_c1("idle.mute-160", 2000); t_sr("idle.mute-160.sr", 3600); scan_step = 4;
	rx16(0); q_byte(0x55, 16); q_add(WT, 80); q_add(PC0_, 0); q_add(WT, 60); q_add(PC0_, 1); q_add(WT, 280); q_add(DR_, 0); t_sr("idle.second-frame", 400);
	for (int e = 0; e < 2; e++) {
		id(e ? "idle.ue-off" : "idle.re-off");
		for (int i = 0; i < 20; i += 3) { rx16(0); q_byte(0x55, 16); q_add(DR_, 0); q_add(WT, 80 + i); q_add(C1, e ? RE_ : UE_); q_add(WT, 50); q_add(C1, RX_); q_add(WT, V); q_add(SR_, 0); nl(fnd(140, 220, 1, 0x10, 0x10)); }
		E();
	}
	/* the receiver switched on: the first start bit that counts; on a low line; switched off and on again at different places of the bit */
	for (int b = 16; b < 200; b += 144) {
		scan_step = b > 100 ? 5 : 4;
		Q(BRR, 0, C3, HD_, C1, RX_, WT, V, PC0_, 0, WT, 0, PC0_, 1, WT, 0, SR_, 0, DR_, 0); q_[1] = b; q_[11] = b - 2; q_[15] = 14 * b; swp(nm("on.", b), 1, 3 * b);
		Q(BRR, 0, C3, HD_, PC0_, 0, WT, 20, C1, RX_, WT, 0, PC0_, 1, WT, V, PC0_, 0, WT, 0, PC0_, 1, WT, 0, SR_, 0, DR_, 0); q_[1] = b; q_[11] = 3 * b; q_[19] = b - 2; q_[23] = 14 * b; swp(nm("on.low.", b), 1, 3 * b);
		for (int e = 0; e < 2; e++) for (int p = 0; p < 16; p += 5) {
			Q(BRR, 0, C3, HD_, C1, RX_, WT, 0, C1, 0, WT, 50, C1, RX_, WT, V, PC0_, 0, WT, 0, PC0_, 1, WT, 0, SR_, 0, DR_, 0); q_[1] = b; q_[7] = 20 * b + p * b / 16; q_[9] = e ? RE_ : UE_; q_[19] = b - 2; q_[23] = 14 * b;
			swp(nm(nm(e ? "on.ue-again." : "on.re-again.", b), p), 1, 2 * b);
		}
	}
	Q(BRR, 160, C3, HD_, C1, UE_, WT, 5000, C1, RX_, WT, V, PC0_, 0, WT, 158, PC0_, 1, WT, 2240, SR_, 0, DR_, 0); swp("on.ue-long", 1, 400);
	scan_step = 4;
	/* switched off V cycles behind the start edge */
	for (int e = 0; e < 2; e++) { RX16(PC0_, 0, WT, V, C1, 0, WT, 10, PC0_, 1, WT, 300, SR_, 0, DR_, 0); q_[13] = e ? RE_ : UE_; swp(e ? "off.ue" : "off.re", 1, 200); }
	/* frames with another rate: the shortest and the longest bit without an error (bytes 55, 00, ff) */
	for (int b = 160; b < 170; b += 7) for (int m = 0; m < 2; m++) {
		id(nm(nm("rate.", b), m));
		for (int k = 0; k < 3; k++) {
			static const uint16_t by[] = { 0x55, 0x100, 0xff };
			int lo = 0, hi = 0;
			for (int x = b - 16; x < b + 16; x++) {
				RX160(WT, 0); q_[1] = b; if (m) { q_[5] = RX_ | M9_; q_byte9(by[k], x); } else q_byte(by[k], x);
				q_add(WT, 160); SRDR;
				if (one(0) == 0xe0 && r[1] == (by[k] & (m ? 0x1ff : 0xff))) { if (!lo) lo = x; hi = x; }
			}
			nl(lo); nl(hi);
		}
		E();
	}
	/* full duplex, RX on PD6 with the weak pull, 100 us a bit */
	u.map = 0; line_pin = PD6_;
	id("full-duplex");
	for (int k = 0; k < 4; k++) {
		static const uint16_t by[] = { 0x155, 0x100, 0x1ff, 0x081 }; /* with the stop bit; the last one has none */
		Q(BRR, 4800, C1, RX_, WT, 60000); q_bits((uint32_t)by[k] << 1 & 0x7ff, 10, 4800); if (k == 3) q_[nq_ - 1] -= 10; q_add(PD6_, 1); q_add(WT, 400); SRDR; q_add(WT, 64000); q_add(SR_, 0);
		for (int i = 0; i < 3; i++) { H(i ? r[i] : one(0)); C(i < 2 ? '/' : ' '); }
	}
	E();
	u.map = 3; line_pin = PC0_;
}

// ------------------------------------------------------------------------------------------------ D: interrupts and DMA of the receiver
static volatile uint8_t buf[6];
static volatile uint16_t n_irq, sr_irq;
void USART1_IRQHandler(void) __attribute__((interrupt));
void USART1_IRQHandler(void) {
	sr_irq = U->STATR;
	if (++n_irq >= 3) { U->CTLR1 &= ~0x1f0; U->CTLR2 &= ~0x40; U->CTLR3 &= ~0x401; } /* 3: again and again */
}
#define DMAR_ USART_CTLR3_DMAR
static uint32_t dma_cfg;
static int dma_n;
static void dma_on(void) {
	DMA1_Channel5->CFGR = 0;
	DMA1_Channel5->PADDR = (uint32_t)&U->DATAR;
	DMA1_Channel5->MADDR = (uint32_t)buf;
	DMA1_Channel5->CNTR = dma_n;
	DMA1_Channel5->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_EN | DMA_CFGR1_PSIZE_0 | dma_cfg;
}
static void dma_show(void) { D(DMA1_Channel5->CNTR); C(' '); H(U->STATR); for (int i = 0; i < 5; i++) { C(' '); H(buf[i]); buf[i] = 0; } E(); }

static void group_d(void) {
	/* the state (RXNE; RXNE ORE; FE; PE; IDLE alone) against the enable bits (RXNEIE; IDLEIE; PEIE; EIE; EIE DMAR): entries of the handler, 3 = again and again */
	NVIC_EnableIRQ(USART1_IRQn);
	for (int c = 0; c < 5; c++) {
		id(nm("irq.", c));
		for (int m = 0; m < 5; m++) {
			static const uint16_t en[] = { 0x20, 0x10, 0x100 };
			rx16((c == 3 ? PCE_ : 0) | (m < 3 ? en[m] : 0)); if (m > 2) q_[3] = HD_ | 1 | (m == 4 ? DMAR_ : 0);
			if (c == 2) { q_bits(0, 10, 16); q_add(PC0_, 1); } else q_byte(c == 3 ? 0x07 : 0x55, 16);
			if (c == 1) q_byte(0x11, 16);
			if (c == 4) { q_add(WT, 10); q_add(DR_, 0); q_add(WT, 300); } else q_add(WT, 20);
			n_irq = 0; one(0); Delay_Us(1); U->CTLR1 &= ~0x1f0; U->CTLR3 &= ~0x401; D(n_irq); C(' ');
		}
		E();
	}
	NVIC_DisableIRQ(USART1_IRQn);
	hook = dma_on;
	/* three bytes: channel long enough, too short, circular; DMAR set late; the error flags stay? */
	for (int c = 0; c < 4; c++) {
		dma_n = c == 1 ? 2 : c == 2 ? 2 : 5; dma_cfg = c == 2 ? DMA_CFGR1_CIRC : 0;
		rx16(0); q_[3] = HD_ | (c == 3 ? 0 : DMAR_);
		q_byte(0x11, 16); q_byte(0x22, 16); if (c == 3) { q_add(WT, 10); q_add(C3, HD_ | DMAR_); q_add(WT, 10); } q_byte(0x33, 16); q_add(WT, 300);
		one(0); Delay_Us(5); id(nm("dma.", c)); dma_show();
	}
	dma_n = 5; dma_cfg = 0;
	rx16(0); q_[3] = HD_ | DMAR_; q_byte(0x55, 16); t_sr("dma.sr", 60);
	rx16(0); q_[3] = HD_ | DMAR_; q_byte(0x55, 16); q_add(WT, 300); q_add(SR_, 0); q_byte(0x11, 16); q_add(WT, 20); q_add(SR_, 0); show("dma.clears-idle", 2);
	/* DMAR set and cleared while the byte waits and the channel is off: does the request wait for the channel? */
	hook = 0; DMA1_Channel5->CFGR = 0;
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(C3, HD_ | DMAR_); q_add(WT, 20); q_add(C3, HD_); one(0); dma_on(); Delay_Us(5); id("dma.wait"); dma_show(); DMA1_Channel5->CFGR = 0;
	rx16(0); q_[3] = HD_ | DMAR_; q_byte(0x55, 16); q_add(WT, 20); q_add(DR_, 0); one(0); dma_on(); Delay_Us(5); id("dma.wait-read"); dma_show();
	DMA1_Channel5->CFGR = 0;
}

// ------------------------------------------------------------------------------------------------ E: mute mode, half duplex, LIN
#define RWU_ 2
#define WAKE_ 0x800
static void c1_sr(const char *s, int n) { char b[20]; int k = 0; while ((b[k] = s[k])) k++; t_c1(s, n); b[k++] = '.'; b[k++] = 's'; b[k++] = 'r'; b[k] = 0; t_sr(b, n); }
static void group_e(void) {
	/* woken by the idle line: RWU set before any byte, in the first byte, behind it, after IDLE, with RXNE set; bytes meanwhile */
	RX16(C1, RX_ | RWU_, WT, 10); c1_sr("rwu.before", 30);
	rx16(RWU_); q_byte(0x55, 16); c1_sr("rwu.with-re", 30);
	rx16(0); q_bits(0, 5, 16); q_add(C1, RX_ | RWU_); q_bits(0x3c, 6, 16); c1_sr("rwu.in-byte", 30);
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(DR_, 0); q_add(C1, RX_ | RWU_); c1_sr("rwu.idle", 400);
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(C1, RX_ | RWU_); c1_sr("rwu.rxne", 400);
	rx16(0); q_byte(0x55, 16); q_add(WT, 200); q_add(DR_, 0); q_add(C1, RX_ | RWU_); c1_sr("rwu.after-idle", 400);
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(DR_, 0); q_add(C1, RX_ | RWU_); q_add(WT, 20); q_byte(0x11, 16); q_bits(0x2fe, 10, 16); q_bits(0, 10, 16); q_add(PC0_, 1); c1_sr("rwu.bytes", 400);
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(DR_, 0); q_add(C1, RX_ | RWU_); q_add(WT, 200); q_byte(0x11, 16); c1_sr("rwu.next-byte", 60);
	rx16(0); q_byte(0x55, 16); q_add(WT, 20); q_add(DR_, 0); q_add(C1, RX_ | RWU_); q_add(WT, 20); q_add(C1, RX_); q_add(WT, 10); q_byte(0x11, 16); c1_sr("rwu.cleared", 60);
	/* woken by an address (the node 5): the byte before, the word length and parity, the address byte, RWU, the byte behind */
	static const struct { uint16_t c1; uint8_t rwu; uint16_t b1, b2; } ad[] = {
		{ 0, 0, 0x22, 0 }, { 0, 0, 0x84, 0x22 }, { 0, 0, 0x85, 0x22 }, { 0, 0, 0xf5, 0x22 }, { 0, 1, 0x22, 0x33 }, { 0, 1, 0x84, 0x22 }, { 0, 1, 0x85, 0x22 }, { 0, 2, 0x33, 0 }, { 0, 2, 0x85, 0 }, { 0, 3, 0x33, 0 },
		{ M9_, 0, 0x84, 0 }, { M9_, 0, 0x104, 0 }, { M9_, 2, 0x1f5, 0 }, { PCE_, 0, 0x84, 0 }, { PCE_, 0, 0x44, 0 }, { PCE_, 0, 0x45, 0 }, { M9_ | PCE_, 0, 0x84, 0 }, { M9_ | PCE_, 0, 0x104, 0 },
	};
	for (int i = 0; i < 18; i++) {
		Q(BRR, 16, C3, HD_, C1, 0, WT, 320, C2, 5); q_[5] = RX_ | WAKE_ | ad[i].c1 | (ad[i].rwu == 1 ? RWU_ : 0);
		if (ad[i].rwu > 1) { q_byte9(0x11 | 0x200 | 0x100 * !(ad[i].c1 & M9_), 16); q_add(WT, 10); if (ad[i].rwu == 2) q_add(DR_, 0); q_add(C1, RX_ | WAKE_ | RWU_ | ad[i].c1); q_add(WT, 10); }
		if (ad[i].c1 & M9_) q_byte9(ad[i].b1, 16); else q_byte(ad[i].b1, 16);
		q_add(WT, 10);
		id(nm("address.", i)); one(0); H(U->CTLR1); C(' '); H(U->STATR); C(' '); H(U->DATAR);
		if (ad[i].b2) { q_byte(ad[i].b2, 16); q_add(WT, 10); one(0); C(' '); H(U->CTLR1); C(' '); H(U->STATR); C(' '); H(U->DATAR); }
		E();
	}
	Q(BRR, 16, C3, HD_, C1, RX_ | WAKE_, WT, 320, C2, 5); q_byte(0x84, 16); q_[nq_ - 1] -= 28; c1_sr("address.when", 60);
	/* half duplex: the receiver and the own transmitter; the pin is released behind the frame and PC0 goes low by itself */
	u.mode = AF_;
	Q(BRR, 16, C3, HD_, C1, RX_ | TE_, WT, 300, DR, 0x55, WT, 100, SR_, 0, DR_, 0, WT, 300, SR_, 0); show("half-duplex.own", 3);
	Q(BRR, 16, C1, RX_ | TE_, WT, 300, DR, 0x55, WT, 400, SR_, 0, DR_, 0); show("full-duplex.own", 2);
	u.mode = OUT_;
	/* LIN: a break of V cycles on PD6 (weak pull, 100 us a bit): STATR a fifth of a bit, then two bits and 13 bits behind it */
	u.map = 0; line_pin = PD6_;
	for (int l = 0; l < 4; l++) {
		scan_step = 450; nofine = 1;
		Q(BRR, 4800, C2, 0, C1, RX_, WT, 60000, PD6_, 0, WT, V, PD6_, 1, WT, 900, SR_, 0, WT, 9600, SR_, 0, WT, 62000, SR_, 0); q_[3] = (l & 1 ? 0x4000 : 0) | (l & 2 ? 0x20 : 0);
		swp(nm("lin.", l), 43500, 56000);
		Q(BRR, 4800, C2, 0, C1, RX_, WT, 60000, PD6_, 0, WT, 62000, SR_, 0); q_[3] = (l & 1 ? 0x4000 : 0) | (l & 2 ? 0x20 : 0); show(nm("lin.low.", l), 1);
	}
	scan_step = 100; nofine = 1; Q(BRR, 4800, C2, 0x4000, C1, RX_, WT, 60000, PD6_, 0, WT, 60000, PD6_, 1, WT, V, SR_, 0); swp("lin.when", 50, 1000); scan_step = 4; nofine = 0;
	id("lin.byte"); Q(BRR, 4800, C2, 0x4000, C1, RX_, WT, 60000); q_byte(0x55, 4800); q_add(WT, 400); SRDR; H(one(0)); C('/'); H(r[1]); E();
	Q(BRR, 4800, C2, 0x4000, C1, RX_, WT, 60000, PD6_, 0, WT, 57600, PD6_, 1, WT, 9600); q_byte(0x55, 4800); q_add(WT, 400); SRDR; show("lin.break-byte", 2);
	scan_step = 4; nofine = 0;
	/* what clears LBD: a 0 written to it; a 1; reading */
	Q(BRR, 4800, C2, 0x4000, C1, RX_, WT, 60000, PD6_, 0, WT, 57600, PD6_, 1, WT, 9600, SR_, 0, STA, 0x3ff, SR_, 0, STA, 0x2ff, SR_, 0); show("lin.clear", 3);
	Q(BRR, 16, C2, 0x4000, C3, HD_, C1, RX_, WT, 320); u.map = 3; line_pin = PC0_; q_byte(0x55, 16); q_add(WT, 20); SRDR; show("lin.half-duplex", 2);
	NVIC_EnableIRQ(USART1_IRQn);
	u.map = 0;
	Q(BRR, 480, C2, 0x40, C1, RX_, WT, 9600, PD6_, 0, WT, 5760, PD6_, 1, WT, 480); n_irq = 0; one(0); id("lin.irq"); nl(n_irq); H(sr_irq); E();
	NVIC_DisableIRQ(USART1_IRQn);
	u.map = 3;
}

int main(void) {
	u_start();
	u.mode = OUT_; u.map = 3; u.pin = PC_(0); u.charge = 1;
	group_c();
	group_d();
	group_e();
	pins_off();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
