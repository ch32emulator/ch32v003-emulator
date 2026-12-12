// wake_window: where exactly an interrupt hangs the core that falls asleep. Like wake_race, but the request and the wfi are a known number
// of cycles apart. One line per variant, one character per position (1 HCLK cycle apart); `wfi=` is the cycle in which the wfi starts and
// `from=` the first position, both counted from the same read of SysTick.
// `cycles`: from the read of SysTick to the instruction behind the wfi (0: hung).
//   0  no sleep      .  woken after a sleep      L  woken only by the second interrupt (TIM2, 5000 cycles)
//   R  hung, the interrupt was served before the sleep      N  hung with the interrupt still pending
// The results stay in the RAM over a reset (see wake_race); begins with 3 s without any sleep.
#include "ch32fun.h"
#include <stdio.h>

extern uint32_t win_wfi(uint32_t, uint32_t), win_mark(uint32_t, uint32_t), win_soe(uint32_t, uint32_t);

#define POSITIONS 56
#define REPEAT 3
#define MAGIC 0x57494e34
#define SERVED (*(volatile uint32_t *)0x200002F0)
enum { SLEEP_WFI, SLEEP_WFE, SLEEP_EXIT };

// name, HCLK (0: 48 MHz PLL, 1: 24 MHz, 2: 8 MHz HSI), the sleep, MIE, the SysTick interrupt enabled in the PFIC, TIM2 as the second interrupt
static const struct { const char *name; uint8_t clk, sleep, mie, irq, backup; } V[] = {
	{ "wfi MIE=1               ", 0, SLEEP_WFI, 1, 1, 0 },
	{ "wfi MIE=1 24MHz         ", 1, SLEEP_WFI, 1, 1, 0 },
	{ "wfi MIE=1 8MHz          ", 2, SLEEP_WFI, 1, 1, 0 },
	{ "wfi MIE=1 IRQ=0 backup  ", 0, SLEEP_WFI, 1, 0, 1 },
	{ "WFE MIE=1               ", 0, SLEEP_WFE, 1, 1, 0 },
	{ "WFE MIE=1 backup        ", 0, SLEEP_WFE, 1, 1, 1 },
	{ "WFE MIE=0               ", 0, SLEEP_WFE, 0, 1, 0 },
	{ "WFE MIE=0 backup        ", 0, SLEEP_WFE, 0, 1, 1 },
	{ "WFE MIE=0 IRQ=0 backup  ", 0, SLEEP_WFE, 0, 0, 1 },
	{ "sleeponexit             ", 0, SLEEP_EXIT, 1, 1, 0 },
	{ "sleeponexit backup      ", 0, SLEEP_EXIT, 1, 1, 1 },
};
#define NV (sizeof(V) / sizeof(V[0]))

typedef struct {
	uint32_t magic, variant, position, round, running, debugger;
	uint8_t mark[NV], result[NV][POSITIONS + 1];
	uint16_t cycles[2][POSITIONS]; // of the first two variants
} keep_t;
#define KEEP ((volatile keep_t *)0x20000300) // above .bss, below the stack

static void clock(int k)
{
	RCC->CFGR0 &= ~RCC_SW; while (RCC->CFGR0 & RCC_SWS) {}
	RCC->CFGR0 = (RCC->CFGR0 & ~RCC_HPRE) | (k == 2 ? RCC_HPRE_DIV3 : RCC_HPRE_DIV1);
	if (!k) { RCC->CFGR0 |= RCC_SW_PLL; while ((RCC->CFGR0 & RCC_SWS) != 8) {} }
}

