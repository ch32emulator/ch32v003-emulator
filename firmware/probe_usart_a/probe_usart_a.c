// What USART1 does on the CH32V003, first part (docs/PRUZKUM-PERIFERII.md 2, groups A, B, D and the transmitter of E): registers, the transmitter to the
// cycle, interrupts and DMA of the transmitter, clock output, CTS, levels of the pins. Assumption A-039.
//   USARTPROBE <case> <values>
// A trace prints cycle=value, the cycles counted from the end of the last step of the case. The transmitter is observed on PD0 (mapping 1, RE = 0: RX would be
// SWIO), where a pin that the USART does not drive has the 0 of TIM1 CH1N.
#include "../probe_common/usart.h"
#define ON (UE_ | TE_)
/* idle behind the first frame time, then the steps of the case */
#define TX16(...) Q(BRR, 16, C1, ON, WT, 300, __VA_ARGS__)

static void t_pin10(const char *n) { scan_step = 10; t_pin(n, 2000); scan_step = 1; }
static void t_sr10(const char *n) { scan_step = 10; t_sr(n, 2000); scan_step = 1; }

// ------------------------------------------------------------------------------------------------ A: registers
static void group_a(void) {
	volatile uint32_t *w = (volatile uint32_t *)U;
	u_reset();
	id("regs.reset"); for (int i = 0; i < 8; i++) { H(w[i]); C(' '); } E();
	id("regs.ones"); for (int i = 1; i < 8; i++) { u_reset(); w[i] = i == 3 ? 0xffffffff & ~UE_ : 0xffffffff; Delay_Us(20); H(w[i]); C(' '); } E();
	id("regs.byte");
	for (int i = 2; i < 7; i += 2) {
		volatile uint8_t *b = (volatile uint8_t *)(w + i);
		u_reset();
		*(volatile uint16_t *)b = 0x3456; H(w[i]); C('/');
		b[0] = 0x78; H(w[i]); C('/');
		b[1] = 0x12; H(w[i]); C('/');
		b[2] = 0x55; H(w[i]); C('/');
		H(b[0]); C('/'); H(b[1]); C(' ');
	}
	E();
	/* what a write leaves in STATR */
	static const uint16_t sv[] = { 0, 0x3ff, 0x1ff, 0x200, 0x100, 0xc0, 0x2bf };
	id("statr.write"); for (int i = 0; i < 7; i++) { u_reset(); U->STATR = sv[i]; H(U->STATR); C('/'); U->STATR = 0x3ff; H(U->STATR); C('/'); U->STATR = sv[i]; H(U->STATR); C(' '); } E();
	/* without the clock: a read, a write; a frame that stands still meanwhile */
	u_reset(); U->BRR = 0x123; U->GPR = 0x4567; (void)U->GPR;
	RCC->APB2PCENR &= ~RCC_APB2Periph_USART1;
	id("clock-off"); H(U->BRR); C(' '); H(U->STATR); C(' '); U->BRR = 0x321; H(U->BRR); C(' ');
	RCC->APB2PCENR |= RCC_APB2Periph_USART1;
	H(U->BRR); C(' '); H(U->GPR); C(' ');
	u_reset(); U->BRR = 480; U->CTLR1 = ON; Delay_Us(150); (void)U->STATR; U->DATAR = 0x55; Delay_Us(50);
	RCC->APB2PCENR &= ~RCC_APB2Periph_USART1; Delay_Us(300); RCC->APB2PCENR |= RCC_APB2Periph_USART1;
	H(U->STATR); C(' '); Delay_Us(100); H(U->STATR); E();
	/* the reset of the peripheral in a frame */
	id("reset-in-frame"); U->DATAR = 0; Delay_Us(30); H(U->STATR); C(' '); u_reset(); H(U->STATR); C(' '); H(U->CTLR1); C(' '); H(U->BRR); C(' '); Delay_Us(200); H(U->STATR); E();
	/* UE = 0 and what is waiting: flags, registers */
	TX16(SR_, 0, DR, 0x55, WT, 30, DR, 0x33, WT, 4, C1, TE_, WT, 400, SR_, 0, BRR, 16, SR_, 0); show("ue-off.flags", 3);
}

