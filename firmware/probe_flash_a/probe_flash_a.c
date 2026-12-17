// FLASH controller of the chip, first half (M16): docs/PRUZKUM-PERIFERII.md 6, groups A (registers, locks), B (programming and erasing), C (times, the core), D1 (interrupt), F (boot loader area).
// One source, four parts (-DPART=1: A without A5, 2: A5 and B, 3: C, 4: D1, F and the mass erase), because the code has to stay below the test area: probe_flash_a1.elf to _a4.
// Output: FLASHPROBE <case> <values>, see probe_common/flash.h for the marks. The mass erase comes last: it erases the probe, its result is printed from the SRAM.
#include "../probe_common/flash.h"

#define NOKEY 0x12345678u
__attribute__((unused)) static uint32_t lg_[8];
__attribute__((unused)) static void id2(const char *a, const char *b) { S(PROBE_NAME " "); S(a); S(b); SP(); }

/* A5, C3: a page erase runs (page 0), then the access: page 0 and 1 hold the pattern, page 2 and 3 are empty */
__attribute__((unused)) static void set4(void) { unlock(); full(0); full(1); fresh(2); fresh(3); }
#define START AT(0), OP(FTER)
#define CASE(name, ...) do { set4(); CUTS(name, 1, __VA_ARGS__); } while (0)
#define SPIN T_(400) /* behind the end of an operation, before anything touches the flash */

__attribute__((unused)) static void p_sum(int a) { (void)a; bootsum("boot.end"); }

#if PART >= 3
static void tim2_1ms(uint32_t cyc) { TIM2->CTLR1 = 0; TIM2->DMAINTENR = 0; TIM2->ATRLR = (uint16_t)(cyc - 1); TIM2->CNT = 0; TIM2->SWEVGR = 1; TIM2->INTFR = 0; TIM2->DMAINTENR = TIM_UIE; NVIC->IPRR[1] = 1u << (TIM2_IRQn - 32); NVIC_EnableIRQ(TIM2_IRQn); irq_n = 0; irq_lat = irq_statr = 0; }
RAMFN static void sleep_(uint32_t c_, uint32_t *o) {
	volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; TIM2->CTLR1 = 1; FR(CTLR) = c_; asm volatile("wfi"); o[0] = *cnt - t; o[1] = FR(STATR); while (FR(STATR) & 1) {} o[2] = *cnt - t; o[3] = FR(STATR); calm();
}
#endif

#if PART == 1
// ------------------------------------------------------------------------------------------------ A: registers and locks
static void p_first(int a) {
	(void)a;
	id("val.first"); capf(); E();
	bootsum("boot.sum");
	unlock(); full(31);
	FR(OBKEYR) = KEY1; FR(OBKEYR) = KEY2;
	FR(ADDR) = PAGE(31); FR(CTLR) = OBWRE | FTER; FR(CTLR) = OBWRE | FTER | STRT; busy(); /* EOP = 1, OBWRE, modes, no LOCK */
	FR(CTLR) = OBWRE | PG | ERRIE | EOPIE;
	id("reset.before"); HS(FR(STATR)); HS(FR(CTLR)); E();
}
static void narrow(const char *n, int o, uint32_t base, uint32_t v) {
	volatile uint32_t *a = &FR(o);
	id2("w.", n);
	for (int i = 0; i < 6; i++) { *a = base; if (i < 4) ((volatile uint8_t *)a)[i] = (uint8_t)v; else ((volatile uint16_t *)a)[i - 4] = (uint16_t)v; HS(*a); }
	*a = base; E();
}
static void p_regs(int a) {
	(void)a;
	static const uint32_t pat[] = { ~0u, 0, 0x55555555, 0xaaaaaaaa, 0x08003800 };
	id("reset.after"); capf(); E();
	clocks(1, 1); /* HCLK 24 MHz: any LATENCY will do */
	id("hold.actlr"); for (int i = 0; i < 5; i++) { FR(ACTLR) = i == 4 ? 1 : pat[i]; HS(FR(ACTLR)); } FR(ACTLR) = 0;
	uint32_t w_[6]; for (int i = 0; i < 6; i++) { FR(ACTLR) = 0; if (i < 4) ((volatile uint8_t *)&FR(ACTLR))[i] = 1; else ((volatile uint16_t *)&FR(ACTLR))[i - 4] = 1; w_[i] = FR(ACTLR); }
	FR(ACTLR) = 1; clocks(0, 1); E();
	id("w.actlr"); for (int i = 0; i < 6; i++) HS(w_[i]);
	E();
	unlock();
	id("hold.addr"); for (int i = 0; i < 5; i++) { FR(ADDR) = pat[i]; HS(FR(ADDR)); } E();
	id("hold.other"); HS(FR(KEYR)); HS(FR(OBKEYR)); HS(FR(0x18)); HS(FR(MODEKEYR)); HS(FR(BOOTKEYR)); for (int o = 0x30; o < 0x40; o += 4) HS(FR(o)); E();
	id("val.hold.2c"); HS(FR(0x2c)); E(); /* differs from chip to chip */
	/* each bit of CTLR alone, STRT, LOCK and FLOCK left out: the bits that hold, then those with another result; STATR behind each */
	uint32_t m = 0; id("hold.ctlr");
	for (int b = 0; b < 32; b++) if (b != 6 && b != 7 && b != 15) {
		FR(CTLR) = 1u << b; uint32_t r_ = FR(CTLR); Delay_Us(2); uint32_t s = FR(STATR); FR(CTLR) = 0; uint32_t z = FR(CTLR); FR(STATR) = 0x30;
		if (r_ == 1u << b) m |= r_; else if (r_) { D(b); C('='); HS(r_); }
		if (s != 0x8000 || z) { D(b); C(':'); H(s); C('/'); HS(z); }
	}
	HS(m); E();
	narrow("ctlr", CTLR, 0, 0x1011); narrow("ctlr.over", CTLR, ERRIE | PER, 0x1011); FR(CTLR) = 0;
	narrow("addr", ADDR, 0x08003844, 0x3812);
	id("w.statr"); for (int i = 0; i < 6; i++) { er(30); FR(ADDR) = PAGE(30); FR(CTLR) = FTER; FR(CTLR) = FTER | STRT; busy(); FR(CTLR) = 0; volatile uint32_t *q = &FR(STATR); if (i < 4) ((volatile uint8_t *)q)[i] = 0x20; else ((volatile uint16_t *)q)[i - 4] = 0x20; HS(*q); } FR(STATR) = 0x30; E();
	SL("hold.statr", RS, W(STATR, 0x3fff), RS, W(STATR, 0x4000), RS, W(STATR, 0), RS);
}
/* A3: each behind its own reset: the state stays until the next one */
static void p_key(int a) {
	static const st s0[] = { W(KEYR, NOKEY), RC, KEYS(KEYR), RC, { 0 } };
	static const st s1[] = { W(KEYR, KEY1), W(KEYR, NOKEY), RC, KEYS(KEYR), RC, { 0 } };
	static const st s2[] = { W(KEYR, KEY2), W(KEYR, KEY1), RC, KEYS(KEYR), RC, { 0 } };
	static const st s3[] = { W(KEYR, KEY1), W(KEYR, KEY1), W(KEYR, KEY2), RC, KEYS(KEYR), RC, { 0 } };
	static const st s4[] = { W(KEYR, KEY1), W(MODEKEYR, KEY1), W(KEYR, KEY2), W(MODEKEYR, KEY2), RC, KEYS(KEYR), KEYS(MODEKEYR), RC, { 0 } };
	static const st s5[] = { W(KEYR, KEY1), AT(1), W(KEYR, KEY2), RC, { 0 } };
	static const st s6[] = { KEYS(KEYR), RC, W(KEYR, NOKEY), RC, KEYS(KEYR), RC, { 0 } };
	static const st s7[] = { KEYS(KEYR), W(MODEKEYR, NOKEY), RC, KEYS(MODEKEYR), RC, { 0 } };
	static const st s8[] = { KEYS(KEYR), W(MODEKEYR, KEY1), W(MODEKEYR, NOKEY), RC, KEYS(MODEKEYR), RC, { 0 } };
	static const st s9[] = { KEYS(KEYR), KEYS(MODEKEYR), RC, W(MODEKEYR, NOKEY), RC, KEYS(MODEKEYR), RC, { 0 } };
	static const st s10[] = { KEYS(KEYR), W(OBKEYR, NOKEY), RC, KEYS(OBKEYR), RC, { 0 } };
	static const st s11[] = { KEYS(KEYR), W(OBKEYR, KEY1), W(OBKEYR, NOKEY), RC, KEYS(OBKEYR), RC, { 0 } };
	static const st s12[] = { KEYS(OBKEYR), RC, KEYS(KEYR), RC, KEYS(OBKEYR), RC, { 0 } };
	static const st s13[] = { KEYS(MODEKEYR), RC, KEYS(KEYR), RC, KEYS(MODEKEYR), RC, { 0 } };
	static const st s14[] = { W(KEYR, NOKEY), W(CTLR, PG), RC, KEYS(MODEKEYR), RC, KEYS(OBKEYR), RC, { 0 } };
	static const st s15[] = { W(BOOTKEYR, NOKEY), RS, KEYS(BOOTKEYR), RS, { 0 } };
	static const st s16[] = { W(BOOTKEYR, KEY1), W(BOOTKEYR, NOKEY), RS, KEYS(BOOTKEYR), RS, KEYS(KEYR), RC, { 0 } };
	static const st s17[] = { KEYS(KEYR), KEYS(KEYR), RC, KEYS(MODEKEYR), KEYS(MODEKEYR), RC, { 0 } };
	static const st s18[] = { W(KEYR, KEY1), W(ACTLR, 1), W(KEYR, KEY2), RC, { 0 } };
	static const st s19[] = { W(KEYR, KEY1), RS, RC, { RW, OPT, 0, 0 }, W(KEYR, KEY2), RC, { 0 } };
	static const st s20[] = { W(KEYR, KEY1), W(MODEKEYR, KEY1), W(KEYR, KEY2), RC, KEYS(KEYR), RC, { 0 } };
	static const st s21[] = { W(KEYR, KEY1), W(CTLR, 0), W(KEYR, KEY2), RC, { 0 } };
	static const st s22[] = { KEYS(KEYR), W(MODEKEYR, KEY1), AT(1), W(MODEKEYR, KEY2), RC, KEYS(MODEKEYR), RC, { 0 } };
	static const struct { const char *n; const st *s; } k[] = {
		{ "key.wrong", s0 }, { "key.second", s1 }, { "key.order", s2 }, { "key.first-twice", s3 }, { "key.mixed", s4 }, { "key.between-addr", s5 }, { "key.open", s6 }, { "mode.wrong", s7 }, { "mode.second", s8 },
		{ "mode.open", s9 }, { "ob.wrong", s10 }, { "ob.second", s11 }, { "ob.locked", s12 }, { "mode.locked", s13 }, { "key.others", s14 }, { "boot.wrong", s15 }, { "boot.second", s16 }, { "key.again", s17 },
		{ "key.between-actlr", s18 }, { "key.between-read", s19 }, { "key.between-mode", s20 }, { "key.between-ctlr", s21 }, { "mode.between", s22 } };
	sc(k[a].n, k[a].s); E();
}
#define NKEY 23
/* A4 */
static void p_lock(int a) {
	(void)a;
	SL("lock.write", RC, W(CTLR, PG), RC, W(CTLR, EOPIE | FTER), RC, W(CTLR, 0), RC);
	SL("lock.addr", AT(1), R(ADDR), W(ADDR, PAGE(2)), R(ADDR));
	SL("lock.again", KEYS(KEYR), KEYS(MODEKEYR), RC, W(CTLR, LOCK), RC, KEYS(KEYR), RC, W(CTLR, FLOCK), RC, KEYS(MODEKEYR), RC);
	SL("lock.with", W(CTLR, PG | LOCK), RC, W(CTLR, PER), RC, KEYS(KEYR), RC, W(CTLR, 0), RC);
	SL("lock.flock-with", W(CTLR, FTER | FLOCK), RC, W(CTLR, FTPG), RC, KEYS(MODEKEYR), RC, W(CTLR, 0), RC);
	SL("lock.obwre", KEYS(OBKEYR), RC, W(CTLR, PG), RC, W(CTLR, OBWRE), RC, KEYS(OBKEYR), RC, W(CTLR, OBWRE | LOCK), RC, KEYS(KEYR), RC, W(CTLR, 0));
	unlock(); full(1); fresh(2); FR(CTLR) = FLOCK;
	SC("flock.erase", AT(1), OP(FTER), RS, RC, BSY, RS, RC, W(CTLR, 0)); map(1, 2); E(); times_();
	SC("flock.prog", W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, DW(128, 0x1234), W(CTLR, FTPG | LOAD), BSY, AT(2), W(CTLR, FTPG | STRT), RS, RC, BSY, RS, W(CTLR, 0)); words(2); E(); times_();
	FR(STATR) = 0x30; unlock(); full(1); FR(CTLR) = LOCK;
	SC("locked.erase", AT(1), OP(FTER), RS, RC, BSY, RS, RC); map(1, 2); E();
}

