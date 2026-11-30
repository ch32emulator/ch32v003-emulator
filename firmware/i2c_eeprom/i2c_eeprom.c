// i2c_eeprom (ZADANI.md §8.5, M13): EEPROM 24C02 at 0x50. Writes a page of 8 bytes at word address 0x08, polls the device until it
// acknowledges again (ACK polling during the write cycle t_WR), reads 16 bytes from 0x00 back and prints them. Results in globals:
// `g_polls` (NACKed address polls), `g_data` (the 16 bytes), `g_done`.
#include "ch32fun.h"
#include <stdio.h>
#include "../multi/i2c_master.h"

#define EE 0x50

volatile uint32_t g_polls;
volatile uint32_t g_done;
volatile int32_t g_error;
volatile uint8_t g_data[16];

int main()
{
	SystemInit();
	i2cm_init( 400000 );
	Delay_Ms( 1 );
	const uint8_t page[9] = { 0x08, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88 }; // word address, 8 bytes
	g_error = i2cm_write( EE, page, 9, 1 );
	// ACK polling: the device ignores its address until the write cycle ends
	for ( ;; )
	{
		int r = i2cm_start( EE, 0 );
		if ( r == 0 ) { i2cm_stop(); break; }
		g_polls++;
	}
	uint8_t a = 0x00;
	uint8_t buf[16];
	int r = i2cm_write( EE, &a, 1, 0 );
	if ( !r ) r = i2cm_read( EE, buf, 16 );
	if ( r ) g_error = r;
	for ( int i = 0; i < 16; i++ ) g_data[i] = buf[i];
	printf( "polls=%lu err=%ld data=", g_polls, (long)g_error );
	for ( int i = 0; i < 16; i++ ) printf( "%02x", buf[i] );
	printf( "\n" );
	g_done = 1;
	for ( ;; ) __WFI();
}
