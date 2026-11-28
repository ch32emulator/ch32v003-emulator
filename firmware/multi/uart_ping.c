// uart_ping: chip A sends bytes over USART1, chip B answers with the echo (ZADANI.md §13, M8). Role: -DROLE=0 (A) / 1 (B).
// Both chips sleep (WFI) between the bytes and wake up on the RXNE interrupt. Variant -DUSE_IDLE=1 (`uart_ping_idle`):
// A sends a burst of BURST bytes, B collects it and answers with the whole burst when the line goes idle (IDLE interrupt),
// A takes the echo the same way: a receiver whose interrupt follows the ABSENCE of an edge (lookahead of IDLE, §6.4).
#include "multi.h"

#ifndef ROLE
#define ROLE 0
#endif
#ifndef USE_IDLE
#define USE_IDLE 0
#endif
#define BAUD 115200
#define ROUNDS 5
#define BURST 4

volatile uint8_t rx_buf[64];
volatile uint32_t rx_len;
volatile uint32_t rx_idle;
volatile uint32_t g_done;
volatile uint32_t g_ok;
volatile uint32_t g_err;

void USART1_IRQHandler( void ) INTERRUPT_DECORATOR;
void USART1_IRQHandler( void )
{
	uint32_t s = USART1->STATR;
	if ( s & USART_STATR_RXNE )
	{
		rx_buf[rx_len & 63] = USART1->DATAR; // reading DATAR clears RXNE
		rx_len++;
	}
	else if ( s & USART_STATR_IDLE )
	{
		(void)USART1->DATAR; // STATR then DATAR clears IDLE (TRM, USART)
		rx_idle++;
	}
}

int main()
{
	SystemInit();
	uart_init( BAUD, USE_IDLE ? (USART_CTLR1_RXNEIE | USART_CTLR1_IDLEIE) : USART_CTLR1_RXNEIE );
	NVIC_EnableIRQ( USART1_IRQn );

#if ROLE == 0
	Delay_Ms( 2 ); // the peer has started by then
	for ( uint32_t i = 0; i < ROUNDS; i++ )
	{
#if USE_IDLE
		uint32_t n0 = rx_len, i0 = rx_idle;
		for ( uint32_t k = 0; k < BURST; k++ ) uart_send( 'a' + i + k );
		wait_for( &rx_idle, i0 + 1 ); // the receiver idles after the echo of the burst (nothing arrives while we send)
		int good = (rx_len - n0) == BURST;
		for ( uint32_t k = 0; good && k < BURST; k++ ) good = rx_buf[(n0 + k) & 63] == 'a' + i + k;
#else
		uint32_t n0 = rx_len;
		uint8_t c = 'a' + i;
		uart_send( c );
		wait_for( &rx_len, n0 + 1 );
		int good = rx_buf[n0 & 63] == c;
#endif
		if ( good ) g_ok++; else g_err++;
		say( "A: round %lu %s\n", i, good ? "ok" : "ERROR" );
		Delay_Ms( 1 );
	}
	g_done = 1;
	say( "A: done ok=%lu err=%lu\n", g_ok, g_err );
	for (;;) __WFI();
#else
	uint32_t done = 0, idles = 0;
	for (;;)
	{
#if USE_IDLE
		wait_for( &rx_idle, idles + 1 );
		idles = rx_idle;
		for ( ; done < rx_len; done++ ) uart_send( rx_buf[done & 63] );
		say( "B: echoed a burst, %lu bytes so far\n", done );
#else
		wait_for( &rx_len, done + 1 );
		uart_send( rx_buf[done & 63] );
		done++;
		say( "B: echo %lu\n", done );
#endif
		g_ok = done;
	}
#endif
}