/* A6: STATR and CTLR in the accesses right behind STRT, then the first value with BSY = 0 and CTLR behind it */
RAMFN static void tight(uint32_t c_, uint32_t *o) {
	register uint32_t b asm("a1") = 0x40022000, v asm("a2") = c_, p asm("a0") = (uint32_t)o;
	asm volatile("sw a2, 0x10(a1)\n lw a3, 0xc(a1)\n lw a4, 0x10(a1)\n lw a5, 0xc(a1)\n lw t0, 0x10(a1)\n sw a3, 0(a0)\n sw a4, 4(a0)\n sw a5, 8(a0)\n sw t0, 12(a0)\n 1: lw a3, 0xc(a1)\n andi a5, a3, 1\n bnez a5, 1b\n lw a4, 0x10(a1)\n sw a3, 16(a0)\n sw a4, 20(a0)" : : "r"(b), "r"(v), "r"(p) : "a3", "a4", "a5", "t0", "memory");
	calm();
}
static void t6(const char *n) { id(n); for (int i = 0; i < 6; i++) HS(lg_[i]); E(); FR(STATR) = 0x30; }
/* how long STRT, BUFRST, BUFLOAD stay 1 */
RAMFN static uint32_t strt(uint32_t c_, uint32_t bit) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; FR(CTLR) = c_; while (FR(CTLR) & bit) {} t = *cnt - t; while (FR(STATR) & 1) {} calm(); return t; }
static void p_eop(int a) {
	unlock(); full(0); full(1);
	if (a == 0) { FR(ADDR) = PAGE(0); FR(CTLR) = FTER; tight(FTER | STRT, lg_); t6("eop.erase"); }
	if (a == 1) { FR(CTLR) = FTPG; tight(FTPG | BRST, lg_); t6("eop.bufrst"); CELL(0, 0) = 1; tight(FTPG | LOAD, lg_); t6("eop.bufload"); FR(ADDR) = PAGE(0); tight(FTPG | STRT, lg_); t6("eop.prog"); FR(CTLR) = 0; }
	if (a == 2) SL("eop.clear", AT(0), OP(FTER), BSY, SPIN, W(STATR, 0), RS, W(CTLR, 0), RS, W(STATR, 0x20), RS, W(CTLR, FTER | STRT), BSY, SPIN, W(STATR, 0x10), RS);
	if (a == 3) SL("eop.stays", AT(0), OP(FTER), BSY, SPIN, RS, AT(1), W(CTLR, FTER | STRT), RS, BSY, SPIN, RS);
	if (a == 4) SL("eop.nothing", W(CTLR, 0), W(CTLR, STRT), RS, RC, BSY, RS, W(CTLR, 0), RC);
	if (a == 5) SL("eop.nothing-pg", W(CTLR, PG), W(CTLR, PG | STRT), RS, RC, BSY, RS, RC, W(CTLR, 0), RC);
	if (a == 6) { uint32_t t = 0, u; FR(ADDR) = PAGE(0); FR(CTLR) = FTER; t = strt(FTER | STRT, STRT); FR(CTLR) = FTPG; u = strt(FTPG | BRST, BRST); uint32_t w_ = strt(FTPG | LOAD, LOAD); FR(ADDR) = PAGE(1); uint32_t q = strt(FTPG | STRT, STRT); FR(CTLR) = 0; id("val.strt"); DS(t); DS(u); DS(w_); DS(q); E(); }
}
#define NEOP 7
/* Code in the SRAM waits for BSY = 0 and touches the flash n nops later. a / 16: 0 read behind a page erase, 1 store of the next word behind BUFRST, 2 read behind BUFRST */
RAMFN static void gap_(uint32_t c_, uint32_t n, uint32_t st_) {
	register uint32_t b asm("a1") = 0x40022000, v asm("a2") = c_, p asm("a0") = AREA + 64, k asm("a3") = 2 * n, w_ asm("a4") = st_;
	asm volatile(".option push\n .option norelax\n lla t0, 2f\n sub t0, t0, a3\n sw a2, 0x10(a1)\n 1: lw a3, 0xc(a1)\n andi a3, a3, 1\n bnez a3, 1b\n jr t0\n .rept 64\n c.nop\n .endr\n 2: bnez a4, 3f\n lw a3, 0(a0)\n j 4f\n 3: sw a0, 0(a0)\n 4: .option pop" : : "r"(b), "r"(v), "r"(p), "r"(k), "r"(w_) : "t0", "memory");
	K->n = 2; K->done = CUT; NVIC->CFGR = 0xbeef0080; while (1) {}
}
static const uint8_t gaps[] = { 0, 8, 24, 32, 40, 44, 48, 52, 56, 60, 64 };
static void p_gap(int a) {
	int n = a % 11; a /= 11; unlock(); full(0); full(1); soft_reset_ok();
	FR(ADDR) = PAGE(0); FR(CTLR) = a ? FTPG : FTER; K->out[0] = gaps[n]; K->out[1] = 1; K->n = 1; K->name = a == 0 ? "gap.erase-read" : a == 1 ? "gap.bufrst-store" : "gap.bufrst-read";
	gap_(a ? FTPG | BRST : FTER | STRT, gaps[n], a == 1);
}
#define NGAP 33

