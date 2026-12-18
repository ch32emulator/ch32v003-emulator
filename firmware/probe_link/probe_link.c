// USART1 between two wired boards and the rest of the two-board questions (docs/PRUZKUM-PERIFERII.md 9, groups D and E). One image for both boards, the role
// from the UID (link.h); the handshake on PC6 (board A drives) and PC7 (board B drives), because PD5 and PD6 carry the USART:
//   LINKPROBE <case> <values>
// PART 3 and 5 (SLEEPER 0 or 1): standby of one board: E4, E5; E3 (below). PART 4: E6, only with the temporary wire 9 (below).
// PART 1: the ratio of the clocks, the tolerance of the baud rate (D1), RTS (D2), synchronous reception (D3), mapping 2 (D4), analog mode of RX (D5), the ADC
// trigger from PC2 (E1, E2).
#ifndef PART
#define PART 1
#endif
#define PROBE_NAME "LINKPROBE"
#if PART == 3 || PART == 5
#define PROBE_MUTE
#define E3MARK (*(volatile uint32_t *)0x20000400u)
#ifndef SLEEPER
#define SLEEPER 0
#endif
#endif
#define SEQ_A0 USART1_BASE
#define SEQ_MAX 40
#define SEQ_INPLACE
#define NCAP 8
#define LINK_HS_PC67
#include "../probe_common/link.h"

#define U USART1
#define UE_ USART_CTLR1_UE
#define TE_ USART_CTLR1_TE
#define RE_ USART_CTLR1_RE
#define RXNE_ 0x20
#define NOM 417 /* 115200 Bd at 48 MHz */

__attribute__((unused)) static int is(int who) { return roleA ? who == 0 : who == 1; }
static const char *const AB[2] = { "A.", "B." };
__attribute__((unused)) static void id2(const char *what, int who) { S(PROBE_NAME " "); S(AB[who]); S(what); C(' '); }
static void u_rst(void) { RCC->APB2PRSTR |= RCC_USART1RST; RCC->APB2PRSTR &= ~RCC_USART1RST; }
static void u_map(int m) { AFIO->PCFR1 = (AFIO->PCFR1 & ~(1u << 21 | 1u << 2)) | (uint32_t)(m >> 1) << 21 | (uint32_t)(m & 1) << 2; }
static void u_off(void) { u_rst(); u_map(0); pin(PD_(5), FLOAT_); pin(PD_(6), FLOAT_); }
/* mapping 0: TX PD5 (the alternate function), RX PD6 (an input with a pull-up until the other board drives it) */
static void u_on(int brr, uint16_t c1) {
	u_rst(); u_map(0);
	U->BRR = (uint16_t)brr;
	set(PD_(6), 1); pin(PD_(6), PULL_);
	if (c1 & TE_) pin(PD_(5), AF_);
	U->CTLR1 = c1;
}
static uint32_t wu(uint32_t m, int us) { for (int t = 0; t < us * 5; t++) { uint32_t s = U->STATR; if (s & m) return s; } return 0; }

#if PART == 1
// ------------------------------------------------------------------------------------------------ D1: tolerance of the baud rate
/* The transmitter (BRR from 392 to 442) sends a byte, the receiver (BRR 417) prints the changes of DATAR/STATR over the BRR of the transmitter. */
static void group_rate(void) {
	for (int who = 0; who < 2; who++) for (int b = 0; b < 2; b++) {
		static const uint8_t by[2] = { 0x55, 0x00 };
		uint32_t last = 0xffffffffu;
		if (!is(who)) { id2(b ? "rate.00" : "rate.55", who); }
		for (int brr = 392; brr <= 442; brr++) {
			sync();
			if (!is(who)) {
				u_on(NOM, UE_ | RE_);
				uint32_t s = wu(RXNE_ | 0xe, 400);
				Delay_Us(120);
				s = U->STATR;
				uint32_t v = (s & 0x2f) << 8 | U->DATAR;
				if (v != last) { D(brr); C('='); H(v); C(' '); cont(); last = v; }
			} else {
				Delay_Us(20);
				u_on(brr, UE_ | TE_);
				Delay_Us(120);
				U->DATAR = by[b];
				Delay_Us(150);
			}
			u_off();
			sync();
		}
		if (!is(who)) E();
	}
}

// ------------------------------------------------------------------------------------------------ D2: RTS
/* The receiver with RTSE (mapping 0: RTS PC2) gets two bytes back to back and reads DATAR 300 us after the first RXNE; it logs every change of RXNE and of
 * its RTS pin with the time (TIM2): cycles since the first RXNE / RXNE / RTS. */
