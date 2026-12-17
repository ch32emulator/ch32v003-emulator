// Option bytes and write protection of the chip (M16): docs/PRUZKUM-PERIFERII.md 6, groups E and D2. Output as in probe_flash_a (probe_common/flash.h).
// Allowed changes (P13 a): Data0, Data1, bits 0, 2, 5 of USER, bit 15 of WRPR; see ob_core in flash.h. Whatever happens, a start from the programmer finds a block that is not the factory one and
// puts the factory values back (first). Two parts: -DPART=1: E1 to E5, IWDG_SW, write protection, D2, at the end the mass erase with a protected sector; -DPART=2: START_MODE = 0 over a power
// cycle and STANDBY_RST. The debug link is dead behind a standby, so part 2 keeps its results in the flash and prints them at a start from the programmer (marks POWER and STANDBY for the bench).
#define ALLOW_OB
#define WDG_KEEP (K->magic == MAGIC && K->out[24] == 0xd06) /* the next phase measures the period of the hardware watchdog */
/* IWDG_SW = 0: the watchdog runs already, with 4096 counts of LSI / 4: make them 8 s */
#define AT_START() do { if (!(FR(OBR) & 4)) { if (!WDG_KEEP) { IWDG->CTLR = 0x5555; IWDG->PSCR = 6; IWDG->RLDR = 0xfff; } IWDG->CTLR = 0xaaaa; } } while (0)
#if PART == 1
#define AT_FIRST() first()
static void first(void);
#endif
#include "../probe_common/flash.h"

static void obline(const char *n) { id(n); for (int i = 0; i < 4; i++) HS(OBW[i]); HS(FR(OBR)); HS(FR(WPR)); E(); }
static void capob(const char *n) { id(n); HS(CAP->f[OBR / 4]); HS(CAP->f[WPR / 4]); HS(CAP->f[STATR / 4]); HS(CAP->rstsckr); E(); }
#define ODW(o, v) { WW, OPT, o, v }
#define ODH(o, v) { WH, OPT, o, v }
#define ODB(o, v) { WB, OPT, o, v }
#define OR(o) { RW, OPT, o, 0 }

#define SPIN T_(400)
#if PART == 1
static void first(void) { if (!ob_isfactory()) { obline("restore.found"); ob_factory(0); obline("restore.now"); flush(); K->done = RETURNED; soft_reset(); } }

