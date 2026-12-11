// Helpers shared by the multi-chip test firmwares (ZADANI.md §13).
#ifndef MULTI_H
#define MULTI_H

#include "ch32fun.h"
#include <stdint.h>
#include <stdio.h>

// the CH32V00x header names the reset register of APB1 PB1PRSTR (RM CH32V00x 3.4.5); the shared sources use the name of the CH32V003
#ifdef CH32V00x
#define APB1PRSTR PB1PRSTR
#endif

// The debug printf only with a programmer attached (DMSTATUS_SENTINEL reads 0, ch32fun.h:1104). Without one the
// firmware would wait for the host in `_write` until the timeout.
#define say(...) do { if (DidDebuggerAttach()) printf(__VA_ARGS__); } while (0)

// The UART of the test firmwares: USART1 on the default pins TX = PD5, RX = PD6 (TRM: USART1_RM = 0) or, with -DUSE_USART2 on a
// CH32V005 / 006 / 007 (M23, mixed board), USART2 with the remapping 3: TX = PD2, RX = PD3 (RM CH32V00x 7.2.11, table 7-11;
// AFIO_PCFR1.USART2_RM = bits 22:20). RX has a pull-up so that the line idles high until the peer drives it (a floating input would
// read as a start bit).
#ifdef USE_USART2
#define UART USART2
#define UART_IRQn USART2_IRQn
#define UART_IRQHandler USART2_IRQHandler
#define UART_TX PD2
#define UART_RX PD3
#else
#define UART USART1
#define UART_IRQn USART1_IRQn
#define UART_IRQHandler USART1_IRQHandler
#define UART_TX PD5
#define UART_RX PD6
#endif

static inline void uart_init(uint32_t baud, uint32_t ctlr1_extra)
{
#ifdef USE_USART2
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_USART2 | RCC_APB2Periph_AFIO;
	AFIO->PCFR1 = (AFIO->PCFR1 & ~(7u << 20)) | (3u << 20);
#else
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_USART1 | RCC_APB2Periph_AFIO;
#endif
	funPinMode( UART_RX, GPIO_CFGLR_IN_PUPD );
	funDigitalWrite( UART_RX, FUN_HIGH );
	funPinMode( UART_TX, GPIO_CFGLR_OUT_10Mhz_AF_PP );
	UART->BRR = (FUNCONF_SYSTEM_CORE_CLOCK + baud / 2) / baud;
	UART->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE | USART_CTLR1_RE | ctlr1_extra;
}

static inline void uart_send(uint8_t c)
{
	while ( !(UART->STATR & USART_STATR_TXE) );
	UART->DATAR = c;
}

// Sleep until `*p >= until` without losing a wake-up: WFI wakes on a pending enabled interrupt also with MIE = 0
// (manual QingKe V2, chapter 5; ZADANI.md §5.10), the interrupt is then taken by `__enable_irq`.
static inline void wait_for(volatile uint32_t *p, uint32_t until)
{
	for (;;)
	{
		__disable_irq();
		if (*p >= until) { __enable_irq(); return; }
		__WFI();
		__enable_irq();
	}
}

#endif
