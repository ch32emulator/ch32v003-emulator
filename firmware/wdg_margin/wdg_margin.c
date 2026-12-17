// wdg_margin (ZADANI.md §6.9, §13, M14): a firmware whose watchdog feeding has almost no margin. The IWDG times out after 100 ms of the nominal LSI
// (RLDR = 3199, divider 4: 3200 · 4 / 128 kHz); the main loop waits 99 ms with `Delay_Ms` (timed by the HSI through SysTick) and feeds it. With a nominal HSI the
// feeding is 1 ms early; an HSI that is slower by more than 1 % (the variation mode draws −1.2 … +1.6 %, A-028), or an LSI that is faster than nominal (drawn from 100 to
// 150 kHz), makes the loop too slow for the watchdog. `emu run --profile standalone --seeds 1..100 --expect nowatchdogreset` finds exactly those seeds. Globals: `g_loops` (completed loops since the last reset).
#include "ch32fun.h"

volatile uint32_t g_loops;

int main()
{
	SystemInit();
	// IWDG: key 0x5555 opens PSCR and RLDR (divider 4, reload 3199), 0xAAAA loads RLDR (0xCCCC alone would begin with 4096 counts, docs/PWR.md), 0xCCCC starts it (TRM 4.3)
	IWDG->CTLR = 0x5555;
	IWDG->PSCR = 0;
	IWDG->CTLR = 0x5555;
	IWDG->RLDR = 3199;
	IWDG->CTLR = 0xAAAA;
	IWDG->CTLR = 0xCCCC;
	for ( ;; )
	{
		Delay_Ms( 99 );
		IWDG->CTLR = 0xAAAA;
		g_loops++;
	}
}