#elif PART == 2
/* each behind its own reset: a write to CTLR while an operation runs can stop the chip for good */
static void p_busy(int a) {
	if (a == 0) CASE("busy.none", START, RS, RC, T_(48000), RS, RC, BSY, RS, RC);
	if (a == 1) CASE("busy.ctlr0", START, T_(48000), W(CTLR, 0), RC, RS, T_(96000), RS, T_(480000), RS, RC, SPIN, DR(0), DR(64));
	if (a == 2) CASE("busy.ctlr0-now", START, W(CTLR, 0), RC, RS, T_(480000), RS, W(CTLR, FTER), T_(480000), RS, RC, { RW, OPT, 0, 0 });
	if (a == 3) CASE("busy.ctlr", START, T_(48000), W(CTLR, ERRIE | PER), RC, RS, T_(480000), RS, RC, W(CTLR, FTER | STRT), T_(480000), RS, DR(64));
	if (a == 4) CASE("busy.addr", START, T_(48000), AT(1), R(ADDR), RS, BSY, R(ADDR));
	if (a == 5) CASE("busy.addr-now", START, AT(1), R(ADDR), RS, BSY, R(ADDR));
	if (a == 6) CASE("busy.strt", START, T_(48000), W(CTLR, FTER | STRT), RC, BSY, RS, RC);
	if (a == 7) CASE("busy.strt-other", START, T_(48000), AT(1), W(CTLR, FTER | STRT), RC, BSY, RS, R(ADDR));
	if (a == 8) CASE("busy.statr", START, BSY, RS, W(CTLR, FTER | STRT), T_(48000), RS, W(STATR, 0x20), RS, BSY, RS);
	if (a == 9) CASE("busy.lock", START, T_(48000), W(CTLR, FTER | LOCK | EOPIE), RC, RS, BSY, RC, RS, KEYS(KEYR), RC);
	if (a == 10) CASE("busy.keys", W(CTLR, LOCK | FLOCK), KEYS(KEYR), KEYS(MODEKEYR), START, W(CTLR, FTER | LOCK), KEYS(KEYR), RC, BSY, RC);
	if (a == 11) CASE("busy.actlr", START, W(ACTLR, 1), R(ACTLR), RS, BSY, RS);
	if (a == 12) CASE("busy.store", START, T_(48000), DH(128, 0x1234), RS, BSY, RS);
	if (a == 13) CASE("busy.storew", START, T_(48000), DW(128, 0x1234), RS, BSY, RS);
	if (a == 14) CASE("busy.pg-store", START, T_(48000), W(CTLR, PG), RC, DH(128, 0x1234), RS, BSY, RS);
	if (a == 15) CASE("busy.pg-three", W(CTLR, PG), DH(128, 0x1111), DH(130, 0x2222), RS, DH(132, 0x3333), BSY, RS);
	if (a == 16) CASE("busy.pg-ctlr0", W(CTLR, PG), DH(128, 0x1111), W(CTLR, 0), RC, RS, BSY, RS);
	if (a == 17) CASE("busy.prog-read", W(CTLR, PG), DH(128, 0x1111), DRH(128), DRH(130), RS, BSY, DRH(128));
	if (a == 18) CASE("busy.badkey", START, T_(48000), W(KEYR, NOKEY), RC, BSY, RC, KEYS(KEYR), RC);
	if (a == 19) CASE("busy.per-ctlr0", AT(0), OP(PER), T_(48000), W(CTLR, 0), RC, RS, BSY, RS, RC);
	if (a == 20) CASE("busy.per-mode", AT(0), OP(PER), T_(48000), W(CTLR, FTPG), RC, RS, BSY, RS, RC);
	if (a == 21) CASE("busy.ftpg-ctlr0", W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, DW(128, 0x1234), W(CTLR, FTPG | LOAD), BSY, AT(2), W(CTLR, FTPG | STRT), T_(48000), W(CTLR, 0), RC, RS, T_(480000), RS, DR(64));
	if (a == 22) CASE("busy.fter-ftpg", START, T_(48000), W(CTLR, FTER | FTPG | EOPIE), RC, RS, BSY, RS, RC);
	if (a == 23) CASE("busy.late0", START, T_(144000), W(CTLR, 0), RC, RS, T_(480000), RS, DR(64));
	if (a == 24) CASE("busy.flock", START, T_(48000), W(CTLR, FTER | FLOCK), RC, RS, BSY, RS, RC);
	if (a == 25) CASE("busy.per", AT(0), OP(PER), RS, RC, T_(160000), RS, RC, DR(64), RS, RC);
	if (a == 26) CASE("busy.per-clear", AT(0), OP(PER), T_(200000), W(CTLR, 0), RC, T_(2400000), RS, DR(64), RS);
	if (a == 27) CASE("busy.per-late", AT(0), OP(PER), T_(2000000), W(CTLR, 0), RC, DR(64), RS);
}
#define NBUSY 28