static uint32_t run(uint32_t v, uint32_t delta, uint32_t (*f)(uint32_t, uint32_t))
{
	SERVED = 0;
	NVIC->SCTLR = 8 | 32; __asm__ volatile("wfi"); // SETEVENT + WFE: no event is left from the last try
	NVIC->SCTLR = f == win_mark ? 0 : V[v].sleep == SLEEP_WFE ? 24 : V[v].sleep == SLEEP_EXIT ? 2 : 0; // WFITOWFE | SEVONPEND, SLEEPONEXIT
	TIM2->CTLR1 = 0; TIM2->CNT = 0; TIM2->INTFR = 0; TIM2->ATRLR = 5000;
	if (V[v].irq) NVIC_EnableIRQ(SysTick_IRQn); else NVIC_DisableIRQ(SysTick_IRQn);
	if (V[v].backup && f != win_mark) TIM2->CTLR1 = TIM_CEN;
	if (!V[v].mie) __disable_irq();
	uint32_t d = f(delta, 7); // STE | STIE | STCLK
	TIM2->CTLR1 = 0;
	NVIC->SCTLR = 0;
	SysTick->SR = 0; TIM2->INTFR = 0;
	NVIC_ClearPendingIRQ(SysTick_IRQn); NVIC_ClearPendingIRQ(TIM2_IRQn);
	__enable_irq();
	return d;
}

int main()
{
	SystemInit();
	if (KEEP->magic != MAGIC)
	{
		Delay_Ms(3000);
		for (uint32_t i = 0; i < sizeof(keep_t) / 4 + 1; i++) ((volatile uint32_t *)KEEP)[i] = 0;
		KEEP->magic = MAGIC;
		KEEP->debugger = DidDebuggerAttach();
	}
	else if (KEEP->running) // the watchdog: this position hung
	{
		KEEP->result[KEEP->variant][KEEP->position] = SERVED ? 'R' : 'N';
		KEEP->round = REPEAT;
	}
	KEEP->running = 0;
	if (KEEP->variant < NV)
	{
		RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
		TIM2->SWEVGR = TIM_UG; TIM2->INTFR = 0; TIM2->DMAINTENR = TIM_UIE;
		SysTick->CTLR = 5;
		NVIC_EnableIRQ(TIM2_IRQn); NVIC_EnableIRQ(Software_IRQn);
		RCC->RSTSCKR |= RCC_LSION;
		while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
		IWDG->CTLR = 0x5555; IWDG->PSCR = 1; IWDG->RLDR = 400; IWDG->CTLR = 0xAAAA; IWDG->CTLR = 0xCCCC;
		for (; KEEP->variant < NV; KEEP->variant++, KEEP->position = 0)
		{
			uint32_t v = KEEP->variant;
			clock(V[v].clk);
			for (int i = 0; i < 2; i++) KEEP->mark[v] = run(v, 10000, win_mark);
			for (; KEEP->position < POSITIONS; KEEP->position++, KEEP->round = 0)
				for (; KEEP->round < REPEAT; KEEP->round++)
				{
					uint32_t delta = KEEP->mark[v] - 24 + KEEP->position;
					IWDG->CTLR = 0xAAAA;
					KEEP->running = 1;
					uint32_t d = run(v, delta, V[v].sleep == SLEEP_EXIT ? win_soe : win_wfi);
					KEEP->running = 0;
					volatile uint8_t *r = &KEEP->result[v][KEEP->position];
					if (v < 2) KEEP->cycles[v][KEEP->position] = d;
					uint8_t c = d > 4500 ? 'L' : d > 300 ? '.' : '0';
					*r = !*r || *r == c ? c : '?';
				}
		}
		NVIC_SystemReset(); // prints without the watchdog
	}
	for (;;)
	{
		printf("debugger=%ld\n", KEEP->debugger);
		for (uint32_t v = 0; v < NV; v++)
		{
			printf("%s wfi=%d from=%d ", V[v].name, KEEP->mark[v], KEEP->mark[v] - 24);
			for (int p = 0; p < POSITIONS; p++) printf("%c", KEEP->result[v][p]);
			printf("\n");
		}
		for (int v = 0; v < 2; v++)
		{
			printf("cycles %s", V[v].name);
			for (int p = 0; p < POSITIONS; p++) printf(" %d", KEEP->cycles[v][p]);
			printf("\n");
		}
		Delay_Ms(2000);
	}
}
