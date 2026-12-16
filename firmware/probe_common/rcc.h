// Shared parts of the probes of the RCC, the SysTick and the MCO (docs/PRUZKUM-PERIFERII.md 5): phases behind resets, the guard of the cases that may stop the clock, HCLK against the LSI.
#ifndef PROBE_RCC_H
#define PROBE_RCC_H
#define PROBE_NAME "RCCPROBE"
/* a0 reaches the RCC, a1 TIM2, a2 the SysTick */
#define SEQ_A0 RCC_BASE
#define SEQ_A2 0xe000f000u
#define SEQ_MAX 120
#define SEQ_INPLACE
#include "steps.h"

#define R32(a) (*(volatile uint32_t *)(a))
#define RAMFN __attribute__((section(".srodata"), noinline))
static void SP(void) { C(' '); }
static void HS(uint32_t v) { H(v); C(' '); }
static void DS(uint32_t v) { D((int)v); C(' '); }

/* the registers at the first instruction behind the reset: startup_rcc.S */
struct cap { uint32_t rcc[10], stk[4], exten, actlr; };
#define CAP ((volatile struct cap *)0x20000740)
/* what outlives a reset */
struct keep { uint32_t magic, phase, done, n, out[28]; };
#define K ((volatile struct keep *)0x20000780)
#define MAGIC 0x52434350u
static void put(uint32_t v) { if (K->n < 28) K->out[K->n++] = v; }

#define TRIM(n) ((uint32_t)(n) << 3)
#define CTLR0 0x81u                    /* HSI on, HSITRIM 16 */
#define CAL 0xff00u                    /* HSICAL belongs to the chip */
#define RDYS (RCC_PLLRDY | RCC_HSERDY | RCC_HSIRDY)
#define SW(n) ((uint32_t)(n))
#define SWS() ((RCC->CFGR0 >> 2) & 3)
#define DIV(n) ((uint32_t)(n) << 4)    /* the code of HPRE */

/* The programmer has to fetch the last characters before a reset and before another HCLK. */
static void flush(void) { for (uint32_t i = 0; i < 400000 && !DebugPrintfBufferFree(); i++) {} }
/* SYSCLK = PLL from the HSI, HCLK 48 MHz (or 24 with d = 1, the same divider 2 for codes 1 and 8) */
static void to_pll(int d) {
	RCC->CTLR = CTLR0 | RCC_PLLON;
	while (!(RCC->CTLR & RCC_PLLRDY)) {}
	RCC->CFGR0 = DIV(d) | SW(2);
	while (SWS() != 2) {}
}
/* SYSCLK = HSI, HCLK 24 MHz, PLL off */
static void to_hsi(void) {
	RCC->CFGR0 = 0;
	while (SWS() != 0) {}
	RCC->CTLR = CTLR0;
}

static void soft_reset(void) { flush(); NVIC->CFGR = 0xbeef0080; while (1) {} }
/* IWDG, t in ms at 128 kHz: it runs until the next reset */
static void guard(int t) { IWDG->CTLR = 0x5555; IWDG->PSCR = 6; IWDG->RLDR = (uint32_t)t / 2; IWDG->CTLR = 0xcccc; }
static void feed(void) { IWDG->CTLR = 0xaaaa; }
/* The case in phase p leaves its values in K->out and ends with a reset: its own (done) or that of the watchdog, when the clock stopped. The next phase prints them. */
static void arm(int p) { K->n = 0; K->done = 0; K->phase = (uint32_t)p + 1; K->magic = MAGIC; }
static void over(void) { flush(); K->done = 1; soft_reset(); }
/* run or stop, the values in hex */
static void report(const char *name) {
	if (name == 0) return;
	id(name); S(K->done ? "run " : CAP->rcc[9] & 0x20000000 ? "stop " : "? ");
	for (uint32_t i = 0; i < K->n && i < 28; i++) HS(K->out[i]);
	E();
}
/* A function of a phase: `name` is printed by the next phase (0: the phase prints itself). ms: the guard, 0 none. */
typedef struct { const char *name; fn_t f; uint16_t ms; } phase_t;
static void phases(const phase_t *p, int n) {
	int at = K->magic == MAGIC ? (int)K->phase : 0;
	K->magic = 0;
	if (at == 0) {
		for (volatile uint32_t i = 0; i < 600000; i++) {} /* about 3 s at 8 MHz: the programmer gets hold of the chip (docs/PROGRAMATOR.md) */
		probe_start();
	} else {
		SystemInit();
		RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
		RCC->APB2PCENR |= RCC_APB2Periph_TIM1 | RCC_APB2Periph_GPIOA | RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
		Delay_Ms(K->done ? 2 : 400); /* the programmer loses its way while the clock stands */
		if (!K->done) { C('\n'); E(); flush(); Delay_Ms(200); }
		if (p[at - 1].name) report(p[at - 1].name); else if (!K->done) { id("stop"); DS(K->phase); HS(CAP->rcc[9]); E(); }
	}
	RCC->RSTSCKR = RCC_RMVF;
	RCC->RSTSCKR = 0;
	if (at >= n) return;
	flush(); Delay_Ms(20); /* a clock that stops now makes the programmer read the last characters again and again */
	arm(at);
	if (p[at].ms) guard(p[at].ms);
	p[at].f();
	over();
}

