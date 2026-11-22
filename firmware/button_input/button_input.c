// Test firmware (ZADANI.md §13, M4): reads a button on PD3 and prints every change with printf.
// The board has a pull-up on PD3 and a button to GND, so the idle level is 1 and a press gives 0.
#include "ch32fun.h"
#include <stdio.h>

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( PD3, GPIO_CNF_IN_FLOATING ); // input mode: MODE = 00, no speed

	int last = funDigitalRead( PD3 );
	printf( "PD3=%d\n", last );
	while( 1 )
	{
		int now = funDigitalRead( PD3 );
		if( now != last )
		{
			last = now;
			printf( "PD3=%d\n", now );
		}
		Delay_Us( 100 );
	}
}