// ------------------------------------------------------------------------------------------------ E1 to E5
static void p_read(int a) {
	(void)a;
	capob("ob.reset"); id("ob.block"); for (int i = 0; i < 16; i++) HS(OBW[i]); E();
	bootsum("boot.sum");
	unlock(); for (int p = 16; p < 32; p++) full(p); fresh(20); fresh(21); /* for the write protection */
}
/* E2: the block is written with other data, Data0 and Data1 first left erased; FLASH_OBR and FLASH_WPR keep what the last reset loaded */
static void p_write(int a) {
	uint32_t was = FR(OBR), wpr = FR(WPR);
	ob_set(0xf5, -1, -1, 0xff, a);
	id(a ? "ob.erase.ram" : "ob.erase"); for (int i = 0; i < 5; i++) HS(OBW[i]); HS(obt_[2]); HS(obt_[3]); HS(FR(OBR) ^ was); HS(FR(WPR) ^ wpr); E();
	id(a ? "val.ob.erase.ram" : "val.ob.erase"); DS(obt_[0]); DS(obt_[1]); E();
}
/* E4: the reset loaded a block with erased Data0 and Data1; E3: programming, only Data0 and Data1 (offsets 4 to 7) */
static void p_pair(int a) {
	(void)a;
	capob("ob.pair");
	unlock(); FR(OBKEYR) = KEY1; FR(OBKEYR) = KEY2;
	SL("ob.nomode", W(CTLR, OBWRE), ODH(4, 0x55), RS, OR(4));
	SL("ob.plain", W(CTLR, OBWRE | OBPG), RC, ODH(4, 0x12f3), BSY, SPIN, RS, OR(4), ODH(4, 0x00c6), BSY, SPIN, RS, OR(4));
	SL("ob.strt", W(CTLR, OBWRE | OBPG), W(CTLR, OBWRE | OBPG | STRT), RS, ODH(6, 0xffa7), BSY, SPIN, RS, RC, OR(4));
	ob_set(0xf5, -1, -1, 0xff, 0);
	SL("ob.byte", W(CTLR, OBWRE | OBPG), ODB(4, 0x81), BSY, SPIN, RS, OR(4));
	SL("ob.byte-high", W(CTLR, OBWRE | OBPG), ODB(7, 0x3c), BSY, SPIN, RS, OR(4));
	ob_set(0xf5, -1, -1, 0xff, 0);
	SL("ob.word", W(CTLR, OBWRE | OBPG), ODW(4, 0x00340012), BSY, SPIN, RS, OR(4));
	SL("ob.mode-pg", W(CTLR, OBWRE | PG), ODH(4, 0x0034), BSY, SPIN, RS, OR(4));
	SL("ob.locked", W(CTLR, 0), W(CTLR, OBPG), RC, ODH(6, 0x0034), RS, OR(4), W(CTLR, 0));
	ob_set(0xf5, -1, 0x34, 0xff, 0); /* Data0 and its inverse do not match: programmed twice */
	SL("ob.twice", W(CTLR, OBWRE | OBPG), ODH(4, 0x00f3), BSY, SPIN, ODH(4, 0x00c6), BSY, SPIN, RS, OR(4), W(CTLR, 0));
}
static void p_twice(int a) { (void)a; capob("ob.twice.reset"); ob_set(0xf5, 0x12, 0x34, 0xff, 0); obline("ob.data"); /* the registers still hold what the reset found */ }
/* E5: the block behind a software reset; then IWDG_SW = 0 */
static void p_data(int a) { (void)a; capob("ob.data.reset"); ob_set(0xf5, 0xff, 0x00, 0xff, 1); obline("ob.data2"); }
static void p_iwdg(int a) { (void)a; capob("ob.data2.reset"); ob_set(0xf4, 0xff, 0xff, 0xff, 0); obline("iwdg.set"); }
/* E7: the watchdog runs behind the software reset; then its full time from a reload until it resets the chip (CNT of the SysTick keeps its value over the reset), then behind that reset */
static void lsi(const char *n) { capob(n); id("iwdg.lsi"); HS(RCC->RSTSCKR & 3); E(); }
static void p_iwdg1(int a) { (void)a; lsi("iwdg.reset.soft"); K->out[24] = 0xd06; }
static void p_iwdg2(int a) { (void)a; K->out[24] = 0; K->done = RETURNED; flush(); IWDG->CTLR = 0xaaaa; K->out[1] = SysTick->CNT; while (1) {} }
static void p_iwdg3(int a) { (void)a; uint32_t t = CAP->cnt - K->out[1]; lsi("iwdg.reset.iwdg"); id("val.iwdg.time"); DS(t); E(); ob_factory(0); obline("iwdg.restored"); }