// ------------------------------------------------------------------------------------------------ HCLK against the LSI
/* TIM1 CH1 captures each 8th edge of the LSI. The other channels and the period of TIM1 may serve something else. */
static void lsi_on(void) {
	RCC->RSTSCKR |= RCC_LSION;
	while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	AFIO->PCFR1 |= 1u << 23;
	TIM1->CHCTLR1 = (TIM1->CHCTLR1 & 0xff00) | 1 | 3 << 2;
	TIM1->CCER |= 1;
	TIM1->CTLR1 |= 1;
}
static int lsi_edge(void) {
	for (uint32_t w = 0; w < 200000; w++) if (TIM1->INTFR & 2) { TIM1->INTFR = (uint16_t)~2; return 1; }
	return 0;
}
/* cycles of HCLK in 8 n periods of the LSI, 0: no edge */
static uint32_t lsi_cyc(int n) {
	if (!lsi_edge() || !lsi_edge()) return 0;
	uint32_t t = SysTick->CNT;
	while (n--) if (!lsi_edge()) return 0;
	return SysTick->CNT - t;
}
/* HCLK in tenths of 24 MHz, seen by the LSI: `ref` cycles at 24 MHz */
static uint32_t ref_;
static void ref_now(void) { ref_ = lsi_cyc(16); }
static uint32_t rel(void) { uint32_t c_ = lsi_cyc(16); return (c_ * 10 + ref_ / 2) / ref_; }

// ------------------------------------------------------------------------------------------------ times
/* cycles of HCLK until (*a & m) == v behind the write w to *b, at most max; about 8 cycles fine */
RAMFN static uint32_t until(volatile uint32_t *b, uint32_t w, volatile uint32_t *a, uint32_t m, uint32_t v, uint32_t max) {
	volatile uint32_t *cnt = &SysTick->CNT;
	uint32_t t = *cnt, d;
	*b = w;
	do { d = *cnt - t; } while ((*a & m) != v && d < max);
	return (*a & m) == v ? d : ~0u;
}
/* first, smallest, median, largest of n */
static uint32_t ts_[32];
static void stat(int n) {
	uint32_t first = ts_[0];
	for (int i = 1; i < n; i++) for (int k = i; k > 0 && ts_[k] < ts_[k - 1]; k--) { uint32_t x = ts_[k]; ts_[k] = ts_[k - 1]; ts_[k - 1] = x; }
	DS(first); DS(ts_[0]); DS(ts_[n / 2]); DS(ts_[n - 1]);
}
/* every change of (PLLRDY, HSERDY, HSIRDY, SWS) within `len` cycles: the state p h i s as a hex word and the time of the change in 64 cycles */
RAMFN static void watch(uint32_t len) {
	uint32_t t = SysTick->CNT, last = ~0u, d;
	do {
		uint32_t c_ = RCC->CTLR, f = RCC->CFGR0;
		d = SysTick->CNT - t;
		uint32_t s = (c_ >> 25 & 1) << 12 | (c_ >> 17 & 1) << 8 | (c_ >> 1 & 1) << 4 | (f >> 2 & 3);
		if (s != last) { if (K->n < 28) { K->out[K->n++] = s; K->out[K->n++] = d >> 6; } last = s; }
	} while (d < len);
}
#endif
