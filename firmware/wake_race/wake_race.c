// wake_race: one interrupt comes at every position (1 HCLK cycle apart) around the moment when the core falls asleep. Every position is
// tried 4 times; the IWDG (about 25 ms) rescues a core that never wakes up and the next boot goes on with the next position.
// The exact position against the wfi: ../wake_window. Output, one line per variant, one character per position:
//   .  woken by the interrupt      L  woken only by a second interrupt (variant "backup": TIM2 every 5000 cycles)
//   R  hung, the interrupt was served before the sleep (the usual race of `check; wfi`)      N  hung with the interrupt still pending
// The results stay in the RAM over a reset: `minichlink -T` after a run without the programmer (power on, wait 15 s) only prints what was
// measured. `debugger=` tells whether the debug module was active when the measurement began. A new run needs the power to be cut.
// Begins with 3 s without any sleep so that the programmer can always connect.
#include "ch32fun.h"
#include <stdio.h>

#define POSITIONS 64
#define REPEAT 4
#define MAGIC 0x52414345

typedef struct {
	uint32_t magic, variant, position, round, running, served, before, debugger;
	uint8_t result[6][POSITIONS + 1];
} keep_t;
#define KEEP ((volatile keep_t *)0x20000480) // above .bss, below the stack; survives the reset by the watchdog

void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->SR = 0; SysTick->CMP = 0x7fffffff; KEEP->served++; }
void TIM2_IRQHandler(void) __attribute__((interrupt));
void TIM2_IRQHandler(void) { TIM2->INTFR = 0; KEEP->served++; }

#define SEVONPEND (1 << 4)
#define WFITOWFE (1 << 3)

static const struct { const char *name; uint8_t tim2, sctlr, mie, backup; } variants[6] = {
	{ "SysTick wfi MIE=1          ", 0, 0, 1, 0 },
	{ "SysTick WFE+SEVONPEND MIE=1", 0, SEVONPEND | WFITOWFE, 1, 0 },
	{ "SysTick WFE+SEVONPEND MIE=0", 0, SEVONPEND | WFITOWFE, 0, 0 },
	{ "TIM2    wfi MIE=1          ", 1, 0, 1, 0 },
	{ "TIM2    WFE+SEVONPEND MIE=0", 1, SEVONPEND | WFITOWFE, 0, 0 },
	{ "SysTick wfi MIE=1, backup  ", 0, 0, 1, 1 },
};

static void watchdog(void)
{
	RCC->RSTSCKR |= RCC_LSION;
	while (!(RCC->RSTSCKR & RCC_LSIRDY)) {}
	IWDG->CTLR = 0x5555; IWDG->PSCR = 1; IWDG->RLDR = 400; IWDG->CTLR = 0xAAAA; IWDG->CTLR = 0xCCCC;
}

// `delay` cycles from the start of the timer to the interrupt; the same code for every variant so that the positions compare
__attribute__((noinline)) static uint32_t one(uint32_t v, uint32_t delay)
{
	uint32_t until = KEEP->served + 1;
	KEEP->before = KEEP->served;
	NVIC->SCTLR = variants[v].sctlr;
	TIM2->CTLR1 = 0; TIM2->CNT = 0; TIM2->INTFR = 0;
	TIM2->ATRLR = variants[v].backup ? 5000 : delay;
	uint32_t t = SysTick->CNT;
	if (!variants[v].tim2) SysTick->CMP = t + delay;
	if (variants[v].tim2 || variants[v].backup) TIM2->CTLR1 = variants[v].backup ? TIM_CEN : TIM_CEN | TIM_OPM;
	if (!variants[v].mie) __disable_irq();
	while (KEEP->served < until)
	{
		__asm__ volatile("wfi");
		if (!variants[v].mie) { __enable_irq(); __asm__ volatile("nop;nop"); __disable_irq(); }
	}
	__enable_irq();
	uint32_t d = SysTick->CNT - t;
	TIM2->CTLR1 = 0;
	return d;
}

int main()
{
	SystemInit();
	if (KEEP->magic != MAGIC)
	{
		Delay_Ms(3000);
		for (uint32_t i = 0; i < sizeof(keep_t) / 4; i++) ((volatile uint32_t *)KEEP)[i] = 0;
		KEEP->magic = MAGIC;
		KEEP->debugger = DidDebuggerAttach();
	}
	else if (KEEP->running) // the watchdog: this position hung
	{
		KEEP->result[KEEP->variant][KEEP->position] = KEEP->served == KEEP->before ? 'N' : 'R';
		KEEP->round = REPEAT;
	}
	KEEP->running = 0;
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	TIM2->SWEVGR = TIM_UG; TIM2->INTFR = 0; TIM2->DMAINTENR = TIM_UIE;
	SysTick->CMP = 0x7fffffff; SysTick->SR = 0; SysTick->CTLR = 7;
	NVIC_EnableIRQ(SysTick_IRQn); NVIC_EnableIRQ(TIM2_IRQn);
	if (KEEP->variant < 6) watchdog();
	for (; KEEP->variant < 6; KEEP->variant++, KEEP->position = 0)
		for (; KEEP->position < POSITIONS; KEEP->position++, KEEP->round = 0)
			for (; KEEP->round < REPEAT; KEEP->round++)
			{
				IWDG->CTLR = 0xAAAA;
				KEEP->running = 1;
				uint32_t d = one(KEEP->variant, 24 + KEEP->position);
				KEEP->running = 0;
				volatile uint8_t *r = &KEEP->result[KEEP->variant][KEEP->position];
				if (d > 4900) *r = 'L';
				else if (!*r) *r = '.';
				Delay_Us(200); // the backup interrupt is over before the next try
			}
	if (KEEP->running == 0 && KEEP->magic == MAGIC && KEEP->round != 0xff) { KEEP->round = 0xff; NVIC_SystemReset(); } // without the watchdog
	for (;;)
	{
		printf("debugger=%ld\n", KEEP->debugger);
		for (int v = 0; v < 6; v++)
		{
			printf("%s ", variants[v].name);
			for (int p = 0; p < POSITIONS; p++) printf("%c", KEEP->result[v][p]);
			printf("\n");
		}
		Delay_Ms(2000);
	}
}
