// What the emulator needs beyond wake_sweep (docs/PROGRAMATOR.md): how late a request may come and still be served at a wake-up moment
// (the last length of sleep in front of each jump of the latency), sleeps that are not a plain wfi with a handler, which settings wake
// the core at all (the watchdog ends the sleeps nothing wakes), and the reset flags after the resets the firmware can cause.
#include "ch32fun.h"
#include <stdio.h>
extern uint32_t wp_seq(uint32_t, uint32_t), wfe_seq(uint32_t), soe_seq(uint32_t, volatile uint32_t *);
extern const char wp_handler[], soe_swi[], soe_tick[];

/* behind .bss, below the stack: survives the resets */
typedef struct { uint32_t magic, step, flags[8], wake[16]; } keep_t;
#define KEEP ((volatile keep_t *)0x20000300)
#define MAGIC 0x45444745u

static const char *const CLK[4] = { "48MHz", "24MHz", "8MHz", "3MHz" };
static void hz(int k) {
	RCC->CFGR0 &= ~RCC_SW; while (RCC->CFGR0 & RCC_SWS) {}
	FLASH->ACTLR = 1;
	RCC->CFGR0 = (RCC->CFGR0 & ~RCC_HPRE) | (k == 3 ? RCC_HPRE_DIV8 : k == 2 ? RCC_HPRE_DIV3 : RCC_HPRE_DIV1);
	if (!k) { RCC->CFGR0 |= RCC_SW_PLL; while ((RCC->CFGR0 & RCC_SWS) != 8) {} }
}
/* mstatus.MIE, the interrupt enabled in the PFIC, PFIC_SCTLR (8 = WFITOWFE, 16 = SEVONPEND), the sleep; PENDING: the request is there before the wfi,
   SysTick only comes after 20000 cycles */
#define PENDING 0
static const struct { uint8_t mie, irq, sctlr; uint16_t delta; } CASES[] = {
	{ 1, 1, 0, 5000 }, { 1, 1, 0, PENDING }, { 0, 1, 0, 5000 }, { 0, 1, 0, PENDING }, { 0, 1, 16, 5000 }, { 0, 1, 8, 5000 }, { 0, 1, 24, 5000 }, { 0, 1, 24, PENDING }, { 0, 1, 8, PENDING },
	{ 1, 0, 0, 5000 }, { 1, 0, 16, 5000 }, { 1, 0, 8, 5000 }, { 1, 0, 24, 5000 }, { 0, 0, 24, 5000 }, { 0, 0, 16, 5000 },
};
#define NCASES (sizeof(CASES) / sizeof(CASES[0]))
#define NEVER 0x7fffffffu
#define RESETS 7

static uint32_t lat(int how, uint32_t d) {
	if (how == 0) return wp_seq(d, 0);
	if (how == 2) return soe_seq(d, &PFIC->SCTLR);
	NVIC_DisableIRQ(SysTick_IRQn);
	PFIC->SCTLR = 24;                                          // WFE, a new pending interrupt is an event
	uint32_t v = wfe_seq(d);
	PFIC->SCTLR = 0;
	SysTick->SR = 0;
	NVIC_ClearPendingIRQ(SysTick_IRQn);
	NVIC_EnableIRQ(SysTick_IRQn);
	return v;
}
/* the last delta that is served with the moment `lo` is served with, and its latency */
static void edge(const char *name, int how, int k, uint32_t step) {
	printf("edge %s %s:", name, CLK[k]);
	uint32_t from = 200 / (k + 1), out[3][4];
	hz(k);
	for (int e = 0; e < 3; e++) {
		uint32_t lo = from, hi = lo, sum = lo + lat(how, lo);
		do hi += step; while (hi + lat(how, hi) < sum + step / 4);
		uint32_t next = hi + lat(how, hi);
		while (hi - lo > 1) {
			uint32_t m = (lo + hi) / 2;
			if (m + lat(how, m) < sum + step / 4) lo = m; else hi = m;
		}
		out[e][0] = lo; out[e][1] = lat(how, lo); out[e][2] = lat(how, hi); out[e][3] = next - sum;
		from = hi;
	}
	hz(0);
	for (int e = 0; e < 3; e++) printf(" last=%lu latency=%lu next=%lu grid=%lu;", out[e][0], out[e][1], out[e][2], out[e][3]);
	printf("\n");
}