// ------------------------------------------------------------------------------------------------ E8, D2: the last sector (pages 16 to 31) is protected
static void p_wpset(int a) { (void)a; ob_set(0xf5, 0xff, 0xff, 0x7f, 0); obline("wp.set"); }
static void p_wp(int a) {
	if (a == 0) capob("wp.reset");
	unlock(); fresh(0); fresh(1); full(2); fresh(3);
#define WP(name, ...) CUTS(name, 2, __VA_ARGS__)
	if (a == 0) WP("wp.pg", W(CTLR, PG), DH(64 * 20, 0x1234), RS, BSY, SPIN, RS, RC, DH(64, 0x1234), BSY, SPIN, RS);
	if (a == 1) WP("wp.fter", AT(17), OP(FTER), RS, RC, BSY, SPIN, RS, RC);
	if (a == 2) WP("wp.per", AT(16), OP(PER), RS, RC, BSY, SPIN, RS, RC);
	if (a == 3) WP("wp.ftpg", W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, SPIN, DW(64 * 21, 0x1234), W(CTLR, FTPG | LOAD), BSY, SPIN, RS, AT(21), W(CTLR, FTPG | STRT), RS, BSY, SPIN, RS);
	if (a == 4) WP("wp.after", AT(17), OP(FTER), BSY, SPIN, RS, AT(2), W(CTLR, FTER | STRT), BSY, SPIN, RS, W(STATR, 0x10), RS, W(STATR, 0x20), RS);
	if (a == 5) WP("wp.clear", AT(17), OP(FTER), BSY, SPIN, RS, W(STATR, 0x20), RS, W(STATR, 0), RS, W(STATR, 0x10), RS);
	if (a == 6) WP("wp.same", W(CTLR, PG), DH(64 * 16, 0x1101), BSY, SPIN, RS, W(CTLR, 0), W(CTLR, LOCK), DH(64 * 16, 0), RS);
}
#define NWP 7
static void arm_(int max, int clear) { FR(CTLR) = 0; FR(STATR) = 0x30; irq_n = 0; irq_statr = 0; irq_max = (uint32_t)max; irq_clear = (uint32_t)clear; NVIC->IPRR[0] = 1u << FLASH_IRQn; NVIC->IENR[0] = 1u << FLASH_IRQn; }
#define IRQ(name, max, clear, ...) do { arm_(max, clear); SC(name, __VA_ARGS__, SPIN); S("/ "); DS(irq_n); HS(irq_statr); HS(NVIC->IPR[0] >> FLASH_IRQn & 1); NVIC->IRER[0] = 1u << FLASH_IRQn; E(); } while (0)
static void p_wpint(int a) {
	unlock();
	if (a == 0) IRQ("wp.int", 9, 1, AT(17), OP(FTER | ERRIE), BSY, SPIN, RS);
	if (a == 1) IRQ("wp.int-level", 9, 0, AT(17), OP(FTER | ERRIE), BSY, SPIN, RS);
	if (a == 2) IRQ("wp.int-eopie", 9, 1, AT(17), OP(FTER | EOPIE), BSY, SPIN, RS);
	if (a == 3) IRQ("wp.int-later", 9, 1, AT(17), OP(FTER), BSY, SPIN, W(CTLR, ERRIE), SPIN, RS);
	if (a == 4) IRQ("wp.int-pg", 9, 1, W(CTLR, PG | ERRIE), DH(64 * 20, 0x1234), BSY, SPIN, RS);
	if (a == 5) IRQ("wp.int-bufrst", 9, 1, AT(17), W(CTLR, FTPG | EOPIE | ERRIE), W(CTLR, FTPG | BRST | EOPIE | ERRIE), BSY, SPIN, RS);
}
#define NWPINT 6

