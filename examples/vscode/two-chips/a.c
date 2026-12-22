// Chip A sends a number over the UART and prints the answer of chip B.
#include "uart.h"
#include <stdio.h>

int main()
{
	SystemInit();
	funGpioInitAll();
	uart_init();
	Delay_Ms( 20 ); // chip B has started by then

	uint8_t question = 0;
	while( 1 )
	{
		uart_send( question );
		uint8_t answer = uart_receive();
		printf( "A: %u -> %u\n", question, answer );
		question++;
		Delay_Ms( 200 );
	}
}