// ------------------------------------------------------------------------------------------------ B: transmitter
static void group_b(void) {
	/* the first frame: idle frame, what starts the generator */
	static const uint8_t as[] = { 0, 5, 18 };
	for (int i = 0; i < 3; i++) {
		chg_max = 3;
		Q(BRR, 16, C1, UE_, WT, V, C1, ON, DR, 0x55); q_[at_] = as[i]; t_pin(nm("start.ue-te.", as[i]), 300);
		Q(BRR, 16, C1, TE_, WT, V, C1, ON, DR, 0x55); q_[at_] = as[i]; t_pin(nm("start.te-ue.", as[i]), 300);
		Q(C1, ON, WT, V, BRR, 16, DR, 0x55); q_[at_] = as[i]; t_pin(nm("start.brr-last.", as[i]), 300);
	}
	chg_max = 99;
	Q(BRR, 16, C1, ON, DR, 0x55); t_sr("start.sr", 400);
	Q(BRR, 16, C1, ON | M9_, DR, 0x55); t_pin("start.m9", 400);
	/* DATAR written in every cycle of a bit: the start bit */
	id("phase"); for (int a = 300; a < 318; a++) { Q(BRR, 16, C1, ON, WT, V, DR, 0x55); q_[at_] = a; D(edge(0, 0, 40)); C(' '); } E();
	id("phase.39"); for (int a = 600; a < 641; a += 4) { Q(BRR, 39, C1, ON, WT, V, DR, 0x55); q_[at_] = a; D(edge(0, 0, 60)); C(' '); } E();
	/* edges of a frame */
	static const uint16_t brrs[] = { 17, 39, 167, 417 };
	for (int i = 0; i < 4; i++) { Q(BRR, V, C1, ON, WT, 6000, DR, 0x55); q_[at_] = brrs[i]; scan_step = brrs[i] > 100 ? 10 : 1; t_pin(nm("bits.", brrs[i]), 11 * brrs[i]); }
	scan_step = 1;
	id("bits.5000"); Q(BRR, 5000, C1, ON, WT, 64950, DR, 0x55);
	int e0 = edge(0, 0, 100); D(e0);
	for (int i = 1; i < 10; i++) { C(' '); D(edge(i & 1, e0 + i * 5000 - 3, e0 + i * 5000 + 3) - e0); } E();
	chg_max = 3;
	for (int i = 0; i < 3; i++) { static const uint8_t b[] = { 0, 15, 18 }; Q(BRR, V, C1, ON, DR, 0x55); q_[at_] = b[i]; t_pin(nm("brr-small.", b[i]), 800); }
	chg_max = 99;
	/* flags */
	TX16(SR_, 0, DR, 0x55); t_sr("sr.one", 400);
	TX16(SR_, 0, DR, 0x55, WT, 40, DR, 0x33); t_sr("sr.two", 400);
	for (int a = 0; a < 3; a += 2) { TX16(SR_, 0, DR, 0x55, WT, V, DR, 0xaa); q_[at_] = a; chg_max = 6; t_pin(nm("overwrite.", a), 400); }
	chg_max = 99;
	/* TC: what clears it */
	TX16(SR_, 0, DR, 0x55, SR_, 0); show("tc.sr-dr", 2);
	TX16(DR, 0x55, SR_, 0); show("tc.dr", 1);
	TX16(STA, 0x3bf, SR_, 0); show("tc.write0", 1);
	TX16(SR_, 0, DR_, 0, DR, 0x55, SR_, 0); show("tc.sr-read-dr", 3);
	TX16(SR_, 0, DR, 0x55, WT, 300, DR, 0x55, SR_, 0); show("tc.sr-dr-dr", 2);
	TX16(SR_, 0, STA, 0x3ff, DR, 0x55, SR_, 0); show("tc.sr-write-dr", 2);
	Q(BRR, 16, SR_, 0, C1, ON, WT, 300, DR, 0x55, SR_, 0); show("tc.sr-early-dr", 2);
	TX16(STA, 0x3bf, DR, 0x55, WT, 20, SR_, 0, WT, 170, SR_, 0, DR, 0x11, WT, 20, SR_, 0); show("tc.sr-in-frame", 3);
	Q(BRR, 16, STA, 0x3bf, C1, ON); t_sr("tc.idle-frame", 400);
	/* stop bits and formats, two bytes */
	for (int s = 0; s < 4; s++) { Q(BRR, 16, C1, ON, C2, V, WT, 300, SR_, 0, DR, 0x155, WT, 40, DR, 0x0f); q_[at_] = s << 12; t_pin(nm("stop.", s), 400); t_sr(nm("stop.sr.", s), 400); }
	static const uint16_t fm[] = { PCE_, PCE_ | PS_, M9_, M9_ | PCE_, M9_ | PCE_ | PS_ };
	for (int i = 0; i < 5; i++) for (int k = 0; k < 2; k++) { Q(BRR, 16, C1, V, WT, 300, DR, 0, WT, 40, DR, 0); q_[at_] = ON | fm[i]; q_[7] = k ? 0x83 : 0x1a4; q_[11] = k ? 0x100 : 0xff; t_pin(nm(nm("format.", i), k), 400); }
	/* DATAR written before the transmitter is on */
	for (int i = 0; i < 3; i++) { Q(BRR, 16, C1, V, WT, 30, SR_, 0, DR, 0x55, WT, 50, C1, ON); q_[at_] = i == 0 ? 0 : i == 1 ? UE_ : TE_; t_pin(nm("dr-early.", i), 400); t_sr(nm("dr-early.sr.", i), 400); }
	/* TE off and on, UE off and on: idle, in the idle frame, in a frame, with a byte waiting */
	for (int i = 0; i < 2; i++) {
		const char *const n = i ? "ue" : "te";
		int off = i ? TE_ : UE_;
#define OO(s, t, ...) do { Q(__VA_ARGS__); q_[at_] = off; const char *nn = cat(n, s); t; } while (0)
		OO("-off", t_pin(nn, 30), BRR, 160, C1, ON, WT, 2500, C1, V);
		OO("-off-on", t_pin10(nn), BRR, 160, C1, ON, WT, 2500, C1, V, WT, 10, C1, ON, DR, 0x55);
		OO("-off-on-sr", t_sr10(nn), BRR, 160, C1, ON, WT, 2500, C1, V, WT, 10, C1, ON, DR, 0x55);
		OO("-off-long-on", t_pin10(nn), BRR, 160, C1, ON, WT, 2500, C1, V, WT, 417, C1, ON, DR, 0x55);
		OO("-off-in-idle", t_pin(nn, 400), BRR, 16, C1, ON, WT, 50, C1, V, WT, 10, C1, ON, DR, 0x55);
		OO("-off-in-frame", t_pin(nn, 200), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, C1, V);
		OO("-off-in-frame-sr", t_sr(nn, 300), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, C1, V);
		OO("-off-on-in-frame", t_pin(nn, 400), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, C1, V, WT, 10, C1, ON, DR, 0x0f);
		OO("-off-waiting", t_pin(nn, 300), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, DR, 0x22, C1, V);
		OO("-off-waiting-sr", t_sr(nn, 300), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, DR, 0x22, C1, V);
		OO("-off-waiting-on", t_pin(nn, 400), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, DR, 0x22, C1, V, WT, 300, C1, ON);
		OO("-off-waiting-on-sr", t_sr(nn, 400), BRR, 16, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 30, DR, 0x22, C1, V, WT, 300, C1, ON);
	}
	/* break */
	TX16(SR_, 0, C1, ON | SBK_); t_pin("sbk", 400); t_sr("sbk.sr", 400); t_c1("sbk.c1", 400);
	TX16(STA, 0x3bf, C1, ON | SBK_); t_sr("sbk.tc", 400);
	Q(BRR, 16, C1, ON | M9_, WT, 300, C1, ON | M9_ | SBK_); t_pin("sbk.m9", 400);
	Q(BRR, 16, C2, 0x4000, C1, ON, WT, 300, C1, ON | SBK_); t_pin("sbk.lin", 400);
	Q(BRR, 16, C2, 0x4000, C1, ON | M9_, WT, 300, C1, ON | M9_ | SBK_); t_pin("sbk.lin-m9", 400);
	for (int s = 1; s < 4; s++) { Q(BRR, 16, C2, V, C1, ON, WT, 300, C1, ON | SBK_, DR, 0xff); q_[at_] = s << 12; t_pin(nm("sbk.stop", s), 400); }
	TX16(WT, 6, C1, ON | SBK_, C1, ON); t_pin("sbk.taken-back", 300);
	TX16(DR, 0x55, WT, 20, C1, ON | SBK_, WT, 10, C1, ON); t_pin("sbk.taken-back-in-frame", 300);
	TX16(DR, 0x55, WT, 20, C1, ON | SBK_, WT, 10, DR, 0x0f); t_pin("sbk.then-byte", 500);
	TX16(DR, 0x55, WT, 20, DR, 0x0f, WT, 10, C1, ON | SBK_); t_pin("sbk.before-byte", 500);
	id("sbk.again"); for (int a = 165; a < 215; a += 3) { TX16(C1, ON | SBK_, WT, V, C1, ON | SBK_); q_[at_] = a; D(edge(0, a > 175 ? 0 : 20, 60)); C(' '); } E();
	TX16(SR_, 0, C1, ON | SBK_, WT, 50, C1, UE_, WT, 10, C1, ON); t_pin("sbk.te-off-on", 500);
	TX16(SR_, 0, C1, ON | SBK_, WT, 50, C1, ON); t_pin("sbk.cleared-50", 300);
	TX16(SR_, 0, C1, ON | SBK_, WT, 165, C1, ON); t_pin("sbk.cleared-165", 300);
	Q(BRR, 16, C2, 0x4000, C1, ON, WT, 300, C1, ON | SBK_, WT, 50, C1, ON); t_pin("sbk.cleared-lin", 300);
	Q(BRR, 16, C1, ON | SBK_); t_pin("sbk.first", 400);
	Q(BRR, 16, C1, UE_ | SBK_, WT, 30, C1, ON | SBK_); t_pin("sbk.before-te", 400); t_c1("sbk.before-te.c1", 400);
	/* the format and the rate written in a frame: 20 = start bit, 110 = data, 155 = last bit, 170 = stop bit */
	static const struct { uint16_t from, to, v; } f1[] = { { 0, M9_, 0x0c5 }, { M9_, 0, 0x0c5 }, { 0, PCE_, 0x47 }, { PCE_, 0, 0xc4 }, { PCE_, PCE_ | PS_, 0x44 } };
	for (int i = 0; i < 5; i++) for (int a = 20; a < 180; a += i ? 45 : 25) {
		if (i > 1 && a == 110) continue;
		TX16(SR_, 0, DR, 0, WT, V, C1, 0); q_[3] = ON | f1[i].from; q_[at_ + 2] = ON | f1[i].to; q_[9] = f1[i].v; q_[at_] = a;
		t_sr(nm(nm("mid.format.", i), a), 600); if (a < 100) t_pin(nm(nm("mid.format.pin.", i), a), 400);
	}
	for (int a = 0; a < 16; a++) if (a >> 2 != (a & 3)) { Q(BRR, 16, C2, 0, C1, ON, WT, 300, SR_, 0, DR, 0x55, WT, 60, C2, 0); q_[3] = (a >> 2) << 12; q_[15] = (a & 3) << 12; t_sr(nm(nm("mid.stop.", a >> 2), a & 3), 400); }
	/* the last moment for them: when TC comes, counted from DATAR */
	for (int i = 0; i < 3; i++) {
		id(nm("mid.until.", i));
		for (int a = 104; a < 188; a += 4) {
			if (i < 2) { TX16(SR_, 0, DR, 0x1c5, WT, V, C1, 0); q_[3] = ON | (i ? M9_ : 0); q_[at_ + 2] = ON | (i ? 0 : M9_); } else TX16(SR_, 0, DR, 0x1c5, WT, V, C2, 0x2000);
			q_[at_] = a;
			int k = 0; while (k < 100 && !(behind(&U->STATR, k) & 0x40)) k++;
			D(k == 100 ? -1 : k ? k + a : 0); C(' ');
		}
		E();
	}
	TX16(SR_, 0, DR, 0x1c5, WT, 155, C1, ON); q_[3] = ON | M9_; t_pin("mid.m-lost", 3000); t_c1("mid.m-lost.c1", 10);
	for (int a = 0; a < 50; a += 20) { TX16(C2, 0x2000, WT, V, SR_, 0, DR, 0x55); q_[at_] = a; t_sr(nm("late.stop.", a), 400); }
	TX16(C2, 0x2000, SR_, 0, DR, 0x55, WT, 30, DR, 0x55); t_sr("late.stop-two", 500);
	id("mid.brr-up"); for (int a = 200; a < 224; a++) { Q(BRR, 160, C1, ON, WT, 2600, DR, 0x55, WT, V, BRR, 320); q_[at_] = a; D(edge(1, 0, 400)); C(' '); } E();
	id("mid.brr-down"); for (int a = 500; a < 730; a += 11) { Q(BRR, 320, C1, ON, WT, 4600, DR, 0x55, WT, V, BRR, 160); q_[at_] = a; D(edge(1, 3, 400)); C(' '); } E();
	/* A fractional rate: the 16 parts of a bit. BRR changed to 16 at every cycle of a bit: the next edge tells the number of parts that were left. Printed:
	 * for how many cycles each number lasts (the parts of BRR / 16 cycles with their extra cycles). */
	for (int f = 0; f < 16; f++) {
		id(nm("parts.", f));
		int last = -1, n = 0, b = 64 + f;
		for (int a = 0; a < b + 4; a++) {
			Q(BRR, V, C1, ON, WT, 0, DR, 0x55, WT, 0, BRR, 16); q_[at_] = b; q_[5] = 1200 - 1200 % b; q_[9] = b + a;
			int k = turn(24);
			if (k != last && last >= 0) { D(n); C(' '); n = 0; }
			last = k; n++;
		}
		D(n); E();
	}
}

