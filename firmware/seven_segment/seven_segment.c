// seven_segment: a counter on a seven-segment display with a common cathode. The segments a to g are on PC7 to PC1 and the decimal point on PC0,
// each through a resistor. One source, two programs (../build.sh):
//   DIGITS 1  one digit, its common cathode is on the ground: 0 to 9, twice a second
//   DIGITS 4  four digits that share the segments. Their cathodes are on PD2 to PD5, and the program lights one digit after another so fast that the
//             eye sees all of them. (On a real board a pin does not take the current of eight segments: a transistor goes between the pin and the digit.)
#include "ch32fun.h"
#include <stdio.h>

#ifndef DIGITS
#define DIGITS 1
#endif

// bit 7 is segment a, bit 1 segment g: the order of the pins on the chip
static const uint8_t font[10] = { 0xfc, 0x60, 0xda, 0xf2, 0x66, 0xb6, 0xbe, 0xe0, 0xfe, 0xf6 };
#define POINT 0x01

static uint8_t digit[DIGITS]; // digit[0] is the leftmost one

// Add one to the decimal number
static void count( void )
{
	for( int i = DIGITS - 1; i >= 0; i-- )
	{
		if( ++digit[i] < 10 ) return;
		digit[i] = 0;
	}
}

static void segments( uint8_t on )
{
	GPIOC->OUTDR = on;
}

int main()
{
	SystemInit();
	funGpioInitAll();
	GPIOC->CFGLR = 0x11111111; // PC0 to PC7: push-pull outputs, 10 MHz

#if DIGITS == 1
	printf( "one digit\n" );
	while( 1 )
	{
		segments( font[digit[0]] | ( ( digit[0] & 1 ) ? POINT : 0 ) ); // the point goes with the odd numbers
		Delay_Ms( 500 );
		count();
	}
#else
	static const uint8_t select[DIGITS] = { PD2, PD3, PD4, PD5 };
	for( int i = 0; i < DIGITS; i++ )
	{
		funPinMode( select[i], GPIO_CFGLR_OUT_10Mhz_PP );
		funDigitalWrite( select[i], 1 ); // off
	}
	digit[0] = 1; digit[1] = 2; digit[2] = 3; digit[3] = 4;
	printf( "four digits\n" );
	while( 1 )
	{
		for( int round = 0; round < 25; round++ ) // 25 rounds of 4 ms: the number changes ten times a second
		{
			for( int i = 0; i < DIGITS; i++ )
			{
				segments( font[digit[i]] | ( i == DIGITS - 2 ? POINT : 0 ) );
				funDigitalWrite( select[i], 0 );
				Delay_Us( 1000 );
				funDigitalWrite( select[i], 1 ); // off before the segments change, or the next number shines through
			}
		}
		count();
	}
#endif
}
