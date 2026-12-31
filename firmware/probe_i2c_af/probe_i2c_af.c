// What the next transfer of I2C1 does when the program leaves AF set (M41, docs/QUESTIONS.md Q-055): the Wire library of the Arduino core never clears it.
// One image for both wired boards (../probe_common/link.h), SCL PC2, SDA PC1; each board is the master once, the other one its slave (peripheral).
//   I2CAF <board>.<case> <STAR1, STAR2 and data of the steps, hexadecimal, joined by />
// Every case of the master: START, the address 0x08 that nobody has, AF; then what the name says; then a transfer with the slave 0x3A.
// The waits look only for the flag they wait for: AF is set all the time.
#define PROBE_NAME "I2CAF"
#define SEQ_A0 I2C1_BASE
#define SEQ_MAX 60
#define SEQ_INPLACE
#define NCAP 4
#include "../probe_common/link.h"

#define I2 I2C1
#define SCL_ PC_(2)
#define SDA_ PC_(1)
#define PE_ 0x0001
#define START_ 0x0100
#define STOP_ 0x0200
#define ACK_ 0x0400
#define SB_ 0x0001
#define ADDR_ 0x0002
#define BTF_ 0x0004
#define STOPF_ 0x0010
#define RXNE_ 0x0040
#define TXE_ 0x0080
#define AF_F 0x0400
#define BUSY_ 0x0002
#define OWN 0x74    /* the slave 0x3A */
#define NOBODY 0x10 /* 0x08 */

static void lines(int mode) { pin(SCL_, mode); pin(SDA_, mode); }
static void i2c_rst(void) { RCC->APB1PRSTR |= RCC_I2C1RST; RCC->APB1PRSTR &= ~RCC_I2C1RST; }
static void i2c_cfg(int freq, int ck, int oaddr) {
	i2c_rst();
	I2->CTLR2 = (uint16_t)freq; I2->CKCFGR = (uint16_t)ck; I2->OADDR1 = (uint16_t)oaddr;
	I2->CTLR1 = PE_ | ACK_;
	lines(AFOD_);
}
static void i2c_off(void) { i2c_rst(); lines(FLOAT_); }
/* STAR1 once one of the flags `m` is set (polling, at most `us`), 0 when none came */
static uint32_t wf(uint32_t m, int us) {
	for (int t = 0; t < us * 5; t++) { uint32_t s = I2->STAR1; if (s & m) return s; }
	return 0;
}
static int wbusy(int us) { for (int t = 0; t < us * 5; t++) { if (!(I2->STAR2 & BUSY_)) return 1; } return 0; }

static uint32_t lgb[48];
static int nlg;
static void lg(uint32_t v) { if (nlg < 48) lgb[nlg++] = v; }
static void st2(void) { lg(I2->STAR1); lg(I2->STAR2); }
static const char *const AB[2] = { "A.", "B." };

enum { WRITE, CLEARED, RESTART, READ1, READ3, LATE, SCAN, NKIND };
static const char *const name_[NKIND] = { "write", "cleared", "restart", "read1", "read3", "late", "scan" };

/* START and an address; the flags of the answer */
static uint32_t address(int a, uint32_t flag) {
	I2->CTLR1 |= START_;
	uint32_t s = wf(SB_, 3000);
	lg(s);
	if (!s) return 0;
	I2->DATAR = (uint16_t)a;
	s = wf(flag, 3000);
	lg(s); lg(I2->STAR2);
	return s;
}
static void stop(void) { I2->CTLR1 |= STOP_; lg((uint32_t)wbusy(3000)); st2(); }
static void write2(void) {
	st2();
	lg(wf(TXE_, 3000)); I2->DATAR = 0x11;
	lg(wf(TXE_, 3000)); I2->DATAR = 0x22;
	lg(wf(BTF_, 3000)); st2();
}
static void master(int kind) {
	/* LATE as the Wire library at 48 MHz: FREQ 48 and STOP 3 ms behind the NACK */
	i2c_cfg(kind == LATE ? 48 : 24, 240, 0);
	Delay_Us(300);
	address(NOBODY, AF_F);
	if (kind == LATE) Delay_Ms(3);
	if (kind != RESTART) stop();
	if (kind == CLEARED) { I2->STAR1 = 0; st2(); }
	if (kind == SCAN) { address(OWN, ADDR_); stop(); }
	if (kind == READ1 || kind == READ3) {
		int n = kind == READ1 ? 1 : 3;
		if (n == 1) I2->CTLR1 = PE_;
		address(OWN | 1, ADDR_);
		for (int i = 0; i < n; i++) {
			lg(wf(RXNE_, 3000)); 
			if (i == n - 2) I2->CTLR1 = PE_;
			lg(I2->DATAR);
		}
	} else {
		address(OWN, ADDR_);
		write2();
	}
	stop();
}
/* The slave: flags and data of `n` transfers, until a wait of 12 ms ends without any */
static void slave(int n) {
	i2c_cfg(24, 0, OWN);
	int v = 0xa1;
	while (n-- > 0) {
		uint32_t s = wf(ADDR_, 12000);
		lg(s);
		if (!s) break;
		lg(I2->STAR2);
		for (int t = 0; t < 10; t++) {
			s = wf(TXE_ | RXNE_ | STOPF_ | AF_F, 12000);
			lg(s);
			if (!s) break;
			if (s & AF_F) { I2->STAR1 = 0; break; }
			if (s & STOPF_) { I2->CTLR1 = PE_ | ACK_; break; }
			if (s & RXNE_) lg(I2->DATAR);
			else I2->DATAR = (uint16_t)v++;
		}
	}
	Delay_Us(100);
	st2();
}

int main() {
	link_start();
	RCC->APB1PCENR |= RCC_APB1Periph_I2C1;
	for (int who = 0; who < 2; who++) for (int kind = 0; kind < NKIND; kind++) {
		sync();
		if (roleA ? who == 0 : who == 1) master(kind); else slave(kind == SCAN ? 2 : 1);
		sync();
		i2c_off();
		S(PROBE_NAME " "); S(AB[who]); S(name_[kind]); C(' ');
		for (int i = 0; i < nlg; i++) { H(lgb[i]); if (i + 1 < nlg) C('/'); cont(); }
		E();
		nlg = 0;
	}
	link_end();
}
