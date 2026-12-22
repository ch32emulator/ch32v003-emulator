// Chip B answers every number it receives with its double.
// Try: a breakpoint in answer_to(): the whole board stops, and the emulator shows where chip A is at that instant.
#include "uart.h"
#include <stdio.h>

static uint8_t answer_to( uint8_t question )
{
	uint8_t answer = question * 2;
	return answer;
}

int main()
{
	SystemInit();
	funGpioInitAll();
	uart_init();

	while( 1 )
	{
		uint8_t question = uart_receive();
		uart_send( answer_to( question ) );
		printf( "B: asked %u\n", question );
	}
}
