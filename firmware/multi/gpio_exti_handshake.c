// gpio_exti_handshake: four-phase handshake over two wires between two chips (ZADANI.md §13, M8). A (-DROLE=0) raises REQ
// (PD2 → PD3 of B), B answers with ACK (PD2 → PD3 of A) from its EXTI handler, A drops REQ, B drops ACK. Both chips sleep
// (WFI) between the edges and are woken only by EXTI: two sleeping chips wait for each other (§6.4).
#include "multi.h"

#ifndef ROLE
#define ROLE 0
#endif
#define ROUNDS 5

volatile uint32_t edges;      // edges of the input line seen by the handler
volatile uint32_t g_done;
volatile uint32_t g_rounds;

void EXTI7_0_IRQHandler( void ) INTERRUPT_DECORATOR;
void EXTI7_0_IRQHandler( void )
{
	EXTI->INTFR = EXTI_Line3;
	edges++;
#if ROLE == 1
	// B: ACK follows REQ
	if ( funDigitalRead( PD3 ) ) funDigitalWrite( PD2, FUN_HIGH ); else funDigitalWrite( PD2, FUN_LOW );
#endif
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
	funPinMode( PD2, GPIO_CFGLR_OUT_10Mhz_PP );
	funPinMode( PD3, GPIO_CFGLR_IN_FLOAT );
	funDigitalWrite( PD2, FUN_LOW );
	AFIO->EXTICR = AFIO_EXTICR_EXTI3_PD;
	EXTI->RTENR = EXTI_RTENR_TR3;
	EXTI->FTENR = EXTI_FTENR_TR3;
	EXTI->INTENR = EXTI_INTENR_MR3;
	NVIC_EnableIRQ( EXTI7_0_IRQn );

#if ROLE == 0
	Delay_Ms( 1 ); // the peer has started by then
	for ( uint32_t r = 0; r < ROUNDS; r++ )
	{
		funDigitalWrite( PD2, FUN_HIGH );   // REQ
		wait_for( &edges, 2 * r + 1 );      // ACK rises
		funDigitalWrite( PD2, FUN_LOW );    // REQ released
		wait_for( &edges, 2 * r + 2 );      // ACK falls
		g_rounds = r + 1;
		say( "A: handshake %lu done\n", r );
	}
	g_done = 1;
	say( "A: done after %lu handshakes\n", g_rounds );
	for (;;) __WFI();
#else
	for (;;)
	{
		wait_for( &edges, 2 * g_rounds + 2 );
		g_rounds++;
		say( "B: handshake %lu\n", g_rounds );
	}
#endif
}
