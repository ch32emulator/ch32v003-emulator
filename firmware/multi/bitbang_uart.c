// bitbang_uart: a software UART transmitter on chip A (PD0, -DROLE=0), timed by SysTick (not by counting instructions), and
// a hardware USART1 receiver on chip B (RX = PD6, -DROLE=1), ZADANI.md §13, M8. 9600 baud 8N1. The edges of the transmitter
// are produced by CPU writes to GPIO and decoded by the receiver from the history of the net, at the sampling times of its own
// baud rate generator (§6.4).
#include "multi.h"

#ifndef ROLE
#define ROLE 0
#endif
#define BAUD 9600
// SysTick counts HCLK/8 after SystemInit (ch32fun.c:1197, ch32fun.h:887): ticks per bit
#define BIT_TICKS ((FUNCONF_SYSTEM_CORE_CLOCK / 8) / BAUD)
static const char message[] = "Hello!\n";

volatile uint8_t rx_buf[16];
volatile uint32_t rx_len;
volatile uint32_t g_done;
volatile uint32_t g_ok;

#if ROLE == 0
static void bit_out( uint32_t level, uint32_t *next )
{
	*next += BIT_TICKS;
	if ( level ) funDigitalWrite( PD0, FUN_HIGH ); else funDigitalWrite( PD0, FUN_LOW );
	while ( (int32_t)(SysTick->CNT - *next) < 0 );
}

static void soft_putc( uint8_t c )
{
	uint32_t next = SysTick->CNT;
	bit_out( 0, &next ); // start
	for ( int i = 0; i < 8; i++ ) bit_out( (c >> i) & 1, &next );
	bit_out( 1, &next ); // stop
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD;
	funPinMode( PD0, GPIO_CFGLR_OUT_10Mhz_PP );
	funDigitalWrite( PD0, FUN_HIGH );
	Delay_Ms( 2 ); // the receiver is ready by then
	for ( uint32_t i = 0; i < sizeof message - 1; i++ ) soft_putc( message[i] );
	g_done = 1;
	say( "A: sent %u bytes\n", (unsigned)(sizeof message - 1) );
	for (;;) __WFI();
}
#else
void USART1_IRQHandler( void ) INTERRUPT_DECORATOR;
void USART1_IRQHandler( void )
{
	rx_buf[rx_len & 15] = USART1->DATAR;
	rx_len++;
}

int main()
{
	SystemInit();
	uart_init( BAUD, USART_CTLR1_RXNEIE );
	NVIC_EnableIRQ( USART1_IRQn );
	uint32_t done = 0;
	for (;;)
	{
		wait_for( &rx_len, done + 1 );
		uint8_t c = rx_buf[done & 15];
		done++;
		if ( c == message[done - 1] ) g_ok++;
		say( "B: got '%c'\n", c == '\n' ? '$' : c );
		if ( done == sizeof message - 1 ) g_done = 1;
	}
}
#endif
