// Shared parts of the probes of the FLASH and the option bytes (docs/PRUZKUM-PERIFERII.md 6): scripts of register accesses that run in the SRAM with the interrupt vectors in the SRAM, the test
// area (the last two sectors, 0x08003800 to 0x08003fff: nothing else is ever erased or programmed), phases behind resets.
// Every store of a script goes to the registers of the controller, into the test area or (probe b) into the option bytes; the boot loader (0x1ffff000) has no base a store could use, and no
// phase ends with a reset while STATR.MODE is 1.
#ifndef PROBE_FLASH_H
#define PROBE_FLASH_H
#define PROBE_NAME "FLASHPROBE"
#define LINE_MAX_ 220
#include "probe.h"

#define RAMFN __attribute__((section(".srodata"), noinline))
static void SP(void) { C(' '); }
static void HS(uint32_t v) { H(v); C(' '); }
static void DS(uint32_t v) { D((int)v); C(' '); }

/* the registers at the first instruction behind the reset: startup_flash.S */
struct cap { uint32_t f[11], rstsckr, ctlr, cnt; };
#define CAP ((volatile struct cap *)0x20000740)
/* what outlives a reset */
typedef struct { uint8_t k, b; uint16_t o; uint32_t v; } st;
struct keep { uint32_t magic, phase, done, n; const char *name; const st *s; uint32_t after, out[25]; };
#define K ((volatile struct keep *)0x20000780)
#define MAGIC 0x464c4153u
enum { RUNS = 0, RETURNED = 1, CUT = 2 }; /* K->done: the phase (or the chip) has not finished; it ended with a reset of its own; a script ended with a reset from the SRAM */

// ------------------------------------------------------------------------------------------------ registers
enum { ACTLR = 0, KEYR = 4, OBKEYR = 8, STATR = 0xc, CTLR = 0x10, ADDR = 0x14, OBR = 0x1c, WPR = 0x20, MODEKEYR = 0x24, BOOTKEYR = 0x28 };
#define FR(o) (*(volatile uint32_t *)(0x40022000u + (o)))
enum { PG = 1, PER = 2, MER = 4, OBPG = 0x10, OBER = 0x20, STRT = 0x40, LOCK = 0x80, OBWRE = 0x200, ERRIE = 0x400, EOPIE = 0x1000, FLOCK = 0x8000, FTPG = 0x10000, FTER = 0x20000, LOAD = 0x40000, BRST = 0x80000 };
#define KEY1 0x45670123u
#define KEY2 0xcdef89abu
#define AREA 0x08003800u
#define PAGE(p) (AREA + 64 * (p))
#define OBW ((volatile uint32_t *)0x1ffff800)

static void flush(void) { for (uint32_t i = 0; i < 400000 && !DebugPrintfBufferFree(); i++) {} }
static void die(const char *s) { S(PROBE_NAME ".DIED "); S(s); E(); while (1) {} }

// ------------------------------------------------------------------------------------------------ vectors and handlers in the SRAM
/* The table of the vectors (mtvec has to be aligned to 1 KB: the first words of the SRAM). The entries 19 to 37 are never used: they hold samples. */
__attribute__((section(".gnu.linkonce.r.vectors"), aligned(1024), used)) static uint32_t vec_[39] = { 1 };
#define ts_ (vec_ + 19)
#define NTS 19
struct flt { uint32_t n, cause, pc, val; };
#define flt_ (*(volatile struct flt *)0x20000660)
static volatile uint32_t irq_n, irq_lat, irq_statr, irq_max = 1, irq_clear = 1;

