// An LED on PD6 blinks and every change is printed.
// Try: a breakpoint in blink_once(), Step Into, and `blinks` and `last` in the Variables and Watch panels.
#include "ch32fun.h"
#include <stdio.h>

typedef struct
{
	uint32_t number;
	uint32_t started; // SysTick at the start of the blink
} blink_t;

volatile uint32_t blinks;
blink_t last;

static void blink_once( int ms )
{
	last.number = blinks;
	last.started = SysTick->CNT;
	funDigitalWrite( PD6, FUN_HIGH );
	Delay_Ms( ms );
	funDigitalWrite( PD6, FUN_LOW );
	Delay_Ms( ms );
}

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( PD6, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );

	while( 1 )
	{
		blink_once( 100 );
		blinks++;
		printf( "blink %lu\n", blinks );
	}
}
