// Firmware of lesson 3 (apps/desktop/lessons/03-button-exti-analyzer): a button between PD3 and GND (the board has a pull-up on PD3).
// Both edges of PD3 raise the EXTI3 interrupt; a press (PD3 low) counts and toggles the LED on PC1, the main loop prints the count.
#include "ch32fun.h"
#include <stdio.h>

volatile uint32_t g_presses;

void EXTI7_0_IRQHandler( void ) INTERRUPT_DECORATOR;
void EXTI7_0_IRQHandler( void )
{
	if( !funDigitalRead( PD3 ) )
	{
		g_presses++;
		funDigitalWrite( PC1, g_presses & 1 );
	}
	EXTI->INTFR = EXTI_Line3; // acknowledge
}

int main()
{
	SystemInit();
	RCC->APB2PCENR = RCC_APB2Periph_GPIOD | RCC_APB2Periph_GPIOC | RCC_APB2Periph_AFIO;
	funPinMode( PD3, GPIO_CFGLR_IN_FLOAT );
	funPinMode( PC1, GPIO_CFGLR_OUT_10Mhz_PP );

	AFIO->EXTICR = AFIO_EXTICR_EXTI3_PD; // EXTI line 3 listens to port D
	EXTI->INTENR = EXTI_INTENR_MR3;
	EXTI->RTENR = EXTI_RTENR_TR3; // rising edge (release)
	EXTI->FTENR = EXTI_FTENR_TR3; // falling edge (press)
	NVIC_EnableIRQ( EXTI7_0_IRQn );

	printf( "Press the button\n" );
	uint32_t shown = 0;
	while( 1 )
	{
		if( shown != g_presses )
		{
			shown = g_presses;
			printf( "button pressed %d times\n", (int)shown );
		}
	}
}