/* a fault: counted, noted, the instruction is skipped */
__attribute__((naked, section(".srodata"), used)) void HardFault_Handler(void) {
	asm volatile(".option arch, +zicsr\n addi sp, sp, -12\n sw a0, 0(sp)\n sw a1, 4(sp)\n sw a2, 8(sp)\n li a0, %0\n lw a1, 0(a0)\n addi a1, a1, 1\n sw a1, 0(a0)\n csrr a1, mcause\n sw a1, 4(a0)\n csrr a1, mtval\n sw a1, 12(a0)\n csrr a1, mepc\n sw a1, 8(a0)\n"
		"lhu a2, 0(a1)\n andi a2, a2, 3\n addi a2, a2, -3\n bnez a2, 1f\n addi a1, a1, 2\n1: addi a1, a1, 2\n csrw mepc, a1\n lw a0, 0(sp)\n lw a1, 4(sp)\n lw a2, 8(sp)\n addi sp, sp, 12\n mret" : : "i"(0x20000660));
}
/* CNT of TIM2 counts from the update: the time since the request */
#define TIM2_BODY { irq_lat = TIM2->CNT; irq_statr = FLASH->STATR; TIM2->CTLR1 = 0; TIM2->INTFR = 0; irq_n++; }
__attribute__((interrupt, section(".srodata"), used)) void TIM2_IRQHandler(void) TIM2_BODY
__attribute__((interrupt, used, noinline)) static void tim2_flash(void) TIM2_BODY
/* the interrupt of the controller: irq_clear 1 clears the flags; after irq_max entries it is switched off */
__attribute__((interrupt, section(".srodata"), used)) void FLASH_IRQHandler(void) {
	if (irq_n == 0) irq_statr = FLASH->STATR;
	if (++irq_n >= irq_max) NVIC->IRER[0] = 1u << FLASH_IRQn;
	if (irq_clear) FLASH->STATR = 0x30;
}
static void vectors_sram(void) {
	vec_[3] = (uint32_t)HardFault_Handler; vec_[18] = (uint32_t)FLASH_IRQHandler; vec_[38] = (uint32_t)TIM2_IRQHandler;
	asm volatile(".option arch, +zicsr\n csrw mtvec, %0" : : "r"((uint32_t)vec_ | 3));
}
extern uint32_t InterruptVector[];
__attribute__((unused)) static void vectors_flash(void) { asm volatile(".option arch, +zicsr\n csrw mtvec, %0" : : "r"((uint32_t)InterruptVector | 3)); }

// ------------------------------------------------------------------------------------------------ scripts
/* A script runs in the SRAM without a fetch from the flash. Steps: write (word, half word, byte), read, wait n cycles, wait for the end of the operation. Bases: the registers, the test area,
 * the same area through the mirror at 0, the option bytes (reads; stores only with ALLOW_OB). Printed are the values read; behind any access `~` when it took more than 1000 cycles and `!c` when it
 * raised an exception with mcause c (and its mtval when that is not the address). The times of the waits for BSY and of the slow accesses follow in a line `val.`. */
