// Shared parts of the probes of the core, the exceptions, the PFIC and the debug module (docs/PRUZKUM-PERIFERII.md 8).
//  - startup_core.S stores x1 to x15, the CSRs and a few registers at the first instruction behind every start (CAP), and has a hook that runs before anything else (HOOK).
//  - The trap harness: run(code) loads x1 to x15 from TR->x, enters the code through mret and comes back by the first exception, normally the ecall that ends the code; TR then holds the
//    registers, mcause and mepc of that moment.
//  - Phases behind resets and a log in the SRAM as in pwr.h: a phase that may reset or hang the chip runs under the IWDG; what it found is printed by a later start (LATE: only at the end).
#ifndef PROBE_CORE_H
#define PROBE_CORE_H
#define PROBE_NAME "COREPROBE"
#define SEQ_INPLACE
#ifndef SEQ_MAX
#define SEQ_MAX 1
#endif
#include "probe.h"

#define RAMFN __attribute__((section(".srodata"), noinline))
#define CSRR(n) ({ uint32_t v_; asm volatile(".option arch, +zicsr\n csrr %0, " #n : "=r"(v_)); v_; })
#define CSRW(n, v) asm volatile(".option arch, +zicsr\n csrw " #n ", %0" : : "r"((uint32_t)(v)) : "memory")

// ------------------------------------------------------------------------------------------------ what the startup keeps
/* the registers at the first instruction behind a start: startup_core.S */
struct cap { uint32_t x[15], mstatus, mtvec, mscratch, mepc, mcause, intsyscr, dbgmcu, dcsr, dpc, rst, exten, dm0, dm1, gisr, cnt, starts, spare; };
#define CAP ((volatile struct cap *)(KEEP_AT - 0x80))
/* the trap harness: x[0] unused */
struct tr { uint32_t x[16], cause, epc, mst, resume; };
#define TR ((volatile struct tr *)(KEEP_AT - 0x100))
#define HOOK (*(volatile uint32_t *)(KEEP_AT - 0xa0))
#define HOOK_ILLEGAL 1u
#define HOOK_ZERO 2u /* a jump to 0 returns from run() (CAP->starts tells) */

// ------------------------------------------------------------------------------------------------ the harness
void run_code(uint32_t addr);
extern char run_back[], exc_entry[];
/* code to run: in the SRAM, ends with an ecall */
#ifndef CODE_WORDS
#define CODE_WORDS 24
#endif
static uint32_t code[CODE_WORDS];
static uint16_t *const code16 = (uint16_t *)code;
#define ECALL 0x00000073u
/* run `code` at `at` with MIE = mie after the entry; returns mcause, mepc relative to `at` in *off */
__attribute__((unused)) static uint32_t run(uint32_t at, int mie, int32_t *off) {
	uint32_t mode = TR->x[0];
	TR->mst = mie ? 0x80u : 0; TR->x[0] = 0; /* the ecall at the end goes to the harness */
	asm volatile("fence" ::: "memory");
	run_code(at);
	TR->x[0] = mode;
	if (off) *off = (int32_t)(TR->epc - at);
	return TR->cause;
}
/* an exception nobody expected: its cause and address, then a reset (core.h phases print it) */
void unexpected(void);

// ------------------------------------------------------------------------------------------------ the log behind resets (as pwr.h)
#define NLOG ((int)((0x20000800u - KEEP_AT) / 4) - 16)
struct keep { uint32_t magic, phase, done, n, x[12], log[]; };
#define K ((volatile struct keep *)KEEP_AT)
#define MAGIC 0x434f5245u
#define OVER 0xffffu
#define STARTED (*(volatile uint16_t *)0x08003fc0)
#define TAG 0xa5000000u
#define TAGN 0xa6000000u
#define TAGE 0xa7000000u
static void put(uint32_t v) { if ((int)K->n < NLOG) K->log[K->n++] = v; }
__attribute__((unused)) static void put2(uint32_t a, uint32_t b) { put(a); put(b); }
__attribute__((unused)) static void nl(const char *s) { put(TAG | ((uint32_t)s & 0xffff)); }
__attribute__((unused)) static void nln(const char *s, int n) { put(TAGN | (uint32_t)(n & 0xff) << 16 | ((uint32_t)s & 0xffff)); }
static void flush(void) { for (uint32_t i = 0; i < 400000 && !DebugPrintfBufferFree(); i++) {} }
__attribute__((unused)) static void print_log(void) {
	int dec = 0;
	for (int i = 0; i < (int)K->n; i++) {
		uint32_t v = K->log[i], t = v & 0xff000000u;
		if (t == TAG || t == TAGN) {
			if (len_) E();
			const char *s = (const char *)(0x08000000u + (v & 0xffff));
			id(s); if (t == TAGN) { line_[len_ - 1] = '.'; D((int)(v >> 16 & 0xff)); C(' '); }
			dec = s[0] == 'v' && s[1] == 'a' && s[2] == 'l';
			continue;
		}
		if (t == TAGE) { C('!'); H(v & 0xffffff); } else if (dec) D((int)v); else H(v);
		C(' ');
		if (len_ > 200) { E(); S(PROBE_NAME " +"); }
	}
	if (len_) E();
	if ((int)K->n >= NLOG) { S(PROBE_NAME ".DIED log"); E(); }
}