static void group_rts(void) {
	for (int who = 0; who < 2; who++) {
		uint32_t lt[24], lv[24]; int n = 0;
		sync();
		if (is(who)) {
			u_on(NOM, UE_ | RE_);
			U->CTLR3 = 1u << 8;
			pin(PC_(2), AF_);
			timers_reset(); TIM2->ATRLR = 0xffff; TIM2->CTLR1 = TIM_CEN;
			uint32_t last = 0xff, t0 = 0, rd = 0; int seen = 0;
			for (int t = 0; t < 30000 && n < 24; t++) {
				uint32_t c = TIM2->CNT, s = U->STATR, v = (s & RXNE_ ? 1 : 0) | (uint32_t)get(PC_(2)) << 1;
				if (v != last) { lt[n] = c; lv[n++] = v; last = v; }
				if ((v & 1) && !seen) { seen = 1; t0 = c; }
				if (seen && !rd && (uint16_t)(c - t0) > 14400) { rd = 1; (void)U->DATAR; lt[n] = TIM2->CNT; lv[n++] = 8; }
				if (rd == 1 && (v & 1) && (uint16_t)(c - t0) > 20000) { rd = 2; (void)U->DATAR; lt[n] = TIM2->CNT; lv[n++] = 9; }
			}
			id2("rts", who);
			for (int i = 0; i < n; i++) { D((int)(uint16_t)(lt[i] - t0)); C('/'); H(lv[i]); C(' '); }
			E();
		} else {
			Delay_Us(30);
			u_on(NOM, UE_ | TE_);
			Delay_Us(120);
			U->DATAR = 0x11; wu(0x80, 200); U->DATAR = 0x22;
			Delay_Us(400);
		}
		u_off(); pin(PC_(2), FLOAT_);
		sync();
	}
}

// ------------------------------------------------------------------------------------------------ D3: synchronous reception
/* The receiver: mapping 3 (CK PC5, TX PC0 not wired, RX PC1), BRR 4800 (100 us a bit), CLKEN with CPOL, CPHA (and LBCL), TE and RE at once and 0xFF to send:
 * the start bit of its frame comes 11 bits later. The other board pulls RX low in that start bit and sets each next data bit of 0x35 10 us behind an edge of
 * CK (e 0: rising, 1: falling); when no edge comes for 300 us, the stop bit. The receiver prints what it got. */
static void group_sync(void) {
	for (int who = 0; who < 2; who++) for (int v = 0; v < 9; v++) {
		int cpol = v & 1, cpha = (v >> 1) & 1, e = (v >> 2) & 1, lbcl = v != 8; /* without LBCL only 7 pulses (v 8) */
		sync();
		if (is(who)) {
			u_rst(); u_map(3);
			U->BRR = 4800;
			U->CTLR2 = (uint16_t)(1u << 11 | cpol << 10 | cpha << 9 | lbcl << 8);
			pin(PC_(5), AF_); pin(PC_(0), AF_); pin(PC_(1), FLOAT_);
			U->CTLR1 = UE_ | TE_ | RE_;
			U->DATAR = 0xff;
			uint32_t s = wu(RXNE_ | 0xe, 4000);
			Delay_Us(300);
			s = U->STATR;
			id2("sync.", who); D(v); C(' '); H(U->DATAR); C('/'); H(s); E();
		} else {
			set(PC_(1), 1); pin(PC_(1), OUT_);
			pin(PC_(5), FLOAT_);
			Delay_Us(1150);
			set(PC_(1), 0);
			int ck = get(PC_(5)), b = 0;
			for (int idle = 0; idle < 30000 && b < 9; idle++) {
				int c = get(PC_(5));
				if (c != ck) { ck = c; idle = 0; if (c == !e) { Delay_Us(10); set(PC_(1), (0x35 >> b) & 1); b++; } }
			}
			set(PC_(1), 1);
			Delay_Us(300);
			pin(PC_(1), FLOAT_);
		}
		u_rst(); u_map(0); pin(PC_(5), FLOAT_); pin(PC_(0), FLOAT_); pin(PC_(1), FLOAT_);
		sync();
	}
}

