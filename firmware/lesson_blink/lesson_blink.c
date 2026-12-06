// Firmware of lesson 1 (apps/desktop/lessons/01-blink-and-printf): an LED on PD6 blinks and every change is printed.
// printf goes through the debug mailbox of the chip (FUNCONF_USE_DEBUGPRINTF); the emulator plays the part of the programmer that reads it.
#include "ch32fun.h"
#include <stdio.h>

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( PD6, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );

	printf( "Hello from the CH32V003!\n" );
	int blinks = 0;
	while( 1 )
	{
		funDigitalWrite( PD6, FUN_HIGH );
		printf( "LED on, blink %d\n", blinks );
		Delay_Ms( 100 );
		funDigitalWrite( PD6, FUN_LOW );
		printf( "LED off\n" );
		Delay_Ms( 100 );
		blinks++;
	}
}