// ------------------------------------------------------------------------------------------------ B: programming and erasing
#define HERE(p) do { words(p); E(); times_(); FR(CTLR) = 0; FR(STATR) = 0x30; } while (0)
static void p_prog(int a) {
	(void)a;
	unlock(); fresh(0); fresh(1); fresh(2); fresh(3); fresh(4);
	SC("pg.and", W(CTLR, PG), DH(0, 0xff00), BSY, SPIN, RS, DRH(0), DH(0, 0x5aa5), BSY, SPIN, RS, DRH(0), DH(0, 0), BSY, SPIN, RS, DRH(0)); HERE(0);
	SC("pg.same", W(CTLR, PG), DH(8, 0x1234), BSY, SPIN, DH(8, 0x1234), BSY, SPIN, RS, DRH(8), DH(8, 0xffff), BSY, SPIN, RS, DRH(8), DH(8, 0xffff), RS); HERE(0);
	SC("pg.byte", W(CTLR, PG), DB(0, 0x11), BSY, SPIN, RS, DB(5, 0x22), BSY, SPIN, RS, RC); HERE(1);
	SC("pg.word", W(CTLR, PG), DW(64 + 32, 0x12345678), BSY, SPIN, RS, RC, DH(64 + 40, 0x4321), BSY, SPIN, RS); HERE(1);
	FR(CTLR) = LOCK;
	SC("store.locked", DH(128, 0x1111), RS, DW(132, 0x2222), RS, DB(136, 0x33), RS); HERE(2); unlock();
	SC("store.nomode", DH(128, 0x1111), RS, DW(132, 0x2222), RS, DB(136, 0x33), RS); HERE(2);
	SC("store.per", W(CTLR, PER), DH(128, 0x1111), RS, DW(132, 0x2222), RS, W(CTLR, FTER), DH(136, 0x4444), RS, DW(140, 0x5555), RS); HERE(2);
	SC("pg.mirror", W(CTLR, PG), { WH, MIRROR, 192, 0x1234 }, BSY, SPIN, RS, R(ADDR), DH(196, 0x5678), BSY, SPIN, RS, R(ADDR)); HERE(3);
	SC("pg.strt", W(CTLR, PG), W(CTLR, PG | STRT), RS, DH(200, 0x1234), BSY, SPIN, RS, W(CTLR, PG | STRT), DH(204, 0x5678), BSY, SPIN, RS, RC); HERE(3);
	SC("pg.eopie", W(CTLR, PG | ERRIE), DH(208, 0x1234), BSY, SPIN, RS, RC); HERE(3);
}

/* modes that do not belong together, each behind its own reset */
static void p_mixed(int a) {
	unlock(); for (int p = 0; p < 6; p++) fresh(p);
	if (a == 0) CUTS("pg.fast-half", 1, W(CTLR, PG | FTPG), DH(128, 0x1234), BSY, SPIN, RS, RC);
	if (a == 1) CUTS("pg.fast-word", 1, W(CTLR, PG | FTPG), DW(128, 0x1234), BSY, SPIN, RS, RC, DR(128));
	if (a == 2) CUTS("ftpg.half", 4, W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, SPIN, DH(256, 0x1234), W(CTLR, FTPG | LOAD), BSY, SPIN, AT(4), W(CTLR, FTPG | STRT), BSY, RS);
	if (a == 3) CUTS("ftpg.byte", 4, W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, SPIN, DB(260, 0x56), W(CTLR, FTPG | LOAD), BSY, SPIN, AT(4), W(CTLR, FTPG | STRT), BSY, RS);
	if (a == 4) CUTS("pg.eopie-two", 1, W(CTLR, PG | EOPIE), DH(128, 0x1234), DH(130, 0x5678), RS, RC);
	if (a == 5) CUTS("ftpg.read", 4, W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, SPIN, DW(256, 0x77), DR(256), W(CTLR, FTPG | LOAD), BSY, SPIN, DR(256), AT(4), W(CTLR, FTPG | STRT), BSY, RS);
}
#define NMIXED 6

/* B5: the page buffer. Word number od_[i] from page 4 on is stored, behind it BUFLOAD when bit i of lm is set. fl: 1 BUFRST first, 2 wait for BSY behind BUFLOAD, 4 the value tells the order, 8 ADDR stays */
static uint8_t od_[16];
RAMFN static void wt(void) { while (FR(STATR) & 1) {} calm(); }
RAMFN static void fp_(int n, uint32_t lm, int fl, uint32_t to) {
	FR(CTLR) = FTPG;
	if (fl & 1) { FR(CTLR) = FTPG | BRST; wt(); }
	for (int i = 0; i < n; i++) {
		uint32_t k = od_[i];
		((volatile uint32_t *)PAGE(4))[k] = (((k >> 4) + 5) << 8 | ((k & 15) + 1)) | (fl & 4 ? (uint32_t)(i + 1) << 16 : 0);
		if (lm >> i & 1) { FR(CTLR) = FTPG | LOAD; if (fl & 2) wt(); }
	}
	wt();
	K->out[0] = FR(ADDR); K->out[1] = FR(STATR);
	if (!(fl & 8)) FR(ADDR) = to;
	uint32_t t = SysTick->CNT; FR(CTLR) = FTPG | STRT; while (FR(STATR) & 1) {} t = SysTick->CNT - t; calm();
	K->out[2] = FR(STATR); K->out[3] = FR(ADDR); K->out[4] = t > 100000; K->out[5] = flt_.n; K->n = 6; K->done = CUT; NVIC->CFGR = 0xbeef0080; while (1) {}
}
static const uint8_t up[] = { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 }, dn[] = { 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0 }, mx[] = { 5, 0, 9, 3, 14, 1, 7, 12, 2, 15, 4, 10, 6, 13, 8, 11 }, tw[] = { 0, 0, 1, 1, 2, 0 }, cr[] = { 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23 };
#define ALL 0xffffu
/* fl 16: the pages are not erased before, 32: the buffer is filled with 0x55 first and BUFRST left out, 64: ADDR points to page 6 before */
static const struct { const char *n; const uint8_t *o; uint8_t cnt, fl; uint16_t lm, to; } fps[] = {
	{ "fp.full", up, 16, 3, ALL, 0x900 }, { "fp.noload", up, 16, 3, 0, 0x900 }, { "fp.loadlast", up, 16, 3, 0x8000, 0x900 }, { "fp.load4", up, 16, 3, 0x8888, 0x900 }, { "fp.noload3", up, 4, 3, 7, 0x900 }, { "fp.first4", up, 4, 3, ALL, 0x900 },
	{ "fp.mid4", up + 4, 4, 3, ALL, 0x900 }, { "fp.twice", tw, 6, 7, ALL, 0x900 }, { "fp.twice-load", tw, 6, 7, 0x2a, 0x900 }, { "fp.down", dn, 16, 7, ALL, 0x900 }, { "fp.mixed", mx, 16, 7, ALL, 0x900 }, { "fp.norst", up + 2, 2, 38, ALL, 0x900 },
	{ "fp.nowait", up, 16, 1, ALL, 0x900 }, { "fp.empty", up, 0, 3, 0, 0x900 }, { "fp.other", up, 16, 3, ALL, 0x940 }, { "fp.cross", cr, 16, 7, ALL, 0x900 }, { "fp.cross5", cr, 16, 7, ALL, 0x940 }, { "fp.mid", up, 16, 3, ALL, 0x914 },
	{ "fp.end", up, 16, 3, ALL, 0x93f }, { "fp.noaddr", up, 16, 75, ALL, 0x900 }, { "fp.over", up, 16, 19, ALL, 0x900 }, { "fp.over-order", up, 16, 23, ALL, 0x900 }, { "fp.norst-fresh", up, 2, 6, ALL, 0x900 } };
