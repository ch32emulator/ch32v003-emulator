// pin_pulser (ZADANI.md §13, M14): drives PD2 as a "button": low, then every 20 ms a pulse of 2 ms to high and back (the falling edge wakes a chip in standby, `standby_btn`).
// Global: `g_pulses` (pulses made).
#include "multi.h"

volatile uint32_t g_pulses;

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD;
	funPinMode( PD2, GPIO_CFGLR_OUT_10Mhz_PP );
	funDigitalWrite( PD2, FUN_HIGH ); // idle high like a button with a pull-up
	for ( ;; )
	{
		Delay_Ms( 20 );
		funDigitalWrite( PD2, FUN_LOW ); // press (the falling edge)
		Delay_Ms( 2 );
		funDigitalWrite( PD2, FUN_HIGH ); // release
		g_pulses++;
	}
}