// ------------------------------------------------------------------------------------------------ D: interrupts and DMA of the transmitter
/* in the flash and in the SRAM: does a transfer from the SRAM delay the sequence, which runs from there? */
static const uint8_t buf[8] __attribute__((section(".rodata.usart"))) = { 0x55, 0xf0, 0x55, 0xf0, 0x55, 0xf0, 0x55, 0xf0 };
static volatile uint16_t n_irq, sr_irq;
void USART1_IRQHandler(void) __attribute__((interrupt));
void USART1_IRQHandler(void) {
	sr_irq = U->STATR;
	if (++n_irq >= 3) { U->CTLR1 &= ~0x1f0; U->CTLR2 &= ~0x40; U->CTLR3 &= ~0x401; } /* 3: again and again */
}
static void irq(const char *n) { n_irq = sr_irq = 0; one(0); Delay_Us(30); id(n); D(n_irq); C(' '); H(sr_irq); E(); }
static int dma_n;
static volatile uint8_t ram_[4];
static const volatile uint8_t *dma_src = buf;
static void dma_on(void) {
	DMA1_Channel4->CFGR = 0;
	DMA1_Channel4->PADDR = (uint32_t)&U->DATAR;
	DMA1_Channel4->MADDR = (uint32_t)dma_src;
	DMA1_Channel4->CNTR = dma_n;
	DMA1_Channel4->CFGR = DMA_CFGR1_MINC | DMA_CFGR1_DIR | DMA_CFGR1_EN | DMA_CFGR1_PSIZE_0;
}
#define DMAT_ USART_CTLR3_DMAT

