// encoder_exti: a rotary encoder read the simple way, by an interrupt on the falling edge of A (PD3) that looks at B (PD2). The button (PC7) sets the count
// to zero. It counts well while the contacts are clean, and wrongly when they bounce: every bounce of A is one more falling edge. The encoder mode of a
// timer does not have the trouble, because the edges of a bounce cancel out (examples/tim2_encoder of ch32fun).
#include "ch32fun.h"
#include <stdio.h>

static volatile int count;

void EXTI7_0_IRQHandler( void ) __attribute__((interrupt));
void EXTI7_0_IRQHandler( void )
{
	EXTI->INTFR = EXTI_Line3;
	// clockwise A closes first, so B is still high
	if( funDigitalRead( PD2 ) ) count++;
	else count--;
}

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( PD3, GPIO_CFGLR_IN_FLOAT ); // the pull-ups are on the board
	funPinMode( PD2, GPIO_CFGLR_IN_FLOAT );
	funPinMode( PC7, GPIO_CFGLR_IN_FLOAT );

	AFIO->EXTICR = AFIO_EXTICR_EXTI3_PD;
	EXTI->FTENR = EXTI_Line3;
	EXTI->INTENR = EXTI_Line3;
	NVIC_EnableIRQ( EXTI7_0_IRQn );

	printf( "turn the knob\n" );
	int last = 0;
	while( 1 )
	{
		if( !funDigitalRead( PC7 ) ) count = 0;
		int now = count;
		if( now != last ) printf( "count %d\n", now );
		last = now;
		Delay_Ms( 10 );
	}
}