void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->SR = 0; }

static void watchdog(uint32_t reload) {
	RCC->RSTSCKR |= RCC_LSION;
	while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	IWDG->CTLR = 0x5555; IWDG->PSCR = 2; IWDG->RLDR = reload; IWDG->CTLR = 0xAAAA; IWDG->CTLR = 0xCCCC;
}

/* one boot per case: a sleep nothing wakes ends with the watchdog (about 50 ms) */
static void wake_case(uint32_t i) {
	KEEP->wake[i] = NEVER;
	SystemInit();
	SysTick->CTLR = 5;
	Delay_Ms(2);
	watchdog(400);
	if (CASES[i].irq) NVIC_EnableIRQ(SysTick_IRQn);
	PFIC->SCTLR = CASES[i].sctlr;
	if (CASES[i].mie) __enable_irq(); else __disable_irq();
	if (CASES[i].delta == PENDING) PFIC->IPSR[0] = 1u << SysTick_IRQn;
	uint32_t v = wfe_seq(CASES[i].delta == PENDING ? 20000 : CASES[i].delta);
	KEEP->wake[i] = v;
	PFIC->SCTLR = 0;
	NVIC_SystemReset();
}

static void resets(void) {
	uint32_t s = KEEP->step++;
	if (s < RESETS) KEEP->flags[s] = RCC->RSTSCKR;
	switch (s) {
	case 0: RCC->RSTSCKR |= RCC_RMVF; /* fallthrough */        // flags clear -> software reset
	case 1: NVIC_SystemReset(); break;                         // SFTRSTF set -> software reset
	case 2: case 3:                                            // SFTRSTF set -> IWDG reset; IWDGRSTF set -> IWDG reset
		watchdog(20);
		while (1) {}
	case 4:                                                    // flags clear -> WWDG reset
		RCC->RSTSCKR |= RCC_RMVF;
		RCC->APB1PCENR |= RCC_APB1Periph_WWDG;
		WWDG->CTLR = 0xC0;
		while (1) {}
	case 5: NVIC_SystemReset(); break;                         // WWDGRSTF set -> software reset
	case 6: NVIC_SystemReset(); break;                         // on to the cases
	default: if (s >= RESETS && s < RESETS + NCASES) wake_case(s - RESETS);
	}
}

int main() {
	if (KEEP->magic != MAGIC || KEEP->step > RESETS + NCASES) { KEEP->magic = MAGIC; KEEP->step = 0; }
	resets();
	SystemInit(); Delay_Ms(50);
	printf("flags: start=%08lx clear+sw=%08lx sw=%08lx iwdg=%08lx iwdg=%08lx clear+wwdg=%08lx sw=%08lx\n", KEEP->flags[0], KEEP->flags[1], KEEP->flags[2], KEEP->flags[3], KEEP->flags[4], KEEP->flags[5], KEEP->flags[6]);
	for (uint32_t i = 0; i < NCASES; i++) {
		printf("wake MIE=%d IRQ=%d WFE=%d SEVONPEND=%d sleep=%d:", CASES[i].mie, CASES[i].irq, (CASES[i].sctlr >> 3) & 1, CASES[i].sctlr >> 4, CASES[i].delta);
		if (KEEP->wake[i] == NEVER) printf(" never\n"); else printf(" %ld\n", (int32_t)KEEP->wake[i]);
	}
	SysTick->CTLR = 5;
	NVIC->VTFIDR[0] = SysTick_IRQn; NVIC->VTFADDR[0] = (uint32_t)wp_handler | 1;
	NVIC_EnableIRQ(SysTick_IRQn);
	edge("wfi", 0, 0, 400); edge("wfi", 0, 1, 200); edge("wfi", 0, 2, 60); edge("wfi", 0, 3, 24);
	NVIC->VTFADDR[0] = 0;
	edge("wfe", 1, 0, 400); edge("wfe", 1, 2, 60);
	NVIC->VTFADDR[0] = (uint32_t)soe_tick | 1;
	NVIC->VTFIDR[1] = Software_IRQn; NVIC->VTFADDR[1] = (uint32_t)soe_swi | 1;
	NVIC_EnableIRQ(Software_IRQn);
	edge("sleeponexit", 2, 0, 400);
	printf("edge done\n");
	while (1) {}
}