static void group_d(void) {
	NVIC_EnableIRQ(USART1_IRQn);
#define IRQ(name, ...) do { Q(__VA_ARGS__); irq(name); } while (0)
	IRQ("irq.txe", BRR, 16, C1, ON | 0x80);
	IRQ("irq.txe-te0", BRR, 16, C1, UE_ | 0x80);
	IRQ("irq.txe-ue0", BRR, 16, C1, 0x80);
	IRQ("irq.tc", BRR, 16, C1, ON | 0x40);
	IRQ("irq.tc-cleared", BRR, 16, STA, 0x3bf, C1, ON | 0x40);
	IRQ("irq.none", BRR, 16, C1, ON);
	IRQ("irq.cts", BRR, 16, STA, 0x1ff, C3, 0x400);
	NVIC_DisableIRQ(USART1_IRQn);

	hook = dma_on;
	dma_n = 3;
	/* DMAT is set at the beginning of a bit, so the few cycles the DMA needs do not decide about the next boundary */
	TX16(WT, 8, C3, DMAT_); t_pin("dma.pin", 600);
	for (int i = 0; i < 4; i++) ram_[i] = buf[i];
	dma_src = ram_; t_pin("dma.sram", 600); dma_src = buf;
	TX16(WT, 6, SR_, 0, C3, DMAT_); t_sr("dma.sr", 600);
	TX16(WT, 8, C3, DMAT_); chg("dma.tc-kept", &U->STATR, 6, 1, 0, 600);
	dma_n = 2;
	Q(BRR, 16, C1, UE_, C3, DMAT_, WT, 100, C1, ON); t_pin("dma.before-te", 600);
	/* DMAT without a channel, then with it: does the request wait? */
	hook = 0;
	for (int i = 0; i < 3; i++) {
		DMA1_Channel4->CFGR = 0;
		if (i == 0) TX16(C3, DMAT_, WT, 50, C3, 0);
		if (i == 1) TX16(WT, 10);
		if (i == 2) TX16(DR, 0x55, DR, 0x55, C3, DMAT_, WT, 10, C3, 0, WT, 200);
		one(0); dma_n = 4; dma_on(); Delay_Us(30);
		id(nm("dma.wait.", i)); D(DMA1_Channel4->CNTR); U->CTLR3 = DMAT_; Delay_Us(50); C(' '); D(DMA1_Channel4->CNTR); E();
	}
	DMA1_Channel4->CFGR = 0;
}