#define NFAST 23
static void p_fast(int a) {
	unlock(); if (!(fps[a].fl & 16)) for (int p = 3; p < 7; p++) fresh(p);
	if (fps[a].fl & 16) full(4);
	for (int i = 0; i < fps[a].cnt; i++) od_[i] = fps[a].o[i];
	soft_reset_ok(); flt_.n = 0; K->name = fps[a].n; K->after = 4;
	if (fps[a].fl & 64) FR(ADDR) = PAGE(6);
	if (fps[a].fl & 32) { FR(CTLR) = FTPG; FR(CTLR) = FTPG | BRST; busy(); for (int i = 0; i < 16; i++) { CELL(4, i) = 0x55; FR(CTLR) = FTPG | LOAD; busy(); } }
	fp_(fps[a].cnt, fps[a].lm, fps[a].fl, 0x08003000u + fps[a].to);
}
/* B7, B8: all 32 pages hold the pattern, then the script; the pages that remain. Code in the SRAM waits forever for the end of PER (busy.per): it reads the flash instead. */
static void all(void) { unlock(); for (int p = 0; p < 32; p++) full(p); }
static void p_map(int a) {
	all();
	if (a == 0) CUTS("fter.start", 2, AT(9), OP(FTER), BSY, RS);
	if (a == 1) CUTS("fter.mid", 2, W(ADDR, PAGE(9) + 0x16), OP(FTER), BSY, RS);
	if (a == 2) CUTS("fter.end", 2, W(ADDR, PAGE(9) + 0x3f), OP(FTER), BSY, RS);
	if (a == 3) CUTS("fter.mirror", 2, W(ADDR, PAGE(9) & 0x3fff), OP(FTER), BSY, RS);
	if (a == 4) CUTS("per.start", 2, AT(0), OP(PER), T_(160000), RS, DR(64 * 31), RS, RC);
	if (a == 5) CUTS("per.mid", 2, W(ADDR, PAGE(7) + 0x10), OP(PER), T_(160000), RS, DR(64 * 31), RS, RC);
	if (a == 6) CUTS("per.end", 2, W(ADDR, PAGE(15) + 0x3f), OP(PER), T_(160000), RS, DR(64 * 31), RS, RC);
	if (a == 7) CUTS("per.second", 2, AT(16), OP(PER), T_(160000), RS, DR(64 * 31), RS, RC);
	if (a == 8) CUTS("both.fter-ftpg", 10, AT(3), OP(FTER | FTPG), BSY, RS);
	if (a == 9) CUTS("both.fter-per", 10, AT(3), OP(FTER | PER), BSY, RS);
	if (a == 10) CUTS("both.per-pg", 2, AT(3), OP(PER | PG), T_(160000), RS, DR(64 * 31), RS, RC);
	if (a == 11) CUTS("both.per-ftpg", 10, AT(3), OP(PER | FTPG), T_(160000), RS, DR(64 * 31), RS, RC);
	if (a == 12) CUTS("strt.none", 2, AT(3), OP(0), RC, BSY, RS);
	if (a == 13) CUTS("strt.pg", 2, AT(3), OP(PG), RC, BSY, RS);
	if (a == 14) CUTS("strt.first", 2, AT(3), W(CTLR, FTER | STRT), BSY, RS);
	if (a == 15) CUTS("addr.beyond", 2, W(ADDR, 0x08007840), OP(FTER), BSY, RS);
	if (a == 16) CUTS("strt.kept", 2, AT(3), OP(FTER), BSY, SPIN, RC, AT(5), W(CTLR, FTER), RC, BSY, RS);
}
#define NMAP 17

#elif PART == 3
// ------------------------------------------------------------------------------------------------ C: times, the core
static void dline(const char *clk, const char *op, int n, int hsi, int div, uint32_t ctlr) { clocks(0, 1); S(PROBE_NAME " val.time."); S(clk); C('.'); S(op); SP(); stat(n); E(); flush(); if (hsi) { clocks(1, div); RCC->CTLR = ctlr; } }
static void p_time(int c_) {
	static const struct { const char *n; uint8_t hsi, div, trim; } ck[] = { { "48", 0, 1, 16 }, { "24", 1, 1, 16 }, { "8", 1, 3, 16 }, { "trim0", 1, 1, 0 }, { "trim31", 1, 1, 31 } };
	const char *n = ck[c_].n; int h = ck[c_].hsi, d = ck[c_].div; uint32_t t = 1 | (uint32_t)ck[c_].trim << 3;
	unlock(); for (int p = 0; p < 19; p++) full(p); for (int p = 19; p < 24; p++) fresh(p);
	if (h) { flush(); clocks(1, d); RCC->CTLR = t; }
	FR(CTLR) = FTER; for (int i = 0; i < NTS; i++) { FR(ADDR) = PAGE(i); ts_[i] = dur(FTER | STRT); } dline(n, "fter", NTS, h, d, t);
	for (int i = 0; i < 8; i++) { FR(ADDR) = PAGE(i); ts_[i] = dur(FTER | STRT); } dline(n, "fter-blank", 8, h, d, t);
	FR(CTLR) = FTPG; for (int i = 0; i < NTS; i++) ts_[i] = dur(FTPG | BRST); dline(n, "bufrst", NTS, h, d, t);
	for (int i = 0; i < NTS; i++) { CELL(0, i & 15) = patt(0, i); ts_[i] = dur(FTPG | LOAD); } dline(n, "bufload", NTS, h, d, t);
	for (int i = 0; i < NTS; i++) { FR(CTLR) = FTPG | BRST; busy(); for (int k = 0; k < 16; k++) { CELL(i, k) = patt(i, k); FR(CTLR) = FTPG | LOAD; busy(); } FR(ADDR) = PAGE(i); ts_[i] = dur(FTPG | STRT); } dline(n, "ftpg", NTS, h, d, t);
	FR(CTLR) = PG; for (int i = 0; i < NTS; i++) ts_[i] = durh(PAGE(19) + 2 * (uint32_t)i, 0x5555); dline(n, "pg", NTS, h, d, t);
	for (int i = 0; i < NTS; i++) ts_[i] = durh(PAGE(21) + 2 * (uint32_t)i, 0);
	dline(n, "pg-zero", NTS, h, d, t);
	FR(CTLR) = PER; for (int i = 0; i < 4; i++) { FR(ADDR) = PAGE(16 * (i & 1)); ts_[i] = durr(PER | STRT); } dline(n, "per", 4, h, d, t);
	clocks(0, 1); FR(CTLR) = 0; FR(STATR) = 0x30;
	id2("time.check ", n); map(0, 31); E();
}

/* C2: the store that starts an operation, then SysTick read again and again: the cycles between two reads. The same code in the SRAM and three times in the flash, 0 to 2 instructions into a block of 16 bytes. */
#define TWIN_BODY(store, nops) asm volatile( \
	".option push\n .option norvc\n .option norelax\n addi sp, sp, -8\n sw s0, 0(sp)\n sw s1, 4(sp)\n nop\n .rept " #nops "\n nop\n .endr\n" \
	"lw t0, 0(a3)\n " store " a2, 0(a1)\n lw t1, 0(a3)\n lw t2, 0(a3)\n lw a4, 0(a3)\n lw a5, 0(a3)\n lw s0, 0(a3)\n lw s1, 0(a3)\n lw a2, 0(a3)\n lw a1, 0(a3)\n" \
	"sw t0, 0(a0)\n sw t1, 4(a0)\n sw t2, 8(a0)\n sw a4, 12(a0)\n sw a5, 16(a0)\n sw s0, 20(a0)\n sw s1, 24(a0)\n sw a2, 28(a0)\n sw a1, 32(a0)\n lw s0, 0(sp)\n lw s1, 4(sp)\n addi sp, sp, 8\n ret\n .option pop")
