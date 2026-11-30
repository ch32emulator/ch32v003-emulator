// i2c_sensor_read (ZADANI.md §8.5, M13): reads the registers of a generic I2C device (board.json type "i2c-device", address 0x40) and prints
// them. Register 0x00 is an identification byte; 0x10..0x11 a 16-bit value (MSB first) that the UI changes (a value source). Every 2 ms one
// line: "id=XX value=NNNNN n=K"; the last value is also left in `g_value` (profile standalone: `--expect` reads it).
#include "ch32fun.h"
#include <stdio.h>
#include "../multi/i2c_master.h"

#define DEV 0x40

volatile uint32_t g_value;
volatile uint32_t g_reads;
volatile int32_t g_error;

int main()
{
	SystemInit();
	i2cm_init( 400000 );
	Delay_Ms( 1 );
	uint8_t id = 0;
	g_error = i2cm_read_reg( DEV, 0x00, &id, 1 );
	for ( ;; )
	{
		uint8_t v[2];
		int r = i2cm_read_reg( DEV, 0x10, v, 2 );
		if ( r ) g_error = r;
		else
		{
			g_value = ( (uint32_t)v[0] << 8 ) | v[1];
			g_reads++;
		}
		printf( "id=%02x value=%lu n=%lu err=%ld\n", id, g_value, g_reads, (long)g_error );
		Delay_Ms( 2 );
	}
}