static void lv(void) {
	int v[2];
	for (int i = 0; i < 2; i++) { u.charge = i; v[i] = behind(&port_(u.pin)->INDR, 3) >> (u.pin & 15) & 1; }
	C(v[0] == v[1] ? (char)('0' + v[0]) : 'z');
}

// ------------------------------------------------------------------------------------------------ E: clock output, CTS, pins, other modes
static void group_e(void) {
	/* CTS on PC3 */
	pin(PC_(3), OUT_);
	for (int l = 0; l < 2; l++) { Q(BRR, 16, C3, 0x200, C1, ON, PC3_, V, DR, 0x55); q_[at_] = l; t_pin(nm("cts.", l), 400); }
	id("cts.go"); for (int a = 16; a < 40; a++) { Q(BRR, 160, C3, 0x200, C1, ON, PC3_, 1, WT, 3000, DR, 0x55, WT, V, PC3_, 0); q_[at_] = a; D(edge(0, 0, 200)); C(' '); } E();
	id("cts.stop"); for (int a = 16; a < 40; a++) { Q(BRR, 160, C3, 0x200, C1, ON, PC3_, 0, WT, 3000, DR, 0x55, WT, V, PC3_, 1); q_[at_] = a; D(edge(0, 0, 200)); C(' '); } E();
	Q(BRR, 16, C3, 0x200, C1, ON, PC3_, 0, WT, 300, DR, 0x55, WT, 30, DR, 0x33, WT, 30, PC3_, 1); t_pin("cts.in-frame", 400); chg("cts.in-frame-sr", &U->STATR, 0, 0xff, 0, 400);
	Q(BRR, 16, C3, 0x200, C1, ON, PC3_, 1, WT, 300, C1, ON | SBK_); t_pin("cts.sbk", 400);
	/* the flag */
	for (int e = 0; e < 2; e++) for (int l = 0; l < 2; l++) {
		u.cts = l; Q(BRR, 16, C3, 0, C1, ON, WT, 100, PC3_, 0); q_[3] = e ? 0x200 : 0; q_[9] = !l; t_sr(nm(nm("cts.flag.", e), l), 100);
	}
	u.cts = 1; Q(BRR, 160, C3, 0x200, C1, ON); t_sr("cts.flag-none", 400);
	u.cts = 0;
	Q(BRR, 160, C3, 0x200, C1, ON, WT, 1003, PC3_, 1); t_sr("cts.flag-160", 400);
	Q(BRR, 16, C3, 0x200, C1, ON, WT, 100, PC3_, 1, WT, 100, C3, 0, SR_, 0, C1, 0, SR_, 0); show("cts.flag-stays", 2);
	Q(BRR, 16, C3, 0x200, C1, 0, WT, 100, PC3_, 1); t_sr("cts.flag-ue0", 100);
	Q(C3, 0x200, C1, ON, WT, 100, PC3_, 1, WT, 100, SR_, 0, STA, 0x1ff, WT, 50, SR_, 0, STA, 0x3ff, WT, 50, SR_, 0); show("cts.clear0", 3);
	Q(C3, 0x200, C1, ON, WT, 100, PC3_, 1, WT, 100, STA, 0x200, WT, 50, SR_, 0, C3, 0, STA, 0x1ff, WT, 50, SR_, 0, STA, 0x3ff, SR_, 0); show("cts.clear1", 3);
	pin(PC_(3), FLOAT_);

	/* the clock on PD4 (mapping 0; TX on PD5 stays an input). Without the clock of TIM2 the pin holds its charge when nobody drives it: charged to 0 */
	RCC->APB1PCENR &= ~RCC_APB1Periph_TIM2;
	u.map = 0; u.pin = PD_(4); u.charge = 0;
	for (int m = 0; m < 8; m++) { Q(BRR, 16, C2, V, C1, ON, WT, 300, DR, 0x55); q_[at_] = 0x800 | m << 8; t_pin(nm("ck.", m), 300); }
	Q(BRR, 16, C2, 0xb00, C1, ON | M9_, WT, 300, DR, 0x55); t_pin("ck.m9", 300);
	Q(BRR, 16, C2, 0x900, C1, ON, WT, 300, DR, 0x55, WT, 20, DR, 0x55); t_pin("ck.two", 400);
	Q(BRR, 16, C2, 0xb00, C1, ON, WT, 300, C1, ON | SBK_); t_pin("ck.sbk", 400);
	scan_step = 10;
	Q(BRR, 167, C2, 0x900, C1, ON, WT, 2075, DR, 0x55); chg_max = 6; t_pin("ck.167", 800);
	Q(BRR, 160, C2, 0xb00, C1, ON, WT, 1996, DR, 0x55); t_pin("ck.160", 800);
	chg_max = 99; scan_step = 1;
	Q(BRR, 16, C2, 0xc00, C1, ON); t_pin("ck.idle", 60);
	Q(BRR, 16, C2, 0xc00, C1, UE_ | RE_); t_pin("ck.re", 60); u.charge = 1; t_pin("ck.re1", 60); Q(BRR, 16, C2, 0x800, C1, UE_ | RE_); t_pin("ck.re2", 60); u.charge = 0;
	Q(BRR, 16, C2, 0xc00, C1, ON, WT, 300, C1, UE_); t_pin("ck.te-off", 20);
	Q(BRR, 16, C2, 0xc00, C1, ON, WT, 300, C1, TE_); t_pin("ck.ue-off", 20);
	u.map = 1; u.pin = PD_(0); u.charge = 0;
	scan_step = 6; Q(BRR, 160, C1, ON, WT, 1996, DR, 0x55); chg_max = 6; t_pin("ck.160-tx", 800); chg_max = 99;

	/* other modes: the shape of a frame on TX */
	for (int i = 0; i < 4; i++) {
		static const struct { const char *s; uint16_t c1, c2, c3, gpr; } om[] = { { "irda", 0, 0, 2, 1 }, { "irda.lp", 0, 0, 6, 2 }, { "smartcard", M9_ | PCE_, 0x3000, 0x30, 0x0201 }, { "half-duplex", 0, 0, HD_, 0 } };
		Q(BRR, 160, C2, 0, C3, 0, GPR_, 0, C1, 0, WT, 1996, DR, 0x35); q_[3] = om[i].c2; q_[5] = om[i].c3; q_[7] = om[i].gpr; q_[9] = ON | om[i].c1;
		t_pin(om[i].s, 2200); if (i == 2) t_sr("smartcard.sr", 2400);
	}
	scan_step = 1;

	/* Who drives the pins: TIM1 and TIM2 without a clock, the pin charged to both levels (0 1 driven, z nobody). TX on PD0, CK on PD4 */
	RCC->APB2PCENR &= ~RCC_APB2Periph_TIM1;
#define LV(n, ...) do { Q(__VA_ARGS__); lv(); } while (0)
	id("levels");
	LV(0, BRR, 16, C1, 0); LV(0, BRR, 16, C1, UE_); LV(0, BRR, 16, C1, TE_); LV(0, BRR, 16, C1, ON, WT, 10); LV(0, BRR, 16, C1, ON, WT, 30); C(' ');
	LV(0, BRR, 16, C3, HD_, C1, ON, WT, 300); LV(0, BRR, 16, C3, HD_, C1, UE_ | RE_, WT, 300); LV(0, BRR, 16, C3, HD_, C1, ON, WT, 300, DR, 0, WT, 50); LV(0, BRR, 16, C3, HD_, C1, ON, WT, 300, DR, 0xff, WT, 50); C(' ');
	u.map = 0; u.pin = PD_(4);
	LV(0, BRR, 16, C2, 0x800, C1, 0); LV(0, BRR, 16, C2, 0x800, C1, UE_, WT, 50); LV(0, BRR, 16, C2, 0x800, C1, ON, WT, 10); LV(0, BRR, 16, C2, 0x800, C1, ON, WT, 30); LV(0, BRR, 16, C2, 0xc00, C1, ON, WT, 30); LV(0, BRR, 16, C2, 0xc00, C1, UE_ | RE_, WT, 50); LV(0, BRR, 16, C1, ON, WT, 50);
	E();
	RCC->APB2PCENR |= RCC_APB2Periph_TIM1;
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
}

int main(void) {
	u_start();
	u.mode = AF_; u.map = 1; u.pin = PD_(0); u.charge = 0;
	group_a();
	group_b();
	group_d();
	group_e();
	pins_off();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
