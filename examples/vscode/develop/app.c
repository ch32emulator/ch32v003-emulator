// The start of a project of your own: an LED on PD4 blinks, the button on PD3 changes how fast.
// Change something, press F5: the project is built, the emulator is started (or gets the new build) and the debugger stops at main().
#include "ch32fun.h"
#include "button.h"
#include <stdio.h>

#define LED_PIN PD4

static const uint16_t periods_ms[] = { 500, 200, 50 };
static uint32_t speed;

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( LED_PIN, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );
	button_init();
	printf( "ready: press the button\n" );

	uint32_t since_ms = 0;
	int led = 0;
	while( 1 )
	{
		Delay_Ms( 1 );
		if( button_pressed() )
		{
			speed = ( speed + 1 ) % ( sizeof( periods_ms ) / sizeof( periods_ms[0] ) );
			printf( "blinking every %u ms\n", periods_ms[speed] );
		}
		if( ++since_ms >= periods_ms[speed] )
		{
			since_ms = 0;
			led = !led;
			funDigitalWrite( LED_PIN, led );
		}
	}
}
