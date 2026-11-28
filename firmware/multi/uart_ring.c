// uart_ring: N chips in a ring pass a token over USART1 (ZADANI.md §13, M8). Chip k receives from chip k-1 (RX = PD6)
// and sends to chip k+1 (TX = PD5); the head (-DROLE=0) starts the rounds, a node (-DROLE=1) adds 1 and passes the token on.
// The head learns N from the token: it returns incremented N-1 times. N is a parameter of the board generator (§6.9).
#include "multi.h"

#ifndef ROLE
#define ROLE 0
#endif
#define BAUD 115200
#define ROUNDS 3

volatile uint8_t rx_buf[8];
volatile uint32_t rx_len;
volatile uint32_t g_done;
volatile uint32_t g_rounds;
volatile uint32_t g_chips;   // head: number of chips in the ring (hops of the token)
volatile uint32_t g_err;
volatile uint32_t g_forwarded; // node: tokens passed on

void USART1_IRQHandler( void ) INTERRUPT_DECORATOR;
void USART1_IRQHandler( void )
{
	rx_buf[rx_len & 7] = USART1->DATAR;
	rx_len++;
}

int main()
{
	SystemInit();
	uart_init( BAUD, USART_CTLR1_RXNEIE );
	NVIC_EnableIRQ( USART1_IRQn );

#if ROLE == 0
	Delay_Ms( 2 ); // every node has started by then
	for ( uint32_t r = 0; r < ROUNDS; r++ )
	{
		uint8_t sent = 0x40 + r;
		uint32_t n0 = rx_len;
		uart_send( sent );
		wait_for( &rx_len, n0 + 1 );
		uint32_t hops = (uint8_t)(rx_buf[n0 & 7] - sent) + 1;
		if ( r == 0 ) g_chips = hops;
		else if ( hops != g_chips ) g_err++;
		g_rounds = r + 1;
		say( "head: round %lu, ring of %lu chips\n", r, hops );
	}
	g_done = 1;
	say( "head: done, %lu rounds, %lu chips\n", g_rounds, g_chips );
	for (;;) __WFI();
#else
	uint32_t done = 0;
	for (;;)
	{
		wait_for( &rx_len, done + 1 );
		uart_send( rx_buf[done & 7] + 1 );
		done++;
		g_forwarded = done;
	}
#endif
}
