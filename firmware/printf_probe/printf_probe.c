// Test firmware for the debug printf path (ZADANI.md §13, M3): prints two lines and then counts forever.
// With an attached host both lines appear; without one the first printf times out (DMDATA0 |= 0xC0,
// ch32fun.c:1761–1767), the second returns at once and the counter keeps running.
#include "ch32fun.h"
#include <stdio.h>

volatile uint32_t progress;

int main()
{
	SystemInit();
	printf( "first\n" );
	progress = 1;
	printf( "second\n" );
	progress = 2;
	while( 1 ) progress++;
}