enum { END = 0, WW, WH, WB, RW, RH, RB, WT, BS };
enum { REG = 0, MAIN, MIRROR, OPT };
#define W(o, v) { WW, REG, o, v }
#define R(o) { RW, REG, o, 0 }
#define RS { RW, REG, STATR, 0 }
#define RC { RW, REG, CTLR, 0 }
#define AT(p) { WW, REG, ADDR, PAGE(p) }
#define T_(n) { WT, REG, 0, n }
#define BSY { BS, REG, 0, 0 }
#define OP(m) { WW, REG, CTLR, m }, { WW, REG, CTLR, (m) | STRT }
#define KEYS(r) { WW, REG, r, KEY1 }, { WW, REG, r, KEY2 }
#define DW(o, v) { WW, MAIN, o, v }
#define DH(o, v) { WH, MAIN, o, v }
#define DB(o, v) { WB, MAIN, o, v }
#define DR(o) { RW, MAIN, o, 0 }
#define DRH(o) { RH, MAIN, o, 0 }
#define NSTEPS 16
struct step { uint32_t a, v, t; };
#define x_ ((struct step *)0x20000670)
static uint32_t cut_; /* the script ends with a reset from the SRAM */
RAMFN static void exec_(void) {
	volatile uint32_t *cnt = &SysTick->CNT;
	uint32_t t0 = *cnt;
	for (int i = 0; x_[i].t; i++) {
		uint32_t k = x_[i].t, a = x_[i].a, v = x_[i].v, f = flt_.n, t = *cnt;
		if (k <= WB) { t0 = t; if (k == WW) *(volatile uint32_t *)a = v; else if (k == WH) *(volatile uint16_t *)a = (uint16_t)v; else *(volatile uint8_t *)a = (uint8_t)v; }
		else if (k <= RB) x_[i].v = k == RW ? *(volatile uint32_t *)a : k == RH ? *(volatile uint16_t *)a : *(volatile uint8_t *)a;
		else if (k == WT) while (*cnt - t < v) {}
		else { while ((FR(STATR) & 1) && *cnt - t0 < 4000000) {} x_[i].v = *cnt - t0; }
		t = *cnt - t;
		x_[i].t = t | (flt_.n - f) << 28;
		K->n = (uint32_t)i + 1; /* a step in which the chip stops leaves the number behind */
	}
	if (cut_) { K->done = CUT; NVIC->CFGR = 0xbeef0080; while (1) {} }
}
static const uint32_t base_of[] = { 0x40022000, AREA, 0x3800, 0x1ffff800 };
static const st *s_; static int ns_;
static void run_(const st *s) {
	int n = 0; flt_.n = flt_.cause = flt_.val = 0;
	for (; s[n].k; n++) {
		if (n >= NSTEPS) die("script too long");
		uint32_t o = s[n].o;
		if (s[n].b != REG) { if (o >= (s[n].b == OPT ? 64 : 0x800)) die("script address"); }
		else if (o > 0x28) die("script register");
#ifndef ALLOW_OB
		if (s[n].b == OPT && s[n].k <= WB) die("option bytes");
		if (s[n].b == REG && o == CTLR && s[n].k <= WB && (s[n].v & (MER | OBER)) && (s[n].v & STRT)) die("MER, OBER");
#endif
		if (s[n].b == REG && o == ADDR && s[n].k == WW && (s[n].v & 0x3fff) < 0x3800) die("script page");
		x_[n].a = base_of[s[n].b] + o; x_[n].v = s[n].v; x_[n].t = s[n].k;
	}
	x_[n].t = 0;
	s_ = s; ns_ = n;
	K->s = s; K->n = 0;
	exec_();
}
static uint32_t took(int i) { return x_[i].t & 0x0fffffff; }
/* the results of the script behind the name that is already in the line */
static void out_(void) {
	for (int i = 0; i < ns_; i++) {
		int k = s_[i].k, r_ = k >= RW && k <= RB, slow = k <= RB && took(i) > 1000, fa = (int)(x_[i].t >> 28);
		if (r_) H(x_[i].v);
		if (!r_ && (slow || fa)) C('w');
		if (slow) C('~');
		if (fa) { C('!'); H(flt_.cause); if (flt_.val != x_[i].a) { C(':'); H(flt_.val); } }
		if (k == BS && x_[i].v >= 4000000) S("BSY");
		if (r_ || slow || fa) SP();
	}
}
static const char *what_;
static void times_(void) { /* the waits and the slow accesses in cycles of HCLK */
	int any = 0;
	for (int i = 0; i < ns_; i++) {
		int b = s_[i].k == BS, slow = s_[i].k <= RB && took(i) > 1000;
		if (!b && !slow) continue;
		if (!any) { S(PROBE_NAME " val."); S(what_); SP(); any = 1; }
		DS(b ? x_[i].v : took(i));
	}
	if (any) E();
}
static void sc(const char *name, const st *s) { K->name = name; run_(s); K->name = 0; what_ = name; id(name); out_(); }
/* The script as the end of the phase: a reset from the SRAM, the next phase prints the results and what `after` says: 1 the pages 0 and 1 and the words of page 2 and 3, 2 all pages, 8 the words of page 0 and 3 with them, 4 the words
 * of page 4 and 5 and the pages 3 to 6. Also a chip that stops is reported this way: the steps that were done, then `stop`. */
static void soft_reset_ok(void);
__attribute__((unused)) static void cut(const char *name, const st *s, int after) { soft_reset_ok(); K->name = name; K->after = (uint32_t)after; cut_ = 1; run_(s); }
#define CUTS(name, after, ...) do { static const st z_[] = { __VA_ARGS__, { 0 } }; cut(name, z_, after); } while (0)
#define SC(name, ...) do { static const st z_[] = { __VA_ARGS__, { 0 } }; sc(name, z_); } while (0)
/* the whole line of a script without anything behind it */
#define SL(name, ...) do { SC(name, __VA_ARGS__); E(); times_(); } while (0)

