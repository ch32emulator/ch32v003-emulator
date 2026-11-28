// Helpers shared by the multi-chip test firmwares (ZADANI.md §13).
#ifndef MULTI_H
#define MULTI_H

#include "ch32fun.h"
#include <stdint.h>
#include <stdio.h>

// The debug printf only with a programmer attached (DMSTATUS_SENTINEL reads 0, ch32fun.h:1104). Without one the
// firmware would wait for the host in `_write` until the timeout.
#define say(...) do { if (DidDebuggerAttach()) printf(__VA_ARGS__); } while (0)

// USART1 on the default pins: TX = PD5, RX = PD6 (TRM: USART1_RM = 0). RX has a pull-up so that the line idles high until
// the peer drives it (a floating input would read as a start bit).
static inline void uart_init(uint32_t baud, uint32_t ctlr1_extra)
{
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_USART1 | RCC_APB2Periph_AFIO;
	funPinMode( PD6, GPIO_CFGLR_IN_PUPD );
	funDigitalWrite( PD6, FUN_HIGH );
	funPinMode( PD5, GPIO_CFGLR_OUT_10Mhz_AF_PP );
	USART1->BRR = (FUNCONF_SYSTEM_CORE_CLOCK + baud / 2) / baud;
	USART1->CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE | USART_CTLR1_RE | ctlr1_extra;
}

static inline void uart_send(uint8_t c)
{
	while ( !(USART1->STATR & USART_STATR_TXE) );
	USART1->DATAR = c;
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
