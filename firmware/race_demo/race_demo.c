// race_demo: a DELIBERATE race (ZADANI.md §13). The main loop increments `shared` non-atomically (load, a few instructions,
// store); the EXTI handler also adds 1. An interrupt that falls between the load and the store of the main loop loses an
// update. The interrupts come from a generator at fixed times in NANOSECONDS (board `docs/boards/race_demo.json`), the loop
// runs in CYCLES: where in the loop the interrupt lands depends on the real HCLK of the chip, i.e. on the seed of the variations
// (profile standalone, HSI deviation): the failure shows for some seeds only and is exactly repeatable with the same seed.
#include "../multi/multi.h"

#define ITERATIONS 4000

volatile uint32_t shared;
volatile uint32_t isr_n;
volatile uint32_t main_n;
volatile uint32_t g_done;
volatile uint32_t g_lost;   // updates lost to the race

void EXTI7_0_IRQHandler( void ) INTERRUPT_DECORATOR;
void EXTI7_0_IRQHandler( void )
{
	EXTI->INTFR = EXTI_Line3;
	shared = shared + 1;
	isr_n++;
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
	funPinMode( PD3, GPIO_CFGLR_IN_FLOAT );
	AFIO->EXTICR = AFIO_EXTICR_EXTI3_PD;
	EXTI->RTENR = EXTI_RTENR_TR3;
	EXTI->INTENR = EXTI_INTENR_MR3;
	NVIC_EnableIRQ( EXTI7_0_IRQn );

	for ( uint32_t i = 0; i < ITERATIONS; i++ )
	{
		uint32_t t = shared;                // an interrupt between this load and the store loses an update (a window of a few cycles) ...
		shared = t + 1;
		main_n++;
		asm volatile( "nop\n nop\n nop\n nop\n nop\n nop\n nop\n nop\n nop\n nop\n" ); // ... the rest of the loop is long, so most interrupts miss it
	}
	g_lost = main_n + isr_n - shared;
	g_done = 1;
	say( "race_demo: main %lu, isr %lu, shared %lu -> %s\n", main_n, isr_n, shared, g_lost ? "LOST UPDATES" : "ok" );
	for (;;) __WFI();
}