// ------------------------------------------------------------------------------------------------ D4: mapping 2, D5: analog mode of RX
static void group_map2(void) {
	sync();
	u_rst(); u_map(2);
	U->BRR = NOM;
	set(PD_(5), 1); pin(PD_(5), PULL_); pin(PD_(6), AF_);
	U->CTLR1 = UE_ | TE_ | RE_;
	Delay_Us(150);
	sync();
	U->DATAR = roleA ? 0x5a : 0xa5;
	uint32_t s = wu(RXNE_ | 0xe, 400);
	Delay_Us(50);
	s = U->STATR;
	id("map2"); H(U->DATAR); C('/'); H(s); E();
	u_off();
	sync();
	/* D5: the receiver (mapping 0) puts RX into the analog mode for 50 us while the other board's TX is idle, then back; then the other board sends 0x5A */
	for (int who = 0; who < 2; who++) {
		sync();
		if (is(who)) {
			u_on(NOM, UE_ | RE_);
			Delay_Us(100);
			pin(PD_(6), ANALOG_); Delay_Us(50); uint32_t s1 = U->STATR;
			set(PD_(6), 1); pin(PD_(6), PULL_); Delay_Us(150);
			uint32_t s2 = U->STATR, d2 = U->DATAR;
			uint32_t s3 = wu(RXNE_, 600); Delay_Us(20);
			id2("analog", who); H(s1); C('/'); H(s2); C('/'); H(d2); C('/'); H(s3); C('/'); H(U->DATAR); E();
		} else {
			u_on(NOM, UE_ | TE_);
			Delay_Us(450);
			U->DATAR = 0x5a;
			Delay_Us(200);
		}
		u_off();
		sync();
	}
}

// ------------------------------------------------------------------------------------------------ E1, E2: the ADC trigger from PC2
/* A routine in SRAM polls ADC_STATR until STRT (bit 4) and returns the counter of TIM2 then; a5 limits the turns. */
static uint32_t poll_[8];
static uint32_t strt_time(void) {
	poll_[0] = 10u << 15 | 2u << 12 | 13u << 7 | 0x03;         /* lw a3, 0(a0) */
	poll_[1] = 16u << 20 | 13u << 15 | 7u << 12 | 13u << 7 | 0x13; /* andi a3, a3, 16 */
	poll_[2] = 0u << 25 | 13u << 15 | 1u << 12 | 12u << 7 | 0x63;  /* bne a3, x0, +12 */
	poll_[3] = 0xfffu << 20 | 15u << 15 | 15u << 7 | 0x13;        /* addi a5, a5, -1 */
	poll_[4] = 0x7fu << 25 | 15u << 15 | 1u << 12 | 25u << 7 | 0x63; /* bne a5, x0, -16 */
	poll_[5] = 0x24u << 20 | 11u << 15 | 2u << 12 | 10u << 7 | 0x03; /* lw a0, 0x24(a1) */
	poll_[6] = 0x8067;                                          /* ret */
	register uint32_t a0 asm("a0") = (uint32_t)&ADC1->STATR;
	register uint32_t a1 asm("a1") = TIM2_BASE;
	register uint32_t a5 asm("a5") = 2000000;
	register uint32_t f asm("t0") = (uint32_t)poll_;
	asm volatile("fence\n jalr t0" : "+r"(a0), "+r"(a5) : "r"(a1), "r"(f) : "ra", "a3", "memory");
	return a5 ? a0 : 0xffffffffu;
}
static void adc_arm(void) {
	RCC->APB2PCENR |= RCC_APB2Periph_ADC1;
	RCC->APB2PRSTR |= RCC_APB2Periph_ADC1; RCC->APB2PRSTR &= ~RCC_APB2Periph_ADC1;
	ADC1->RSQR1 = 0; ADC1->RSQR3 = 0; ADC1->SAMPTR2 = 7;
	ADC1->CTLR2 = ADC_ADON;
	Delay_Us(20);
	ADC1->CTLR2 = ADC_ADON | 6u << 17 | ADC_EXTTRIG;
	ADC1->STATR = 0;
}
/* kind 0: the trigger from PD3 driven by this board (the reference), 1: from PC2 driven by the other board, 2: the same with PC2 in the analog mode.
 * Printed: cycles from the edge (TIM2 CH2 on PC2, mapping 01; on PD3: the write to the port) to STRT seen by the routine, eight times. */
