// USART1 on its default pins: TX = PD5, RX = PD6, polled
#ifndef UART_H
#define UART_H

#include "ch32fun.h"

#define UART_BAUD 115200

static inline void uart_init( void )
{
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_USART1;
	funDigitalWrite( PD6, FUN_HIGH ); // pull-up: the line idles high also before the other chip drives it
	funPinMode( PD6, GPIO_CNF_IN_PUPD );
	funPinMode( PD5, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP_AF );
	USART1->BRR = ( FUNCONF_SYSTEM_CORE_CLOCK + UART_BAUD / 2 ) / UART_BAUD;
	USART1->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE | USART_CTLR1_RE;
}

static inline void uart_send( uint8_t c )
{
	while( !( USART1->STATR & USART_STATR_TXE ) );
	USART1->DATAR = c;
}

static inline uint8_t uart_receive( void )
{
	while( !( USART1->STATR & USART_STATR_RXNE ) );
	return USART1->DATAR;
}

#endif
