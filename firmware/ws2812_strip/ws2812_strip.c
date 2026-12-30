// ws2812_strip: a rainbow that walks along 8 WS2812 LEDs, with a white dot that jumps from LED to LED twice a second. The data wire is on PC6 (MOSI):
// the driver of ch32fun sends the bits by SPI and DMA, so the program has nothing to do meanwhile.
#include "ch32fun.h"
#include <stdio.h>

#define WS2812DMA_IMPLEMENTATION
#define WSGRB // the order of the colours on the wire: green, red, blue
#define NR_LEDS 8
// With its own 16 the driver leaves out the last LEDs of a strip of 7 to 9, 15 to 17, 23 to 25 … LEDs (https://github.com/cnlohr/ch32fun/issues/236)
#define DMALEDS 12
#include "ws2812b_dma_spi_led_driver.h"

static uint8_t hue; // of the first LED
static int dot;

// A colour of the rainbow, `pos` 0 to 255, as 0xBBGGRR (what the driver takes with WSGRB)
static uint32_t wheel( uint8_t pos )
{
	int part = 0;
	while( pos >= 85 ) { pos -= 85; part++; } // (the chip has no division)
	uint32_t up = ( pos << 1 ) + pos, down = 255 - up;
	if( part == 0 ) return down | ( up << 8 );         // red to green
	if( part == 1 ) return ( down << 8 ) | ( up << 16 ); // green to blue
	return ( down << 16 ) | up;                        // blue to red
}

// The driver asks for the colour of every LED while it sends
uint32_t WS2812BLEDCallback( int led )
{
	if( led == dot ) return 0x404040;
	return ( wheel( hue + ( led << 5 ) ) >> 2 ) & 0x3f3f3f; // a quarter of the full brightness
}

int main()
{
	SystemInit();
	WS2812BDMAInit();
	printf( "8 LEDs on PC6\n" );

	int frame = 0;
	while( 1 )
	{
		WS2812BDMAStart( NR_LEDS );
		Delay_Ms( 50 );
		while( WS2812BLEDInUse );
		hue += 4;
		if( ++frame < 10 ) continue;
		frame = 0;
		dot = ( dot + 1 ) & ( NR_LEDS - 1 );
		printf( "white dot on LED %d\n", dot );
	}
}