static void group_adc(void) {
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < 3; kind++) {
		mm_t m; mm_clr(&m);
		for (int rep = 0; rep < 8; rep++) {
			sync();
			if (is(who)) {
				AFIO->PCFR1 = (kind ? 1u << 18 : 0) | 1u << 8;
				if (kind == 2) pin(PC_(2), ANALOG_); else pin(PC_(2), FLOAT_);
				if (kind == 0) { set(PD_(3), 0); pin(PD_(3), OUT_); }
				adc_arm();
				/* CH2: the rising edge of PC2, CH1 (from TI2): the falling one */
				timers_reset(); TIM2->ATRLR = 0xffff; TIM2->CHCTLR1 = 1u << 8 | 2; TIM2->CCER = 1u << 4 | 3; TIM2->CTLR1 = TIM_CEN;
				uint32_t e;
				if (kind == 0) { Delay_Us(5 + rep); j_start(); j_r(&TIM2->CNT); j_w(&GPIOD->BSHR, 1u << 3); j_go(); e = r[0] + 1; }
				uint32_t t = strt_time();
				if (kind) { e = TIM2->CH2CVR; if ((uint16_t)(t - TIM2->CH1CVR) < (uint16_t)(t - e)) e = TIM2->CH1CVR - 100000; }
				if (t == 0xffffffffu) mm_add(&m, -1);
				else if (e > 0xffff) mm_add(&m, -(int)(uint16_t)(t - (e + 100000)) - 1000); /* behind the falling edge: printed as -1000 - cycles */
				else mm_add(&m, (int)(uint16_t)(t - e));
				pin(PD_(3), FLOAT_); pin(PC_(2), FLOAT_); AFIO->PCFR1 = 0;
				ADC1->CTLR2 = 0;
			} else if (kind) {
				set(PC_(2), 1); pin(PC_(2), OUT_);
				Delay_Us(100 + rep);
				set(PC_(2), 0);
				Delay_Us(100);
				set(PC_(2), 1);
				Delay_Us(20);
				pin(PC_(2), FLOAT_);
			}
			sync();
		}
		if (is(who)) { static const char *const n[3] = { "adc.pd3", "adc.pc2", "adc.pc2-analog" }; id2(n[kind], who); mm_print(&m); E(); }
	}
}
#elif PART == 3 || PART == 5
// ------------------------------------------------------------------------------------------------ standby (E3, E4, E5)
// One board (SLEEPER: 0 A, 1 B) goes to standby; after a standby its terminal does not work any more (docs/PROGRAMATOR.md), so it prints nothing: it sends
// its results over its TX (PD5, USART1 mapping 0, 115200 Bd) to the other board, which prints everything. Both boards run with a terminal (the sleeper uploaded
// alone, without a terminal, did not start: not explained); the log of the sleeper ends after its first standby.
// PART 3: E4 and E5; PART 5: E3 alone (E3 behind E4 and E5 in one run lost the handshake: not explained, so they run apart).
#define L9 0x200u
static int me_sleeps(void) { return is(SLEEPER); }
static const char *who_ = SLEEPER ? "B." : "A.";
static void id3(const char *what) { S(PROBE_NAME " "); S(who_); S(what); C(' '); }
static void deep(int on) {
	if (on) { PWR->CTLR = PWR_CTLR_PDDS; NVIC->SCTLR = (NVIC->SCTLR | 1u << 2 | 1u << 3 | 1u << 5) ; NVIC->SCTLR &= ~(1u << 5); }
	else { NVIC->SCTLR &= ~(1u << 2 | 1u << 3); PWR->CTLR = 0; }
}
/* standby until the AWU (about 1.1 ms) */
static void nap(void) {
	RCC->RSTSCKR |= RCC_LSION; while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	PWR->AWUCSR = 0; PWR->AWUWR = 63; PWR->AWUPSC = 2;
	EXTI->RTENR |= L9; EXTI->EVENR |= L9; EXTI->INTFR = 0x3ff; PWR->AWUCSR = 2;
	deep(1);
	asm volatile("wfi\n wfi" ::: "memory");
	deep(0); PWR->AWUCSR = 0; EXTI->EVENR &= ~L9; EXTI->RTENR &= ~L9;
	SystemInit();
}
/* the results: the sleeper sends them, the other board prints them as one line */
static uint8_t res[24];
static int nres;
static void rs(uint32_t v) { if (nres < 23) res[nres++] = (uint8_t)v; }
static void rs2(uint32_t v) { rs(v >> 8); rs(v); }
static void relay(const char *what) {
	sync();
	if (me_sleeps()) {
		u_on(NOM, UE_ | TE_);
		Delay_Us(300);
		U->DATAR = (uint8_t)nres; for (int i = 0; i < nres; i++) { wu(0x80, 200); U->DATAR = res[i]; }
		wu(0x40, 400);
	} else {
		u_on(NOM, UE_ | RE_);
		int n = -1, k = 0;
		for (int t = 0; t < 200000 && (n < 0 || k < n); t++) {
			if (U->STATR & RXNE_) { uint8_t b = (uint8_t)U->DATAR; if (n < 0) n = b; else res[k++] = b; t = 0; }
		}
		id3(what); for (int i = 0; i < k; i++) { H(res[i]); C(i + 1 < k ? '/' : ' '); } if (n < 0 || k < n) S("lost"); E();
	}
	u_off();
	nres = 0;
	sync();
}