/* The mass erase with a protected sector, from a copy in the SRAM over the functions that are not needed any more; the factory option bytes go back in the same run, before anything is printed. */
#define INL static inline __attribute__((always_inline))
INL void tx(uint32_t c_) { for (uint32_t w = 0; w < 3000000 && (*DMDATA0 & 0x80); w++) {} *DMDATA1 = 0; *DMDATA0 = 0x85 | c_ << 8; }
INL void txh(uint32_t v) { for (int i = 28; i >= 0; i -= 4) { uint32_t d = (v >> i) & 15; tx(d < 10 ? '0' + d : 'a' + d - 10); } tx(' '); }
INL const char *txs(const char *s) { while (*s) tx((uint32_t)*s++); return s + 1; }
__attribute__((noinline, used, section(".text.mass"))) static void mass(const char *t1) {
	volatile uint32_t *cnt = &SysTick->CNT;
	uint32_t r_[12];
	r_[6] = FR(WPR);
	FR(CTLR) = OBWRE | MER; uint32_t t = *cnt; FR(CTLR) = OBWRE | MER | STRT; r_[0] = FR(STATR); while ((FR(STATR) & 1) && *cnt - t < 48000000) {} t = *cnt - t; r_[1] = FR(STATR); uint32_t w_ = *cnt; while (*cnt - w_ < 4800) {}
	FR(CTLR) = OBWRE; FR(STATR) = 0x30;
	for (int s = 0; s < 3; s++) { uint32_t n = 0, to = s == 0 ? 0x3800 : s == 1 ? 0x3c00 : 0x4000; for (uint32_t a = s == 0 ? 0 : s == 1 ? 0x3800 : 0x3c00; a < to; a += 4) if (*(volatile uint32_t *)(0x08000000 + a) != ~0u) n++; r_[2 + s] = n; }
	r_[5] = OBW[0];
	uint32_t o[4]; r_[7] = (uint32_t)ob_core(0xf5, 0xff, 0xff, 0xff, o, 1);
	for (int i = 0; i < 4; i++) r_[8 + i] = OBW[i];
	t1 = txs(t1); for (int i = 0; i < 12; i++) txh(r_[i]);
	tx('\n'); t1 = txs(t1); txh(t); tx('\n');
	if (!r_[7]) while (*t1++) {} /* no END: the bench must not touch the chip */
	txs(t1);
	while (1) IWDG->CTLR = 0xaaaa;
}
static void p_mass(void) {
	if (!ob_ok() || (FR(STATR) & 0x4000) || (OBW[2] & 0xff0000) != 0x7f0000) die("mass");
	unlock(); for (int p = 16; p < 32; p++) if (p != 20 && p != 21 && blank(p)) { id("wp.gone"); DS((uint32_t)p); E(); }
	full(0); FR(OBKEYR) = KEY1; FR(OBKEYR) = KEY2; if (!(FR(CTLR) & OBWRE)) die("mass");
	static const char tx_[] = PROBE_NAME " wp.mer \0" PROBE_NAME " val.wp.mer \0" PROBE_NAME ".END\n\0RDPR!\n";
	char *q = (char *)x_; for (unsigned i = 0; i < sizeof(tx_); i++) q[i] = tx_[i];
	asm volatile(".option arch, +zicsr\n csrci mstatus, 8");
	flush();
	uint32_t *d = vec_ + 40; const uint32_t *f = (const uint32_t *)((uint32_t)mass & ~3u);
	for (int i = 0; i < 264; i++) d[i] = f[i]; /* to 0x200004c0 */
	((void (*)(const char *))((uint32_t)d + ((uint32_t)mass & 3)))(q);
}
static const phase_t ph[] = {
	{ p_read, 1, 0 }, { p_write, 2, 0 }, { p_pair, 1, 0 }, { p_twice, 1, 0 }, { p_data, 1, 0 }, { p_iwdg, 1, 0 },
	{ p_iwdg1, 1, 0 }, { p_iwdg2, 1, 0 }, { p_iwdg3, 1, 0 }, { p_wpset, 1, 0 }, { p_wp, NWP, 10 }, { p_wpint, NWPINT, 10 },
};
int main(void) {
	phases(ph, sizeof(ph) / sizeof(ph[0]));
	flush(); Delay_Ms(20);
	p_mass(); /* prints FLASHPROBE.END itself */
}
#else
// ------------------------------------------------------------------------------------------------ START_MODE, STANDBY_RST
/* The results lie in the pages 0 to 4 (page 5: the run is over), programmed by half words: word 0 is the mark. The state of the run behind a reset of its own is in K->phase. */
#define MARK 0x1234
#define SIGN 0xc01db007u /* in the SRAM while the bench is to switch the power off */
static void rec(int p, int i, uint32_t v) { unlock(); FR(CTLR) = PG; volatile uint16_t *h = (volatile uint16_t *)(PAGE(p) + 4 * (uint32_t)i); if ((uint16_t)v != 0xffff) { h[0] = (uint16_t)v; busy(); } if (v >> 16 != 0xffff) { h[1] = (uint16_t)(v >> 16); busy(); } FR(CTLR) = 0; FR(STATR) = 0x30; }
static int has(int p) { return (CELL(p, 0) & 0xffff) == MARK; }
static void show(const char *n, int p, int k) { id(n); for (int i = 1; i <= k; i++) HS(CELL(p, i)); E(); }
static void idle(void) { K->magic = 0; while (1) {} }
static void next(int phase) { K->phase = (uint32_t)phase; K->magic = MAGIC; soft_reset(); }
/* standby, woken by the AWU after 64 ms or (awu = 0) by nothing; returns when the core goes on */
static void standby(int awu) {
	RCC->APB1PCENR |= RCC_APB1Periph_PWR; RCC->RSTSCKR |= RCC_LSION; while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	if (awu) { EXTI->EVENR |= EXTI_Line9; EXTI->FTENR |= EXTI_Line9; PWR->AWUPSC = PWR_AWU_Prescaler_128; PWR->AWUWR = 63; PWR->AWUCSR |= 1 << 1; }
	PWR->CTLR |= PWR_CTLR_PDDS; PFIC->SCTLR |= 1 << 2;
	__WFE();
}
static void awake(void) { PFIC->SCTLR &= ~(1u << 2); PWR->CTLR &= ~PWR_CTLR_PDDS; PWR->AWUCSR = 0; SystemInit(); }
/* how: 1 the core went on behind the wfe, 2 the chip was reset and the SRAM kept its contents, 3 reset without them */
static void note(int p, int how, uint32_t rst, uint32_t cfgr0, uint32_t statr) { rec(p, 1, (uint32_t)how); rec(p, 2, rst); rec(p, 3, cfgr0); rec(p, 4, statr); rec(p, 5, FR(OBR)); rec(p, 0, MARK); }
static void finish(void) { ob_factory(0); if (!ob_isfactory()) die("factory"); next(4); }
static void sb(int p, int phase) { /* the mark of the phase stays in the SRAM while the chip sleeps */
	RCC->RSTSCKR = RCC_RMVF; RCC->RSTSCKR = 0;
	K->phase = (uint32_t)phase; K->magic = MAGIC;
	standby(phase != 5); uint32_t c_ = RCC->CFGR0, r_ = RCC->RSTSCKR; awake(); K->magic = 0;
	note(p, 1, r_ & 0xff000000, c_, FR(STATR));
}
int main(void) {
	AT_START();
	int at = K->magic == MAGIC ? (int)K->phase : 0;
	uint32_t user = OBW[0] >> 16 & 0xff, rst = CAP->rstsckr;
	K->magic = 0;
	SystemInit(); Delay_Ms(2);
	vectors_sram();
	if (at == 1 || at == 2) { /* the factory block: reset at the end of the standby (1); USER = 0xf1 is loaded (2) */
		if (at == 1) { note(1, 2, rst, CAP->ctlr, CAP->f[3]); ob_set(0xf1, 0xff, 0xff, 0xff, 0); next(2); }
		if (FR(OBR) & 0x10) die("OBR"); /* the block has to be in force */
		sb(2, 3); finish();
	}
	if (at == 3) { note(2, 2, rst, CAP->ctlr, CAP->f[3]); flush(); sb(4, 5); finish(); } /* once more without a wake-up: a reset all the same comes at the entry */
	if (at == 5) { note(4, 2, rst, CAP->ctlr, CAP->f[3]); finish(); }
	if (at == 4) { rec(3, 1, CAP->f[OBR / 4]); rec(3, 2, CAP->f[WPR / 4]); rec(3, 3, OBW[0]); rec(3, 4, OBW[1]); rec(3, 5, OBW[2]); rec(3, 6, OBW[3]); rec(3, 0, MARK); idle(); }
	/* a start from the programmer, or the power came back */
	if (user == 0xf1 && has(1) && !has(4)) { note(has(2) ? 4 : 2, 3, rst, CAP->ctlr, CAP->f[3]); finish(); }
	if (user == 0xd5 && !has(0) && K->out[10] != SIGN) { for (int i = 0; i < 6; i++) rec(0, i + 1, i == 0 ? rst : i == 1 ? CAP->f[3] : i == 2 ? CAP->f[OBR / 4] : i == 3 ? CAP->ctlr : i == 4 ? OBW[0] : 0); rec(0, 0, MARK); idle(); }
	for (volatile uint32_t i = 0; i < 16000000; i++) {} /* about 3 s: the programmer gets hold of the chip */
	id("uid"); line_[len_ - 1] = '='; H(ESIG->UNIID1); H(ESIG->UNIID2); E();
	/* A start behind the end (minichlink -i restarts the chip) must not begin again and leave USER = 0xd5 behind: page 5 says that the run is over until the bench writes a whole image of 16 KB. */
	if (has(5)) { obline("ob.over"); S(PROBE_NAME ".OVER"); E(); idle(); }
	if (has(3)) {
		show("power.mode0", 0, 5); show("standby.user-f5", 1, 5); show("standby.user-f1", 2, 5); if (has(4)) show("standby.no-awu", 4, 5); show("factory", 3, 6);
		if (!ob_isfactory()) { ob_factory(0); obline("restored"); }
		unlock(); for (int p = 0; p < 5; p++) fresh(p);
		obline("ob.end"); if (ob_isfactory()) rec(5, 0, MARK);
		S(PROBE_NAME ".END"); E(); idle();
	}
	if (user == 0xd5 && has(0)) {
		ob_factory(0); obline("power.restored"); S(PROBE_NAME ".STANDBY"); E(); flush(); Delay_Ms(500);
		sb(1, 1); ob_set(0xf1, 0xff, 0xff, 0xff, 0); next(2);
	}
	if (user != 0xd5 && !ob_isfactory()) { ob_factory(0); obline("restored"); }
	unlock(); for (int p = 0; p < 5; p++) fresh(p);
	if (user != 0xd5) ob_set(0xd5, 0xff, 0xff, 0xff, 0);
	obline("power.set"); if (!ob_ok()) die("RDPR"); K->out[10] = SIGN; S(PROBE_NAME ".POWER"); E(); idle();
}
#endif
