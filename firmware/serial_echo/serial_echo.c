// serial_echo (faze/F16-arduino.md, M42): the program of the example board with a serial monitor. USART1 (TX PD5, RX PD6) sends back every character it
// receives; the lines "on" and "off" switch the LED on PC4. The characters are received in an interrupt, so none is lost while one is sent.
#include "ch32fun.h"
#include <stdio.h>
#include <string.h>

#ifndef BAUD
#define BAUD 115200
#endif

static volatile uint8_t fifo[256];
static volatile uint8_t head, tail;
volatile uint32_t g_received;
volatile uint32_t g_errors;

void USART1_IRQHandler( void ) __attribute__((interrupt));
void USART1_IRQHandler( void )
{
	uint32_t s = USART1->STATR;
	uint8_t c = (uint8_t)USART1->DATAR;
	if ( s & ( USART_STATR_ORE | USART_STATR_FE | USART_STATR_NE ) ) g_errors++;
	if ( s & USART_STATR_RXNE ) { fifo[head++] = c; g_received++; }
}

static void put( char c )
{
	while ( !( USART1->STATR & USART_STATR_TXE ) ) {}
	USART1->DATAR = (uint8_t)c;
}
static void text( const char *s ) { while ( *s ) put( *s++ ); }

int main()
{
	SystemInit();
	funGpioInitAll();
	RCC->APB2PCENR |= RCC_APB2Periph_USART1;
	funPinMode( PC4, GPIO_CFGLR_OUT_10Mhz_PP );
	funPinMode( PD5, GPIO_CFGLR_OUT_10Mhz_AF_PP );
	funPinMode( PD6, GPIO_CFGLR_IN_PUPD );
	funDigitalWrite( PD6, 1 ); // pull-up: the line stays idle when nothing is connected
	USART1->BRR = ( FUNCONF_SYSTEM_CORE_CLOCK + BAUD / 2 ) / BAUD;
	USART1->CTLR1 = USART_CTLR1_TE | USART_CTLR1_RE | USART_CTLR1_RXNEIE | USART_CTLR1_UE;
	NVIC_EnableIRQ( USART1_IRQn );
#ifdef FLOOD
	for ( ;; ) text( "The quick brown fox jumps over the lazy dog.\n" ); // a line without a pause (the load of the window, docs/BENCHMARKS.md)
#endif
	text( "Type on or off.\n" );

	char line[8];
	unsigned n = 0;
	for ( ;; )
	{
		while ( tail == head ) {}
		char c = (char)fifo[tail++];
		put( c );
		if ( c == '\r' ) continue;
		if ( c != '\n' ) { if ( n < sizeof( line ) - 1 ) line[n] = c; n++; continue; }
		if ( n < sizeof( line ) )
		{
			line[n] = 0;
			if ( !strcmp( line, "on" ) ) { funDigitalWrite( PC4, 1 ); text( "The LED is on.\n" ); }
			else if ( !strcmp( line, "off" ) ) { funDigitalWrite( PC4, 0 ); text( "The LED is off.\n" ); }
		}
		n = 0;
	}
}