/* E4, USART: the other board sends 0x5A at 11520 Bd, the sleeper sleeps from the middle of data bit 3 for about 1.1 ms; then STATR and DATAR, and a second
 * byte 0xC3 sent after the wake. */
static void e4_usart(void) {
	sync();
	if (me_sleeps()) {
		u_on(4167, UE_ | RE_);
		Delay_Us(955 + 87 * 4 + 40);
		nap();
		Delay_Us(2000);
		uint32_t s = U->STATR; rs(s); rs(U->DATAR);
		Delay_Us(1500); s = U->STATR; rs(s); rs(U->DATAR);
	} else {
		u_on(4167, UE_ | TE_);
		U->DATAR = 0x5a;
		Delay_Us(3500);
		U->DATAR = 0xc3;
		Delay_Us(1000);
	}
	u_off();
	sync();
	relay("e4.usart");
}
/* E4, SPI: the slave (mode 0, selected by SSM, 0x96 written) sleeps after 4 bits of 0xA5, the master by program sends the other 4 bits while it sleeps and
 * 0x3C after the wake. The handshake moves to PD5, PD6 meanwhile (the SPI needs PC6, PC7). The master prints what it got on MISO. */
static void hs_pd(int on) {
	sync();
	pin(hs_out, FLOAT_); pin(hs_in, FLOAT_);
	if (on) hs_pins(PD_(5), PD_(6)); else hs_pins(roleA ? PC_(6) : PC_(7), roleA ? PC_(7) : PC_(6));
	Delay_Ms(5);
	sync();
}
static void sbit(int b) { set(PC_(6), b); Delay_Us(5); set(PC_(5), 1); Delay_Us(5); set(PC_(5), 0); }
static uint32_t sword(uint32_t v, int from, int to) { uint32_t r = 0; for (int i = from; i >= to; i--) { set(PC_(6), (v >> i) & 1); Delay_Us(5); set(PC_(5), 1); r = r << 1 | (uint32_t)get(PC_(7)); Delay_Us(5); set(PC_(5), 0); } return r; }
static void e4_spi(void) {
	RCC->APB2PCENR |= RCC_APB2Periph_SPI1;
	hs_pd(1);
	sync();
	uint32_t m1 = 0, m2 = 0;
	if (me_sleeps()) {
		RCC->APB2PRSTR |= RCC_SPI1RST; RCC->APB2PRSTR &= ~RCC_SPI1RST;
		SPI1->CTLR1 = 1u << 9; SPI1->DATAR = 0x96; SPI1->CTLR1 = 1u << 9 | 1u << 6;
		pin(PC_(7), AF_);
		Delay_Us(200);
		nap();
		Delay_Us(1500);
		rs(SPI1->STATR); rs(SPI1->DATAR);
		Delay_Us(1500);
		rs(SPI1->STATR); rs(SPI1->DATAR);
		pin(PC_(7), FLOAT_);
		RCC->APB2PRSTR |= RCC_SPI1RST; RCC->APB2PRSTR &= ~RCC_SPI1RST;
	} else {
		set(PC_(5), 0); set(PC_(6), 0); pin(PC_(5), OUT_); pin(PC_(6), OUT_);
		Delay_Us(100);
		m1 = sword(0xa5, 7, 4);
		Delay_Us(150);
		m1 = m1 << 4 | sword(0xa5, 3, 0);
		Delay_Us(2200);
		m2 = sword(0x3c, 7, 0);
		pin(PC_(5), FLOAT_); pin(PC_(6), FLOAT_);
	}
	sync();
	hs_pd(0);
	if (!me_sleeps()) { id3("e4.spi.miso"); H(m1); C('/'); H(m2); E(); }
	relay("e4.spi");
	(void)sbit;
}
/* E4 and E5, I2C (SCL PC2, SDA PC1, the pull-ups of board A): the slave (own address 0x3A) sleeps after 4 bits of the data byte 0xA5 (E4), or right after
 * ADDR while it stretches SCL (E5); the master by program goes on, then sends another transaction. */