static void soft_reset(void) { flush(); PFIC->CFGR = 0xbeef0080; while (1) {} }
/* the IWDG as a guard, t in 100 ms at 128 kHz; 0xaaaa first (docs/PWR.md) */
__attribute__((unused)) static void guard(int t) { IWDG->CTLR = 0x5555; IWDG->PSCR = 6; IWDG->RLDR = (uint32_t)t * 50; IWDG->CTLR = 0xaaaa; IWDG->CTLR = 0xcccc; }
__attribute__((unused)) static void feed(void) { IWDG->CTLR = 0xaaaa; }
enum { RETURNS = 0, IW = 2, WW = 4, SOFT = 1, ANY = 8, MUTE = 16, LOCK = 32 }; /* how a phase ends: the flags of the reset >> 28; ANY: or it returns; MUTE: a reset without a flag (or a jump to 0) */
typedef struct { void (*f)(int); void (*post)(int); uint16_t times; uint8_t g, end; } phase_t;
static void clocks_on(void) {
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1; RCC->APB1PCENR |= RCC_APB1Periph_TIM2 | RCC_APB1Periph_PWR | RCC_APB1Periph_WWDG;
	RCC->APB2PCENR |= RCC_APB2Periph_TIM1 | RCC_APB2Periph_GPIOA | RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
}
static int locate(const phase_t *p, int n, int at, int *k) { int e = 0; while (e < n && at >= p[e].times) at -= p[e++].times; *k = at; return e; }
static const phase_t *phases_;
static int nphases_;
void unexpected(void) {
	put(TAGE | 0xe00000 | (TR->cause & 0xff) << 12 | (TR->epc & 0xfff)); /* !e<cause><address> */
	K->done = 1;
	soft_reset();
}
/* f(0) … f(times - 1), each behind its own reset; post(k) runs behind the reset that ended f(k); g: the guard in 100 ms, 0 none */
__attribute__((unused)) static void phases(const phase_t *p, int n) {
	int fresh_ = STARTED == 0xffff, k, e;
	phases_ = p; nphases_ = n;
	if (fresh_ || K->magic != MAGIC) {
		for (volatile uint32_t i = 0; i < 600000; i++) {} /* about 3 s at 8 MHz: the programmer gets hold of the chip */
		probe_start(); clocks_on();
		if (!fresh_) { S(PROBE_NAME ".LOST"); E(); while (1) {} }
		FLASH->KEYR = FLASH_KEY1; FLASH->KEYR = FLASH_KEY2; FLASH->CTLR = CR_PG_Set; STARTED = 0x5354; while (FLASH->STATR & FLASH_STATR_BSY) {} FLASH->CTLR = FLASH_CTLR_LOCK;
		K->phase = K->n = 0; K->done = 1; K->magic = MAGIC;
	} else {
		SystemInit(); clocks_on();
		if (K->phase == OVER) {
			Delay_Ms(600); probe_start(); print_log(); S(PROBE_NAME ".END"); E();
			while (1) {}
		}
		e = locate(p, n, (int)K->phase, &k);
		uint32_t got = K->done ? RETURNS : CAP->rst >> 28 ? CAP->rst >> 28 : MUTE, want = p[e].end;
		if ((want & LOCK) && got != RETURNS) got = LOCK; /* the post of the phase looks at the flags itself */
		if (got != (want & ~(uint32_t)ANY) && !((want & ANY) && got == 0)) put(TAGE | (K->done ? 1 : CAP->rst >> 24)); /* a reset nobody asked for: its flags; 1: none came */
		if (p[e].post) p[e].post(k);
		K->phase++; K->done = 1;
#ifndef LATE
		Delay_Ms(2); print_log(); K->n = 0; /* behind every repetition: the log is short */
#endif
	}
	RCC->RSTSCKR = RCC_RMVF; RCC->RSTSCKR = 0;
	e = locate(p, n, (int)K->phase, &k);
	flush();
	if (e >= n) { K->phase = OVER; soft_reset(); }
#ifndef LATE
	Delay_Ms(2);
#endif
	if (k == 0) for (int i = 4; i < 12; i++) K->x[i] = 0;
	for (int i = 0; i < 4; i++) K->x[i] = 0;
	K->done = 0;
	if (p[e].g) guard(p[e].g);
	p[e].f(k);
	K->done = 1;
	soft_reset();
}

static inline uint32_t now(void) { return SysTick->CNT; }
__attribute__((unused)) static inline void cyc(uint32_t n) { uint32_t t = SysTick->CNT; while (SysTick->CNT - t < n) {} }
#endif