// ------------------------------------------------------------------------------------------------ the test area from code in the flash
static void unlock(void) {
	if (FR(CTLR) & LOCK) { FR(KEYR) = KEY1; FR(KEYR) = KEY2; }
	if (FR(CTLR) & FLOCK) { FR(MODEKEYR) = KEY1; FR(MODEKEYR) = KEY2; }
	if (FR(CTLR) & (LOCK | FLOCK)) die("locked");
	FR(CTLR) = 0; FR(STATR) = 0x30;
}
static void busy(void) { while (FR(STATR) & 1) {} }
#define CELL(p, i) ((volatile uint32_t *)PAGE(p))[i]
static void er(int p) { if (p < 0 || p > 31) die("er"); FR(ADDR) = PAGE(p); FR(CTLR) = FTER; FR(CTLR) = FTER | STRT; busy(); FR(CTLR) = 0; FR(STATR) = 0x30; }
static int blank(int p) { for (int i = 0; i < 16; i++) if (CELL(p, i) != ~0u) return 0; return 1; }
static void fresh(int p) { if (!blank(p)) er(p); }
/* the pattern of a page: word i = (page + 1) << 8 | i + 1 */
static uint32_t patt(int p, int i) { return (uint32_t)((p + 1) << 8 | (i + 1)); }
static int isfull(int p) { for (int i = 0; i < 16; i++) if (CELL(p, i) != patt(p, i)) return 0; return 1; }
static void full(int p) {
	if (isfull(p)) return;
	fresh(p);
	FR(CTLR) = FTPG; FR(CTLR) = FTPG | BRST; busy();
	for (int i = 0; i < 16; i++) { CELL(p, i) = patt(p, i); FR(CTLR) = FTPG | LOAD; busy(); }
	FR(ADDR) = PAGE(p); FR(CTLR) = FTPG | STRT; busy(); FR(CTLR) = 0; FR(STATR) = 0x30;
	if (!isfull(p)) die("full");
}
/* a page: every word, . erased, = the pattern of this page, else hex */
__attribute__((unused)) static void words(int p) { for (int i = 0; i < 16; i++) { uint32_t v = CELL(p, i); if (v == ~0u) C('.'); else if (v == patt(p, i)) C('='); else { C(i && line_[len_ - 1] != ',' ? ',' : '<'); H(v); C(','); } } SP(); }
/* pages from a to b: . erased, F the pattern, ? anything else */
__attribute__((unused)) static void map(int a, int b) { for (int p = a; p <= b; p++) C(blank(p) ? '.' : isfull(p) ? 'F' : '?'); SP(); }

/* Cycles from the write that starts an operation to BSY = 0. The way back into the flash waits: an access right behind the end stops the chip (case gap). */
RAMFN static void calm(void) { uint32_t t = SysTick->CNT; while (SysTick->CNT - t < 400) {} }
__attribute__((unused)) RAMFN static uint32_t dur(uint32_t c_) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; FR(CTLR) = c_; while (FR(STATR) & 1) {} t = *cnt - t; calm(); return t; }
__attribute__((unused)) RAMFN static uint32_t durh(uint32_t a, uint32_t v) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; *(volatile uint16_t *)a = (uint16_t)v; while (FR(STATR) & 1) {} t = *cnt - t; calm(); return t; }
/* the same for an operation that ends only when something reads the flash (PER, MER): the time of a read right behind the start */
__attribute__((unused)) RAMFN static uint32_t durr(uint32_t c_) { volatile uint32_t *cnt = &SysTick->CNT; uint32_t t = *cnt; FR(CTLR) = c_; (void)*(volatile uint32_t *)AREA; t = *cnt - t; calm(); return t; }
/* first, smallest, median, largest of n */
__attribute__((unused)) static void stat(int n) {
	uint32_t first = ts_[0];
	for (int i = 1; i < n; i++) for (int k = i; k > 0 && ts_[k] < ts_[k - 1]; k--) { uint32_t x = ts_[k]; ts_[k] = ts_[k - 1]; ts_[k - 1] = x; }
	DS(first); DS(ts_[0]); DS(ts_[n / 2]); DS(ts_[n - 1]);
}