#define TWIN(name, sect, store, nops) __attribute__((naked, noinline, used, aligned(16) sect)) static void name(uint32_t *o, uint32_t a, uint32_t v, volatile uint32_t *cnt) { TWIN_BODY(store, nops); }
#define INRAM , section(".srodata")
TWIN(tw_ram, INRAM, "sw", 0) TWIN(tw_f0, , "sw", 0) TWIN(tw_f1, , "sw", 1) TWIN(tw_f2, , "sw", 2) TWIN(th_f0, , "sh", 0) TWIN(th_f1, , "sh", 1) TWIN(th_f2, , "sh", 2)
typedef void (*tw_t)(uint32_t *, uint32_t, uint32_t, volatile uint32_t *);
static void twin(const char *n, const char *m, tw_t f, uint32_t a, uint32_t v) {
	uint32_t *o = ts_, gap = 0, at = 0;
	f(o, a, v, &SysTick->CNT); uint32_t bsy = FR(STATR); busy();
	id2(n, m); for (int i = 1; i < 9; i++) { uint32_t g = o[i] - o[i - 1]; if (g > 400) { C('~'); at = (uint32_t)i; gap += g; } else D((int)g); SP(); }
	HS(bsy); E(); FR(STATR) = 0x30;
	if (at) { S(PROBE_NAME " val."); S(n); S(m); SP(); DS(gap); E(); }
}
static void p_core(int a) { /* a: place * 6 + operation, each behind its own reset */
	static const tw_t w[] = { tw_ram, tw_f0, tw_f1, tw_f2 }, h[] = { th_f0, th_f0, th_f1, th_f2 };
	static const char *const at_[] = { ".ram", ".flash0", ".flash1", ".flash2" }, *const op_n[] = { "core.none", "core.fter", "core.bufrst", "core.bufload", "core.ftpg", "core.per", "core.pg" };
	static const uint32_t md[] = { 0, FTER, FTPG, FTPG, FTPG, PER, PG }, go[] = { 0, FTER | STRT, FTPG | BRST, FTPG | LOAD, FTPG | STRT, PER | STRT, 0 };
	int op = a % 7, i = a / 7; if (op == 6 && i == 0) return; /* a half word from the SRAM: the script busy.pg-three */
	unlock(); full(0); fresh(2);
	FR(CTLR) = md[op]; FR(ADDR) = PAGE(op == 4 ? 2 : 0);
	if (op == 3 || op == 4) { FR(CTLR) = FTPG | BRST; busy(); CELL(2, 0) = 0x101; if (op == 4) { FR(CTLR) = FTPG | LOAD; busy(); } FR(ADDR) = PAGE(2); }
	K->name = op_n[op];
	if (op == 6) twin(op_n[op], at_[i], h[i], PAGE(2), 0x1234); else twin(op_n[op], at_[i], w[i], (uint32_t)&FR(CTLR), go[op]);
	FR(CTLR) = 0;
}
#define NCORE 28
/* The program in the flash starts the erase and clears CTLR n instructions of 32 bits later: the prefetcher may have that store already (what FTER = 0 does then: busy.ctlr0) */
#define CLR(name, nops) __attribute__((naked, noinline, used, aligned(16))) static void name(uint32_t a, uint32_t v) { \
	asm volatile(".option push\n .option norvc\n .option norelax\n sw a1, 0(a0)\n .rept " #nops "\n nop\n .endr\n sw zero, 0(a0)\n .rept 8\n nop\n .endr\n ret\n .option pop"); }
CLR(clr0, 0) CLR(clr1, 1) CLR(clr2, 2) CLR(clr3, 3)
static void p_clear(int a) {
	static void (*const f[])(uint32_t, uint32_t) = { clr0, clr1, clr2, clr3 }; static const char *const n[] = { "clear.0", "clear.1", "clear.2", "clear.3" };
	unlock(); full(0); fresh(1); fresh(2); fresh(3); FR(ADDR) = PAGE(0); FR(CTLR) = FTER; K->name = n[a]; K->after = 1; flush();
	f[a]((uint32_t)&FR(CTLR), FTER | STRT);
	uint32_t s = FR(STATR); id(n[a]); HS(s); HS(FR(CTLR)); map(0, 0); E();
}

/* C3: code in the SRAM reads the flash, the option bytes while an erase runs */
static void p_read(int a) {
	if (a == 0) CASE("read.other", START, DR(64), RS, DR(68), RS);
	if (a == 1) CASE("read.same", START, DR(0), RS, DR(4), RS);
	if (a == 2) CASE("read.late", START, T_(96000), DR(4), RS);
	if (a == 3) CASE("read.mirror", START, { RW, MIRROR, 64, 0 }, RS);
	if (a == 4) CASE("read.option", START, { RW, OPT, 0, 0 }, RS);
	if (a == 5) CASE("read.byte", START, { RB, MAIN, 65, 0 }, RS);
	if (a == 6) CASE("read.pg", W(CTLR, PG), DH(192, 0x1234), DRH(192), RS, DH(194, 0x1234), DR(64), RS);
}
#define NREAD 7

/* C4: the update of TIM2 falls into an erase of 3 ms after 1 ms. v: 1 the table of the vectors in the flash, 2 the handler in the flash, 4 the program that waits in the flash, 8 no erase */
RAMFN static uint32_t hang(uint32_t c_) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; TIM2->CTLR1 = 1; FR(CTLR) = c_; while (*cnt - t < 480000) {} return 0; }
__attribute__((noinline)) static void hang_flash(uint32_t c_) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; TIM2->CTLR1 = 1; FR(CTLR) = c_; while (*cnt - t < 480000) {} }
static void p_irq(int a) {
	static const char *const n[] = { "irq.ram", "irq.table", "irq.handler", "", "irq.main" }; K->name = "irq";
	{	static const uint8_t vs[] = { 0, 1, 2, 4, 8, 9, 10, 12 }; int v = vs[a];
		unlock(); full(v & 7); FR(ADDR) = PAGE(v & 7); FR(CTLR) = FTER;
		vec_[38] = (uint32_t)(v & 2 ? tim2_flash : TIM2_IRQHandler);
		if (v & 1) vectors_flash(); /* the table in the flash names the handler in the SRAM */
		tim2_1ms(48000);
		uint32_t c_ = v & 8 ? FTER : FTER | STRT;
		if (v & 4) hang_flash(c_); else hang(c_);
		vectors_sram(); NVIC_DisableIRQ(TIM2_IRQn); FR(CTLR) = 0;
		S(PROBE_NAME " "); S(n[v & 7]); if (v & 8) S(".idle"); SP(); DS(irq_n); HS(irq_statr); C(irq_lat < 400 ? 'n' : 'l'); E(); /* now or late */
		S(PROBE_NAME " val."); S(n[v & 7]); if (v & 8) S(".idle"); SP(); DS(irq_lat); E();
		FR(STATR) = 0x30;
	}
	TIM2->DMAINTENR = 0;
}

/* C5: the core sleeps while the operation runs; the DMA reads the flash */
RAMFN static void dma_(uint32_t c_, uint32_t *o) {
	volatile uint32_t *cnt = &SysTick->CNT; FR(CTLR) = c_; uint32_t t = *cnt; DMA1_Channel1->CFGR |= 1; while (!(DMA1->INTFR & 2) && *cnt - t < 480000) {} o[0] = *cnt - t; o[1] = FR(STATR); while (FR(STATR) & 1) {} o[2] = *cnt - t; calm();
}
static uint32_t to_[4];
static void p_sleep(int a) {
	uint32_t o[4];
	if (a < 4) { int v = a; K->name = "wfi"; /* 1 ms; 1.25 ms (48 MHz): the timer wakes the core within the erase; TIM2 / 8: behind it; PG */
		unlock(); full(v); FR(ADDR) = PAGE(v); FR(CTLR) = FTER; TIM2->PSC = v == 2 ? 7 : 0; tim2_1ms(v == 1 ? 60000 : 48000);
		sleep_(v == 3 ? FTER : FTER | STRT, o); NVIC_DisableIRQ(TIM2_IRQn); FR(CTLR) = 0; FR(STATR) = 0x30;
		S(PROBE_NAME " wfi."); DS((uint32_t)v); DS(irq_n); HS(o[1]); HS(o[3]); map(v, v); E(); S(PROBE_NAME " val.wfi."); DS((uint32_t)v); DS(o[0]); DS(o[2]); E();
	}
	TIM2->DMAINTENR = 0; TIM2->PSC = 0;
	if (a >= 4 && a < 7) { int v = a - 4; K->name = "dma"; /* memory to memory: from another page while a page is erased, the same without the erase, from the SRAM during an erase */
		unlock(); full(0); full(1); FR(ADDR) = PAGE(0); FR(CTLR) = FTER; for (int i = 0; i < 4; i++) to_[i] = 0;
		DMA1->INTFCR = 0xf; DMA1_Channel1->CFGR = 0; DMA1_Channel1->PADDR = v == 2 ? (uint32_t)ts_ : PAGE(1); DMA1_Channel1->MADDR = (uint32_t)to_; DMA1_Channel1->CNTR = 4; DMA1_Channel1->CFGR = 1 << 14 | 2 << 10 | 2 << 8 | 1 << 7 | 1 << 6; ts_[0] = 0x201;
		dma_(v == 1 ? FTER : FTER | STRT, o); DMA1_Channel1->CFGR = 0; FR(CTLR) = 0; FR(STATR) = 0x30;
		S(PROBE_NAME " dma."); DS((uint32_t)v); HS(to_[0]); HS(o[1]); C(o[0] < 1000 ? 'n' : 'l'); SP(); map(0, 1); E(); S(PROBE_NAME " val.dma."); DS((uint32_t)v); DS(o[0]); DS(o[2]); E();
	}
	if (a != 7) return;
	/* the program in the flash erases a page, TIM2 asks the DMA for a transfer from the SRAM each 100 us: the transfers and the updates during the erase */
	unlock(); full(0); timers_reset(); ts_[0] = 0xffff; DMA1_Channel2->CFGR = 0; DMA1_Channel2->PADDR = (uint32_t)&TIM2->CH4CVR; DMA1_Channel2->MADDR = (uint32_t)ts_; DMA1_Channel2->CNTR = 1000; DMA1_Channel2->CFGR = 0x511;
	TIM1->SMCFGR = 1 << 4 | 7; TIM1->CTLR1 = 1; TIM2->PSC = 47; TIM2->ATRLR = 99; TIM2->CTLR2 = 2 << 4; TIM2->SWEVGR = 1; TIM2->DMAINTENR = TIM_UDE; TIM1->CNT = 0; DMA1_Channel2->CNTR = 1000; TIM2->CTLR1 = 1;
	er(0); uint32_t n2 = 1000 - DMA1_Channel2->CNTR, n1 = TIM1->CNT; DMA1_Channel2->CFGR = 0; timers_reset();
	id("dma.stalled"); C(n2 + 1 >= n1 && n1 > 15 ? 'y' : 'n'); E(); id("val.dma.stalled"); DS(n2); DS(n1); E();
}