static void od(int p, int v) { set(p, v); }
static void q_d(void) { Delay_Us(5); }
static void q_scl(int v) { od(PC_(2), v); if (v) for (int t = 0; !get(PC_(2)) && t < 3000; t++) Delay_Us(1); }
static int q_bit(int b) { od(PC_(1), b); q_d(); q_scl(1); q_d(); int v = get(PC_(1)); od(PC_(2), 0); q_d(); return v; }
static int q_byte(int v, int from, int to) { for (int i = from; i >= to; i--) q_bit((v >> i) & 1); return to == 0 ? !q_bit(1) : 0; }
static void q_start(void) { od(PC_(1), 1); q_scl(1); q_d(); od(PC_(1), 0); q_d(); od(PC_(2), 0); q_d(); }
static void q_stop(void) { od(PC_(1), 0); q_d(); q_scl(1); q_d(); od(PC_(1), 1); q_d(); }
static void e4_i2c(int e5) {
	RCC->APB1PCENR |= RCC_APB1Periph_I2C1;
	sync();
	uint32_t a[8] = { 0 };
	if (me_sleeps()) {
		RCC->APB1PRSTR |= RCC_I2C1RST; RCC->APB1PRSTR &= ~RCC_I2C1RST;
		I2C1->CTLR2 = 24; I2C1->OADDR1 = 0x74; I2C1->CTLR1 = 0x401;
		pin(PC_(1), AFOD_); pin(PC_(2), AFOD_);
		for (int t = 0; t < 20000 && !(I2C1->STAR1 & 2); t++) {}
		rs2(I2C1->STAR1);
		if (!e5) { (void)I2C1->STAR2; Delay_Us(4 * 20 + 10); }
		nap();
		rs2(I2C1->STAR1); rs2(I2C1->STAR2);
		if (e5) { Delay_Us(50); (void)I2C1->STAR1; (void)I2C1->STAR2; }
		Delay_Us(2500);
		rs2(I2C1->STAR1); rs2(I2C1->STAR2); rs(I2C1->DATAR);
		Delay_Us(1500);
		rs2(I2C1->STAR1); rs2(I2C1->STAR2); rs(I2C1->DATAR);
		pin(PC_(1), FLOAT_); pin(PC_(2), FLOAT_);
		RCC->APB1PRSTR |= RCC_I2C1RST; RCC->APB1PRSTR &= ~RCC_I2C1RST;
	} else {
		set(PC_(1), 1); set(PC_(2), 1); pin(PC_(1), OD_); pin(PC_(2), OD_);
		Delay_Us(100);
		q_start();
		a[0] = q_byte(0x74, 7, 0);
		if (e5) {
			/* bit 7 of 0xA5 on SDA, SCL released by the master: is it held low by the sleeping slave? */
			od(PC_(1), 1); q_d(); od(PC_(2), 1);
			Delay_Us(100); a[1] = get(PC_(2)); Delay_Us(400); a[2] = get(PC_(2));
			for (int t = 0; !get(PC_(2)) && t < 5000; t++) Delay_Us(1);
			a[3] = get(PC_(2));
			q_d(); od(PC_(2), 0); q_d();
			a[4] = q_byte(0xa5, 6, 0);
		} else {
			q_byte(0xa5, 7, 4);
			Delay_Us(60);
			a[4] = q_byte(0xa5, 3, 0);
		}
		q_stop();
		Delay_Us(e5 ? 2500 : 3000);
		q_start(); a[5] = q_byte(0x74, 7, 0); a[6] = q_byte(0x77, 7, 0); q_stop();
		pin(PC_(1), FLOAT_); pin(PC_(2), FLOAT_);
	}
	sync();
	if (!me_sleeps()) { id3(e5 ? "e5.master" : "e4.i2c.master"); for (int i = 0; i < 7; i++) { D((int)a[i]); C(' '); } E(); }
	relay(e5 ? "e5.slave" : "e4.i2c");
}

/* E3: the sleeper waits for a falling edge on PC2 (EXTI line 2, event) in standby; it raises PC5 right before it goes to sleep and pulls PC5 low as the first
 * thing after the wake. The other board pulls PC2 low d cycles after it saw PC5 rise and records both edges (TIM2 mapping 01: CH2 PC2, CH1 PC5): the cycles
 * from its edge to the answer. A coarse scan of d, then a fine one around the window where the clocks stop; the first time no answer comes the scan ends
 * (the sleeper is stuck until its IWDG resets it). */
