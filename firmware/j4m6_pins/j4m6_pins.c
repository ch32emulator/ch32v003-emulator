// Shared pins of the CH32V003J4M6 (SOP8, ZADANI.md §5.13.3, M20): PD1, PD4 and PD5 are bonded to pin 8 of the package.
//   CONFLICT = 0: pin 8 is an input with a button, read through PD4 and PD5 (both see the same level); the LED is on PC4 (pin 7).
//   CONFLICT = 1: PD4 blinks and PD5 is a second output that stays high: the two outputs are short-circuited inside the package. On a
//                 CH32V003F4P6 (TSSOP20) the same program works, there the two GPIO have pins of their own.
#include "ch32fun.h"
#include <stdio.h>

#ifndef CONFLICT
#define CONFLICT 0
#endif

int main()
{
	SystemInit();
	funGpioInitAll();
#if CONFLICT
	funPinMode( PD5, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );
	funDigitalWrite( PD5, FUN_HIGH );
	funPinMode( PD4, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );
	printf( "PD4 blinks\n" );
	while( 1 )
	{
		funDigitalWrite( PD4, FUN_HIGH );
		Delay_Ms( 5 );
		funDigitalWrite( PD4, FUN_LOW );
		Delay_Ms( 5 );
	}
#else
	funPinMode( PC4, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );
	funPinMode( PD4, GPIO_CNF_IN_FLOATING );
	funPinMode( PD5, GPIO_CNF_IN_FLOATING );
	int last = -1;
	while( 1 )
	{
		int now = funDigitalRead( PD4 );
		if( now != last )
		{
			last = now;
			printf( "pin 8: PD4=%d PD5=%d\n", now, funDigitalRead( PD5 ) );
		}
		funDigitalWrite( PC4, FUN_HIGH );
		Delay_Ms( 5 );
		funDigitalWrite( PC4, FUN_LOW );
		Delay_Ms( 5 );
	}
#endif
}