/* C6: code in a page programs an instruction n instructions further: c.addi a0, 1 becomes c.nop. 1: the old instruction was executed. Then once more. */
static void p_fetch(int a) {
	(void)a;
	unlock(); fresh(0); fresh(1); fresh(2); fresh(3);
	id("fetch");
	for (int n = 0; n < 8; n++) {
		uint32_t at = PAGE(0) + 32 * (uint32_t)n; int k = 0; uint16_t c_[16];
		c_[k++] = 0x1023; c_[k++] = 0x00b6; /* sh a1, 0(a2) */
		for (int i = 0; i < n; i++) c_[k++] = 1;
		uint32_t t = at + 2 * (uint32_t)k; c_[k++] = 0x0505; c_[k++] = 0x8082;
		FR(CTLR) = PG; for (int i = 0; i < k; i++) { ((volatile uint16_t *)at)[i] = c_[i]; busy(); }
		for (int i = 0; i < 2; i++) { register uint32_t r0 asm("a0") = 0, r1 asm("a1") = 1, r2 asm("a2") = t, r3 asm("a3") = at; asm volatile("jalr a3" : "+r"(r0) : "r"(r1), "r"(r2), "r"(r3) : "ra", "memory"); busy(); D((int)r0); }
		SP(); HS(*(volatile uint16_t *)t);
	}
	FR(CTLR) = 0; FR(STATR) = 0x30; E();
}

/* C7: a software reset `us` behind the start of the erase of page 0 */
RAMFN static void chop(uint32_t c_, uint32_t cyc) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; FR(CTLR) = c_; while (*cnt - t < cyc) {} NVIC->CFGR = 0xbeef0080; while (1) {} }
RAMFN static void choph(uint32_t a, uint32_t v, uint32_t cyc) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; *(volatile uint16_t *)a = (uint16_t)v; while (*cnt - t < cyc) {} NVIC->CFGR = 0xbeef0080; while (1) {} }
static const uint16_t cuts[] = { 1, 5, 10, 20, 50, 100, 150, 200, 300, 500, 1000, 2000, 3000 };
#define NCUT 13 /* erases; behind them the first four again with a half word */
static void p_cut(int a) { /* the next phase prints */
	if (a) {
		int b = a - 1; unlock();
		S(PROBE_NAME " val.cut."); S(b < NCUT ? "erase." : "pg."); DS(b < NCUT ? cuts[b] : cuts[b - NCUT]); HS(CAP->f[STATR / 4]); HS(CAP->f[CTLR / 4]); HS(CAP->f[ADDR / 4]); DS(CAP->cnt - K->out[0]); if (b < NCUT) words(0); else HS(CELL(1, b - NCUT)); E();
	}
	if (a == NCUT + 4) { fresh(0); fresh(1); return; }
	unlock(); full(0); if (a == NCUT) fresh(1);
	if (!ob_ok() || (FR(STATR) & 0x4000)) die("cut");
	FR(ADDR) = PAGE(0); FR(CTLR) = a < NCUT ? FTER : PG; flush(); Delay_Ms(3); K->done = RETURNED;
	K->out[0] = SysTick->CNT;
	if (a < NCUT) chop(FTER | STRT, 48u * cuts[a]); else choph(PAGE(1) + 4 * (uint32_t)(a - NCUT), 0x1234, 48u * cuts[a - NCUT]);
}

#else
// ------------------------------------------------------------------------------------------------ D1: the interrupt of the controller
static void arm_(int max, int clear, int on) { FR(CTLR) = 0; FR(STATR) = 0x30; irq_n = 0; irq_statr = 0; irq_max = (uint32_t)max; irq_clear = (uint32_t)clear; NVIC->IPRR[0] = 1u << FLASH_IRQn; if (on) NVIC->IENR[0] = 1u << FLASH_IRQn; }
#define IRQ(name, max, clear, ...) do { unlock(); full(0); arm_(max, clear, 1); SC(name, __VA_ARGS__, T_(100)); S("/ "); DS(irq_n); HS(irq_statr); HS(NVIC->IPR[0] >> FLASH_IRQn & 1); NVIC->IRER[0] = 1u << FLASH_IRQn; E(); } while (0)
RAMFN static void hang_int(uint32_t c_) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; FR(CTLR) = c_; while (*cnt - t < 480000) {} }
/* the same handler in the flash: it begins right behind the end of the operation */
__attribute__((interrupt, used, noinline)) static void flash_isr(void) { irq_n++; irq_statr = FLASH->STATR; FLASH->STATR = 0x30; }
static void p_int(int a) {
	if (a == 0) IRQ("int.erase", 9, 1, AT(0), OP(FTER | EOPIE), RS, BSY, SPIN, RS);
	if (a == 1) IRQ("int.level", 9, 0, AT(0), OP(FTER | EOPIE), BSY, SPIN, RS);
	if (a == 2) IRQ("int.off", 9, 1, AT(0), OP(FTER), BSY, SPIN, RS);
	if (a == 3) IRQ("int.later", 9, 1, AT(0), OP(FTER), BSY, SPIN, RS, W(CTLR, EOPIE), SPIN, RS);
	if (a == 4) IRQ("int.errie", 9, 1, AT(0), OP(FTER | ERRIE), BSY, SPIN, RS);
	if (a == 5) IRQ("int.pg", 9, 1, W(CTLR, PG | EOPIE), DH(64, 0xffff), BSY, SPIN, RS);
	if (a == 6) IRQ("int.bufrst", 9, 1, W(CTLR, FTPG | EOPIE), W(CTLR, FTPG | BRST | EOPIE), BSY, SPIN, RS);
	if (a == 7) IRQ("int.bufload", 9, 1, W(CTLR, FTPG), W(CTLR, FTPG | BRST), BSY, RS, W(CTLR, FTPG | EOPIE), DW(64, ~0u), W(CTLR, FTPG | LOAD | EOPIE), BSY, SPIN, RS);
	/* EOP is cleared while the request waits (the interrupt is off in the PFIC) */
	if (a == 8) { unlock(); full(0); arm_(9, 1, 0); SC("int.pend", AT(0), OP(FTER | EOPIE), BSY, SPIN); HS(NVIC->IPR[0] >> FLASH_IRQn & 1); FR(STATR) = 0x30; HS(NVIC->IPR[0] >> FLASH_IRQn & 1); NVIC->IENR[0] = 1u << FLASH_IRQn; Delay_Us(5); DS(irq_n); NVIC->IRER[0] = 1u << FLASH_IRQn; E(); }
	/* EOP stays, the request is cleared in the PFIC */
	if (a == 9) { unlock(); full(0); arm_(9, 0, 0); SC("int.iprr", AT(0), OP(FTER | EOPIE), BSY, SPIN); NVIC->IPRR[0] = 1u << FLASH_IRQn; HS(NVIC->IPR[0] >> FLASH_IRQn & 1); HS(FR(STATR)); FR(CTLR) = 0; NVIC->IPRR[0] = 1u << FLASH_IRQn; HS(NVIC->IPR[0] >> FLASH_IRQn & 1); E(); }
	/* the end of the operation wakes the core */
	if (a == 10) { unlock(); full(0); arm_(9, 1, 1); FR(ADDR) = PAGE(0); FR(CTLR) = FTER | EOPIE; K->name = "int.wfi"; uint32_t o[4]; tim2_1ms(48000); NVIC_DisableIRQ(TIM2_IRQn); sleep_(FTER | EOPIE | STRT, o); NVIC->IRER[0] = 1u << FLASH_IRQn; TIM2->CTLR1 = 0; TIM2->DMAINTENR = 0; FR(CTLR) = 0; FR(STATR) = 0x30;
	id("int.wfi"); DS(irq_n); HS(o[1]); E(); id("val.int.wfi"); DS(o[0]); DS(o[2]); E(); }
	if (a == 11) { /* the vector in the SRAM names the handler in the flash while the program waits in the SRAM */
		unlock(); full(0); arm_(9, 1, 1); vec_[18] = (uint32_t)flash_isr; K->name = "int.isr-flash"; FR(ADDR) = PAGE(0); FR(CTLR) = FTER | EOPIE; hang_int(FTER | EOPIE | STRT);
		NVIC->IRER[0] = 1u << FLASH_IRQn; FR(CTLR) = 0; id("int.isr-flash"); DS(irq_n); HS(irq_statr); E(); }
}
#define NINT 12