static int e3_one(int d) {
	sync();
	int w = 0;
	if (me_sleeps()) {
		set(PC_(5), 0); pin(PC_(5), OUT_);
		pin(PC_(2), FLOAT_);
		AFIO->EXTICR = 2u << 4; EXTI->FTENR = 1u << 2; EXTI->RTENR = 0; EXTI->EVENR = 1u << 2; EXTI->INTENR = 0; EXTI->INTFR = 0x3ff;
		deep(1);
		j_start(); j_w(&GPIOC->BSHR, 1u << 5); op_(0x10500073); op_(0x10500073); j_w(&GPIOC->BCR, 1u << 5); j_go();
		deep(0); SystemInit();
		EXTI->EVENR = 0; EXTI->FTENR = 0; AFIO->EXTICR = 0;
		Delay_Us(200);
		pin(PC_(5), FLOAT_);
	} else {
		pin(PC_(5), FLOAT_);
		set(PC_(2), 1); pin(PC_(2), OUT_);
		timers_reset(); AFIO->PCFR1 = 1u << 8;
		TIM2->ATRLR = 0xffff; TIM2->CHCTLR1 = 1 | 1u << 8; TIM2->CCER = 3 | 3u << 4; TIM2->CTLR1 = TIM_CEN;
		j_start();
		op_(8u << 20 | 12u << 15 | 2u << 12 | 13u << 7 | 0x03);          /* lw a3, 8(a2): GPIOC INDR */
		op_(0x20u << 20 | 13u << 15 | 7u << 12 | 13u << 7 | 0x13);       /* andi a3, a3, 0x20 */
		op_(0x7fu << 25 | 13u << 15 | 0u << 12 | 25u << 7 | 0x63);       /* beq a3, x0, -8 */
		j_wait(d);
		j_w(&GPIOC->BCR, 1u << 2);
		j_go();
		for (int t = 0; t < 8000 && !(TIM2->INTFR & 2); t++) Delay_Us(1);
		w = TIM2->INTFR & 2 ? (int)(uint16_t)(TIM2->CH1CVR - TIM2->CH2CVR) : -1;
		Delay_Us(300);
		set(PC_(2), 1); Delay_Us(20); pin(PC_(2), FLOAT_);
		AFIO->PCFR1 = 0;
	}
	/* a stuck sleeper never comes back: the other board stops here */
	if (!me_sleeps() && w < 0) { id3("e3.stuck"); D(d); E(); return -1; }
	sync();
	return w;
}
static void e3(void) {
	if (me_sleeps()) { E3MARK = 0x45334533u; IWDG->CTLR = 0x5555; IWDG->PSCR = 4; IWDG->RLDR = 1000; IWDG->CTLR = 0xaaaa; IWDG->CTLR = 0xcccc; hs_feed = 1; }
	int last = -2;
	if (!me_sleeps()) id3("e3.coarse");
	for (int d = 200; d <= 3000; d += 50) {
		int w = e3_one(d);
		if (w == -1) return;
		if (!me_sleeps() && (w < last - 60 || w > last + 60)) { D(d); C('='); D(w); C(' '); cont(); last = w; }
	}
	if (!me_sleeps()) { E(); id3("e3.fine1"); }
	for (int d = 700; d <= 1100; d += 2) {
		int w = e3_one(d);
		if (w == -1) return;
		if (!me_sleeps() && (w < last - 60 || w > last + 60)) { D(d); C('='); D(w); C(' '); cont(); last = w; }
	}
	if (!me_sleeps()) { E(); id3("e3.fine2"); }
	mm_t m; mm_clr(&m);
	for (int d = 1300; d <= 1600; d++) {
		int w = e3_one(d);
		if (w == -1) return;
		if (!me_sleeps()) { if (w < last - 60 || w > last + 60) { D(d); C('='); D(w); C(' '); cont(); last = w; } mm_add(&m, w); }
	}
	if (!me_sleeps()) { E(); id3("e3.wake"); mm_print(&m); E(); }
	E3MARK = 0; /* the IWDG keeps running: link_end feeds it */
}
#elif PART == 4
// ------------------------------------------------------------------------------------------------ E6: CSS with SYSCLK from HSE (wire 9: PC4 of board A to PA1 of board B)
// Board A gives its HSI (24 MHz) on MCO (PC4); board B takes it as HSE in bypass (PA1 = OSC_IN, AFIO PA12_RM) and runs SYSCLK from it, directly (step 1) or
// through the PLL (step 2), with CSSON; then board A switches MCO off. Board B (under its IWDG) prints its NMI count and RCC behind it. Step 0: the same with
// SYSCLK from the HSI (the reference of docs/RCC.md).
#define E6MARK (*(volatile uint32_t *)0x20000400u)
static volatile int nmi_n;
void NMI_Handler(void) __attribute__((interrupt));
void NMI_Handler(void) { nmi_n++; RCC->INTR |= RCC_CSSC; }
static void e6(void) {
	if (!roleA && (RCC->RSTSCKR & RCC_IWDGRSTF) && (E6MARK >> 8) == 0x453600u) { id("e6.stuck"); D((int)(E6MARK & 0xff)); E(); }
	E6MARK = 0; RCC->RSTSCKR |= RCC_RMVF;
	if (!roleA) { IWDG->CTLR = 0x5555; IWDG->PSCR = 4; IWDG->RLDR = 2000; IWDG->CTLR = 0xaaaa; IWDG->CTLR = 0xcccc; hs_feed = 1; }
	for (int step = 0; step < 3; step++) {
		sync();
		if (roleA) {
			RCC->CFGR0 = (RCC->CFGR0 & ~(7u << 24)) | 5u << 24; /* MCO = HSI */
			pin(PC_(4), AF_);
			Delay_Ms(30);
			sync();
			Delay_Ms(2);
			RCC->CFGR0 &= ~(7u << 24);
			Delay_Ms(40);
			pin(PC_(4), FLOAT_);
		} else {
			AFIO->PCFR1 |= AFIO_PCFR1_PA12_REMAP;
			RCC->CTLR |= RCC_HSEBYP | RCC_HSEON;
			Delay_Ms(10);
			uint32_t rdy = RCC->CTLR;
			nmi_n = 0;
			RCC->INTR = RCC_CSSC;
			if (step == 1) { RCC->CFGR0 = (RCC->CFGR0 & ~3u) | 1; }
			if (step == 2) {
				RCC->CFGR0 = (RCC->CFGR0 & ~3u); /* HSI while the PLL changes its source */
				RCC->CTLR &= ~RCC_PLLON; while (RCC->CTLR & RCC_PLLRDY) {}
				RCC->CFGR0 |= RCC_PLLSRC; RCC->CTLR |= RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {}
				RCC->CFGR0 = (RCC->CFGR0 & ~3u) | 2;
			}
			RCC->CTLR |= RCC_CSSON;
			E6MARK = 0x45360000u | (uint32_t)step;
			uint32_t c0 = RCC->CFGR0;
			sync();
			/* the clock goes away 2 ms later; count turns until the NMI (HCLK from HSE: the same speed) */
			int turns = 0;
			for (int t = 0; t < 2000000 && !nmi_n; t++) { turns++; IWDG->CTLR = 0xaaaa; }
			uint32_t intr = RCC->INTR, cfgr = RCC->CFGR0, ctlr = RCC->CTLR;
			E6MARK = 0;
			/* back to HSI and the PLL from the HSI */
			RCC->CTLR &= ~RCC_CSSON;
			RCC->CFGR0 &= ~3u; while (RCC->CFGR0 & 0xc) {}
			RCC->CTLR &= ~(RCC_PLLON | RCC_HSEON | RCC_HSEBYP);
			RCC->CFGR0 &= ~RCC_PLLSRC;
			SystemInit();
			AFIO->PCFR1 &= ~AFIO_PCFR1_PA12_REMAP;
			Delay_Ms(30);
			id("e6.step"); D(step); C(' '); H(rdy & 0x3ffff); C('/'); H(c0 & 0xffff); C(' '); D(nmi_n); C(' '); D(turns > 0); C(' '); H(intr); C('/'); H(cfgr & 0xffff); C('/'); H(ctlr); E();
		}
		sync();
	}
}
#endif

int main() {
#if PART == 5
	/* a sleeper stuck in E3 and reset by its IWDG (the mark in the free SRAM between the variables and the stack): nothing more */
	if ((RCC->RSTSCKR & RCC_IWDGRSTF) && E3MARK == 0x45334533u) { E3MARK = 0; mute_ = 1; while (1) {} }
	E3MARK = 0;
	RCC->RSTSCKR |= RCC_RMVF;
#endif
	link_start();
	RCC->APB2PCENR |= RCC_APB2Periph_USART1;
	hsi_ratio();
#if PART == 1
	group_rate();
	group_rts();
	group_sync();
	group_map2();
	group_adc();
#elif PART == 3
	RCC->APB1PCENR |= RCC_APB1Periph_PWR;
	e4_usart();
	e4_spi();
	e4_i2c(0);
	e4_i2c(1);
#elif PART == 5
	RCC->APB1PCENR |= RCC_APB1Periph_PWR;
	e3();
#elif PART == 4
	e6();
#endif
	link_end();
}
