// Debugging target (ZADANI.md §10.5, §13): built with -Og -g and WITHOUT -flto so that a source-level debugger sees
// variables, a struct, an array, nested calls and a loop with Delay_Ms. Used by the GDB tests (M5) and the VS Code /
// PlatformIO instructions in docs/GDB.md.
#include "ch32fun.h"
#include <stdio.h>

typedef struct
{
	int32_t x;
	int16_t y;
	uint8_t flags[4];
} point_t;

volatile uint32_t g_counter;
point_t g_point = { 7, -3, { 1, 2, 3, 4 } };
uint8_t g_buffer[16];

static int add( int a, int b )
{
	int sum = a + b;
	return sum;
}

int compute( int n )
{
	int acc = 0;
	for( int i = 0; i < n; i++ )
	{
		acc = add( acc, i );
	}
	return acc;
}

int outer( int v )
{
	int r = compute( v );
	r += g_point.x;
	return r;
}

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( PD0, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );

	while( 1 )
	{
		g_counter++;
		int result = outer( (int)( g_counter & 7 ) );
		g_point.x = result;
		g_buffer[g_counter & 15] = (uint8_t)result;
		funDigitalWrite( PD0, g_counter & 1 );
		Delay_Ms( 10 );
	}
}
