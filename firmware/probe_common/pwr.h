// Shared parts of the probes of the PWR, the standby, the AWU and the watchdogs (docs/PRUZKUM-PERIFERII.md 7): phases behind resets, a log in the SRAM that outlives them, the LSI counted by TIM1.
//  - Every phase ends with a reset: its own, or that of a watchdog. What it measured stays in K->log and is printed by a later start, because behind a standby the programmer cannot talk to the
//    chip (docs/PROGRAMATOR.md). probe_pwr_a prints behind each phase, probe_pwr_b (LATE) only when all are done.
//  - A run begins only with a freshly written flash: its first start leaves a mark in the last page (the bench writes a whole image of 16 KB, so the mark is erased). A start of a run that is over
//    (minichlink -i restarts the chip) prints the log again; a start that finds the mark but no log (the power was off) stands still, so that the programmer always gets hold of the chip.
#ifndef PROBE_PWR_H
#define PROBE_PWR_H
#define PROBE_NAME "PWRPROBE"
/* a0 reaches the WWDG and the IWDG, a1 TIM2, a2 the SysTick */
#define SEQ_A0 0x40002c00u
#define SEQ_A0_LOW 0x40002800u
#define SEQ_A0_SIZE 0x700
#define SEQ_A2 0xe000f000u
#ifndef SEQ_MAX
#define SEQ_MAX 60
#endif
#define SEQ_INPLACE
#include "steps.h"

#define RAMFN __attribute__((section(".srodata"), noinline))
/* the registers at the first instruction behind the reset: startup_pwr.S */
struct cap { uint32_t pscr, rldr, statr, pwr[5], ww[3], cnt, rst, ctlr, cfgr0, zero; };
#define CAP ((volatile struct cap *)(KEEP_AT - 0x40))
#define NLOG ((int)((0x20000800u - KEEP_AT) / 4) - 16)
/* what outlives a reset. x: values of one phase for the next start */
struct keep { uint32_t magic, phase, done, n, x[12], log[]; };
#define K ((volatile struct keep *)KEEP_AT)
#define MAGIC 0x50575250u
#define OVER 0xffffu
#define STARTED (*(volatile uint16_t *)0x08003fc0)

// ------------------------------------------------------------------------------------------------ the log
/* A name is the address of its text in the flash, with a number behind it when the tag says so. The values of a name val.… are printed in decimal, the others in hex. */
#define TAG 0xa5000000u
#define TAGN 0xa6000000u
#define TAGE 0xa7000000u
static void put(uint32_t v) { if ((int)K->n < NLOG) K->log[K->n++] = v; }
__attribute__((unused)) static void put2(uint32_t a, uint32_t b) { put(a); put(b); }
__attribute__((unused)) static void nl(const char *s) { put(TAG | ((uint32_t)s & 0xffff)); }
__attribute__((unused)) static void nln(const char *s, int n) { put(TAGN | (uint32_t)(n & 0xff) << 16 | ((uint32_t)s & 0xffff)); }
static void flush(void) { for (uint32_t i = 0; i < 400000 && !DebugPrintfBufferFree(); i++) {} }
static void print_log(void) {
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

// ------------------------------------------------------------------------------------------------ phases
static void soft_reset(void) { flush(); NVIC->CFGR = 0xbeef0080; while (1) {} }
/* the IWDG as a guard, t in 100 ms at 128 kHz. The key 0xaaaa is needed: 0xcccc alone starts with the count 0xfff (probe_pwr_a2, iwdg.order) */
static void guard(int t) { IWDG->CTLR = 0x5555; IWDG->PSCR = 6; IWDG->RLDR = (uint32_t)t * 50; IWDG->CTLR = 0xaaaa; IWDG->CTLR = 0xcccc; }
__attribute__((unused)) static void feed(void) { IWDG->CTLR = 0xaaaa; }
enum { RETURNS = 0, IW = 2, WW = 4, SOFT = 1, ANY = 8, MUTE = 16 }; /* how a phase is to end: the flags of the reset >> 28; ANY: it may return as well; MUTE: a reset without a flag */
/* f(0) … f(times - 1), each behind its own reset; post(k) runs behind the reset that ended f(k); g: the guard in 100 ms, 0 none */
typedef struct { void (*f)(int); void (*post)(int); uint16_t times; uint8_t g, end; } phase_t;
static void clocks_on(void) {
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1; RCC->APB1PCENR |= RCC_APB1Periph_TIM2 | RCC_APB1Periph_PWR;
	RCC->APB2PCENR |= RCC_APB2Periph_TIM1 | RCC_APB2Periph_GPIOA | RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
}
static int locate(const phase_t *p, int n, int at, int *k) { int e = 0; while (e < n && at >= p[e].times) at -= p[e++].times; *k = at; return e; }
__attribute__((unused)) static void phases(const phase_t *p, int n) {
	int fresh_ = STARTED == 0xffff, k, e;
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
		if (got != (want & ~(uint32_t)ANY) && !((want & ANY) && got == 0)) put(TAGE | (K->done ? 1 : CAP->rst >> 24)); /* a reset nobody asked for: its flags; 1: none came */
		if (p[e].post) p[e].post(k);
		K->phase++; K->done = 1;
#ifndef LATE
		if (k == p[e].times - 1) { Delay_Ms(2); print_log(); K->n = 0; }
#endif
	}
	RCC->RSTSCKR = RCC_RMVF; RCC->RSTSCKR = 0;
	e = locate(p, n, (int)K->phase, &k);
	flush();
	if (e >= n) { K->phase = OVER; soft_reset(); }
#ifndef LATE
	Delay_Ms(2);
#endif
	if (k == 0) for (int i = 4; i < 12; i++) K->x[i] = 0; /* x[4] on is kept through the repetitions of a phase */
	for (int i = 0; i < 4; i++) K->x[i] = 0;
	K->done = 0;
	if (p[e].g) guard(p[e].g);
	p[e].f(k);
	K->done = 1;
	soft_reset();
}

// ------------------------------------------------------------------------------------------------ the LSI
/* TIM1 counts the rising edges of the LSI (TIM1_IREMAP, external clock TI1FP1) */
#define LC ((uint32_t)TIM1->CNT)
__attribute__((unused)) static void lsi_count(void) {
	AFIO->PCFR1 = 1u << 23;
	RCC->APB2PRSTR = RCC_TIM1RST; RCC->APB2PRSTR = 0;
	TIM1->ATRLR = 0xffff; TIM1->CHCTLR1 = 1; TIM1->SWEVGR = 1; TIM1->INTFR = 0; TIM1->SMCFGR = 5 << 4 | 7; TIM1->CTLR1 = 1;
}
__attribute__((unused)) static void lsi_on(void) { RCC->RSTSCKR |= RCC_LSION; while (!(RCC->RSTSCKR & RCC_LSIRDY)) {} lsi_count(); }
static inline uint32_t now(void) { return SysTick->CNT; }
static inline void cyc(uint32_t n) { uint32_t t = SysTick->CNT; while (SysTick->CNT - t < n) {} }
/* the next edge of the LSI; then `d` cycles */
__attribute__((unused)) RAMFN static uint32_t tick(uint32_t d) { uint32_t a = LC, b; while ((b = LC) == a) {} cyc(d); return b; }
__attribute__((unused)) static void ticks(uint32_t n) { uint32_t a = LC; while ((uint16_t)(LC - a) < n) {} }
#endif