// ------------------------------------------------------------------------------------------------ phases
static int ob_ok(void) { return (OBW[0] & 0xffff) == 0x5aa5; }
#ifdef ALLOW_OB
/* The option bytes (P13 a): the whole block is erased, RDPR = 0xa5 goes back first, at once, without output, reset or waiting in between (only the 2.5 us after the end of the erase in which the
 * flash must not be touched by code in the SRAM, case gap). Only bits 0, 2, 5 of USER, Data0, Data1 and bit 15 of WRPR may differ from the factory. Data0, Data1 stay erased when they are -1.
 * t: cycles of the erase, of RDPR, STATR behind both. Twice the same code: in the flash, where the core stands while an operation runs, and in the SRAM. Interrupts are off. */
static int ob_args(int user, int d0, int d1, int w1) { return (user | 0x25) == 0xf5 && (w1 | 0x80) == 0xff && d0 >= -1 && d0 < 256 && d1 >= -1 && d1 < 256; }
static inline __attribute__((always_inline)) int ob_core(int user, int d0, int d1, int w1, uint32_t *t, int ram) {
	volatile uint16_t *ob = (volatile uint16_t *)0x1ffff800;
	volatile uint32_t *cnt = &SysTick->CNT;
	int v = 0;
	for (int k = 0; k < 3 && !v; k++) {
		uint32_t a = *cnt;
		FR(CTLR) = OBWRE | OBER; FR(CTLR) = OBWRE | OBER | STRT; while (FR(STATR) & 1) {}
		uint32_t b = *cnt; if (ram) while (*cnt - b < 120) {}
		t[2] = FR(STATR);
		FR(CTLR) = OBWRE | OBPG; uint32_t c_ = *cnt; ob[0] = 0xa5; while (FR(STATR) & 1) {}
		uint32_t d = *cnt; if (ram) while (*cnt - d < 120) {}
		t[0] = b - a; t[1] = d - c_; t[3] = FR(STATR);
		v = ob[0] == 0x5aa5;
	}
	if (!v) return 0;
	for (int i = 1; i < 8; i++) {
		int x = i == 1 ? user : i == 2 ? d0 : i == 3 ? d1 : i == 5 ? w1 : 0xff;
		if (x < 0) continue;
		ob[i] = (uint16_t)x; while (FR(STATR) & 1) {}
		uint32_t d = *cnt; if (ram) while (*cnt - d < 120) {}
	}
	FR(CTLR) = OBWRE; FR(STATR) = 0x30;
	return 1;
}
__attribute__((noinline, unused)) static int ob_flash(int u, int d0, int d1, int w1, uint32_t *t) { return ob_core(u, d0, d1, w1, t, 0); }
__attribute__((unused)) RAMFN static int ob_ram(int u, int d0, int d1, int w1, uint32_t *t) { return ob_core(u, d0, d1, w1, t, 1); }
static uint32_t obt_[4];
static void ob_set(int user, int d0, int d1, int w1, int ram) {
	if (!ob_args(user, d0, d1, w1)) die("option bytes");
	unlock(); FR(OBKEYR) = KEY1; FR(OBKEYR) = KEY2; if (!(FR(CTLR) & OBWRE)) die("OBWRE");
	flush();
	asm volatile(".option arch, +zicsr\n csrci mstatus, 8");
	int v = ram ? ob_ram(user, d0, d1, w1, obt_) : ob_flash(user, d0, d1, w1, obt_);
	asm volatile(".option arch, +zicsr\n csrsi mstatus, 8");
	if (!v || (OBW[0] & 0xffff) != 0x5aa5) die("RDPR");
}
static void ob_factory(int ram) { ob_set(0xf5, 0xff, 0xff, 0xff, ram); }
static int ob_isfactory(void) { if (OBW[0] != 0x0af55aa5) return 0; for (int i = 1; i < 4; i++) if (OBW[i] != 0x00ff00ff) return 0; return 1; }
#endif
/* A reset only with RDPR = 0xa5 and its inverse, and never into the boot loader */
static void soft_reset_ok(void) {
	if (FR(STATR) & 0x4000) { FR(STATR) = 0; if (FR(STATR) & 0x4000) die("STATR.MODE stays 1: no reset"); }
	if (!ob_ok()) die("RDPR is wrong: no reset");
	flush();
}
static void soft_reset(void) { soft_reset_ok(); NVIC->CFGR = 0xbeef0080; while (1) {} }
static void report(void) {
	int stop = K->done != CUT;
	if (stop) { C('\n'); E(); flush(); Delay_Ms(100); }
	id(K->name ? K->name : "?");
	if (K->s) { s_ = K->s; ns_ = (int)K->n; out_(); } else for (uint32_t i = 0; i < K->n && i < 25; i++) HS(K->out[i]);
	if (stop) { S("stop "); if (!(CAP->rstsckr & 0x20000000)) HS(CAP->rstsckr); }
	if (K->after & 1) { map(0, 1); words(2); if (!blank(3)) words(3); }
	if (K->after & 2) map(0, 31);
	if (K->after & 8) { words(0); words(3); }
	if (K->after & 4) { words(4); if (!blank(5)) words(5); else S(". "); map(3, 6); }
	E();
	if (K->s) { what_ = K->name; times_(); }
}
__attribute__((unused)) static void iwdg_on(int t) { IWDG->CTLR = 0x5555; IWDG->PSCR = 6; IWDG->RLDR = (uint32_t)t / 2; IWDG->CTLR = 0xcccc; }
typedef struct { void (*f)(int); uint8_t times, guard; } phase_t; /* f(0) … f(times - 1), each behind its own reset; guard: the IWDG, in 100 ms */
#ifndef AT_START /* what a probe does before anything else behind a reset */
#define AT_START()
#endif
static void phases(const phase_t *p, int n) {
	AT_START();
	int at = K->magic == MAGIC ? (int)K->phase : 0;
	K->magic = 0;
	if (at == 0) {
		for (volatile uint32_t i = 0; i < 600000; i++) {} /* about 3 s at 8 MHz: the programmer gets hold of the chip (docs/PROGRAMATOR.md) */
		probe_start();
	} else {
		SystemInit();
		RCC->AHBPCENR |= RCC_AHBPeriph_DMA1; RCC->APB1PCENR |= RCC_APB1Periph_TIM2; RCC->APB2PCENR |= RCC_APB2Periph_TIM1 | RCC_APB2Periph_AFIO;
		Delay_Ms(K->done ? 2 : 400);
		if (K->done != RETURNED) report();
	}
	RCC->RSTSCKR = RCC_RMVF; RCC->RSTSCKR = 0;
	vectors_sram();
#ifdef AT_FIRST /* before the first phase: at == 0 */
	if (at == 0) AT_FIRST();
#endif
	int e = 0, k = at; while (e < n && k >= p[e].times) k -= p[e++].times;
	if (e >= n) return;
	K->done = RUNS; K->name = 0; K->s = 0; K->after = K->n = 0; K->phase = (uint32_t)at + 1; K->magic = MAGIC;
	flush(); Delay_Ms(5);
	if (p[e].guard) iwdg_on(p[e].guard * 100);
	p[e].f(k);
	flush(); K->done = RETURNED; soft_reset();
}
/* the registers as the first instruction found them */
__attribute__((unused)) static void capf(void) { for (int i = 0; i < 11; i++) HS(CAP->f[i]); }

/* the boot loader is never written; its sum and the number of its words that are not empty show that it stays what it was */
__attribute__((unused)) static void bootsum(const char *n) {
	uint32_t s = 0, m = 0;
	for (volatile uint32_t *a = (volatile uint32_t *)0x1ffff000; a < (volatile uint32_t *)0x1ffff780; a++) { s = (s << 1 | s >> 31) ^ *a; if (*a != ~0u) m++; }
	id(n); HS(s); DS(m); E();
}
__attribute__((unused)) static void clocks(int hsi, int div) { /* HCLK: PLL 48 MHz, or HSI / div */
	if (!hsi) { RCC->CFGR0 = 0; while (RCC->CFGR0 & 0xc) {} RCC->CTLR = 0x81 | RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {} RCC->CFGR0 = 2; while ((RCC->CFGR0 & 0xc) != 8) {} return; }
	RCC->CFGR0 = (uint32_t)(div - 1) << 4; while (RCC->CFGR0 & 0xc) {} RCC->CTLR = 0x81;
}
#endif