// ------------------------------------------------------------------------------------------------ F: the boot loader area (P15 a: registers and the sum only; MODE = 1 lasts a few cycles)
/* MODE = 1 from the SRAM with the interrupts off; is the mirror at 0 still the main flash? (the probe is linked there) */
RAMFN static void mode_(uint32_t *o) {
	asm volatile(".option arch, +zicsr\n csrci mstatus, 8");
	FR(STATR) = 0x4000; o[0] = FR(STATR); asm volatile("lw %0, 0(zero)" : "=r"(o[1])); o[1] = o[1] == *(volatile uint32_t *)0x08000000;
	FR(STATR) = 0; o[2] = FR(STATR);
	asm volatile(".option arch, +zicsr\n csrsi mstatus, 8");
}
static void p_boot(int a) {
	uint32_t o[3];
	if (a == 1) { id("boot.reset"); HS(CAP->f[STATR / 4]); E(); bootsum("boot.sum2"); return; }
	mode_(o); id("boot.locked"); for (int i = 0; i < 3; i++) HS(o[i]); E();
	SL("boot.keys", RS, KEYS(BOOTKEYR), RS, RC, W(STATR, 0x20), RS, W(STATR, 0x8000), RS, KEYS(BOOTKEYR), RS);
	mode_(o); id("boot.mode"); for (int i = 0; i < 3; i++) HS(o[i]); E(); /* unlocked: the reset behind this finds LOCK = 0, MODE = 0 */
	if (FR(STATR) & 0x4000) die("MODE");
}

// ------------------------------------------------------------------------------------------------ B9: the mass erase
/* Runs from a copy in the SRAM, over the functions that are not needed any more. Nothing of the flash remains: the texts are in the SRAM too. */
#define INL static inline __attribute__((always_inline))
INL void tx(uint32_t lo, uint32_t hi, uint32_t n) { for (uint32_t w = 0; w < 3000000 && (*DMDATA0 & 0x80); w++) {} *DMDATA1 = hi; *DMDATA0 = 0x80 | (n + 4) | lo << 8; }
INL void hexs(uint32_t v) { for (int i = 28; i >= 0; i -= 4) { uint32_t d = (v >> i) & 15; tx(d < 10 ? '0' + d : 'a' + d - 10, 0, 1); } tx(' ', 0, 1); }
/* the option bytes went as well: RDPR first (P13 a) */
INL void rescue(void) {
	if ((OBW[0] & 0xffff) == 0x5aa5) return;
	FR(OBKEYR) = KEY1; FR(OBKEYR) = KEY2; FR(CTLR) = OBWRE | OBPG;
	for (int i = 0; i < 8; i++) { ((volatile uint16_t *)0x1ffff800)[i] = i == 0 ? 0xa5 : i == 1 ? 0xf5 : 0xff; while (FR(STATR) & 1) {} }
	FR(CTLR) = 0;
}
__attribute__((noinline, used, section(".text.mass"))) static void mass(const char *t1, const char *t2, const char *t3) {
	volatile uint32_t *cnt = &SysTick->CNT;
	uint32_t r_[8], n = 0;
	for (int k = 0; k < 2; k++) { /* 0: it waits for BSY = 0 at most 1 s, 1: the flash is empty then, it is read right behind the start */
		FR(STATR) = 0x30; FR(CTLR) = MER; uint32_t t = *cnt; FR(CTLR) = MER | STRT; r_[0] = FR(STATR); r_[1] = FR(CTLR);
		if (k) (void)*(volatile uint32_t *)AREA; else while ((FR(STATR) & 1) && *cnt - t < 48000000) {}
		t = *cnt - t; r_[2] = FR(STATR); uint32_t w_ = *cnt; while (*cnt - w_ < 4800) {}
		while (*t1) tx((uint32_t)*t1++, 0, 1);
		for (int i = 0; i < 3; i++) hexs(r_[i]);
		FR(CTLR) = 0;
		for (uint32_t a = 0x08000000; a < 0x08004000; a += 4) if (*(volatile uint32_t *)a != ~0u) n++;
		hexs(n); for (int i = 0; i < 4; i++) hexs(OBW[i]);
		rescue();
		tx('\n', 0, 1); while (*t2) tx((uint32_t)*t2++, 0, 1);
		hexs(t); tx('\n', 0, 1);
		t1++; t2++;
	}
	while (*t3) tx((uint32_t)*t3++, 0, 1);
	while (1) IWDG->CTLR = 0xaaaa;
}
static void p_mass(int a) {
	(void)a;
	if (!ob_ok() || (FR(STATR) & 0x4000)) die("mass");
	unlock(); full(0); full(31); er(16); FR(ADDR) = PAGE(0);
	asm volatile(".option arch, +zicsr\n csrci mstatus, 8");
	flush();
	static const char tx_[] = PROBE_NAME " mer.poll \0" PROBE_NAME " mer.read \0" PROBE_NAME " val.mer.poll \0" PROBE_NAME " val.mer.read \0" PROBE_NAME ".END\n";
	char *q = (char *)x_, *t2 = 0, *t3 = 0; for (unsigned i = 0, z = 0; i < sizeof(tx_); i++) { *q++ = tx_[i]; if (!tx_[i]) { z++; if (z == 2) t2 = q; if (z == 4) t3 = q; } }
	iwdg_on(8000);
	uint32_t *d = vec_ + 40; const uint32_t *f = (const uint32_t *)((uint32_t)mass & ~3u);
	for (int i = 0; i < 272; i++) d[i] = f[i];
	((void (*)(const char *, const char *, const char *))((uint32_t)d + ((uint32_t)mass & 3)))((char *)x_, t2, t3);
}

#endif

static const phase_t ph[] = {
#if PART == 1
	{ p_first, 1, 0 }, { p_regs, 1, 80 },
	{ p_key, NKEY, 10 }, { p_lock, 1, 80 }, { p_eop, NEOP, 10 }, { p_gap, NGAP, 3 }, { p_sum, 1, 0 },
#elif PART == 2
	{ p_busy, NBUSY, 10 }, { p_prog, 1, 80 }, { p_mixed, NMIXED, 10 }, { p_fast, NFAST, 10 }, { p_map, NMAP, 10 }, { p_sum, 1, 0 },
#elif PART == 3
	{ p_time, 5, 80 }, { p_core, NCORE, 10 }, { p_clear, 4, 10 }, { p_read, NREAD, 10 }, { p_irq, 8, 10 }, { p_sleep, 8, 10 }, { p_fetch, 1, 80 }, { p_cut, NCUT + 5, 0 }, { p_sum, 1, 0 },
#else
	{ p_int, NINT, 10 }, { p_boot, 2, 0 },
#endif
};

int main(void) {
	phases(ph, sizeof(ph) / sizeof(ph[0]));
#if PART == 4
	flush(); Delay_Ms(20);
	p_mass(0); /* prints FLASHPROBE.END itself */
#else
	S(PROBE_NAME ".END"); E();
	while (1) {}
#endif
}
