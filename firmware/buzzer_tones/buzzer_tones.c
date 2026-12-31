// buzzer_tones: the scale of C major on a passive buzzer at PD4, played by the PWM of TIM2 (channel 1), with a pause after it.
#include "ch32fun.h"
#include <stdio.h>

static const struct { const char * name; uint16_t hz; } scale[] = {
	{ "C5", 523 }, { "D5", 587 }, { "E5", 659 }, { "F5", 698 }, { "G5", 784 }, { "A5", 880 }, { "B5", 988 }, { "C6", 1047 },
};

// The timer counts microseconds
static void tone( int hz )
{
	uint32_t period = ( 1000000 + hz / 2 ) / hz;
	TIM2->ATRLR = period - 1;
	TIM2->CH1CVR = period / 2; // half of the period high: the loudest
	TIM2->SWEVGR = TIM_UG;
}

static void silence( void )
{
	TIM2->CH1CVR = 0;
	TIM2->SWEVGR = TIM_UG;
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO;
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	funPinMode( PD4, GPIO_CFGLR_OUT_10Mhz_AF_PP ); // TIM2 channel 1

	TIM2->PSC = FUNCONF_SYSTEM_CORE_CLOCK / 1000000 - 1;
	TIM2->CHCTLR1 = TIM_OC1M_2 | TIM_OC1M_1 | TIM_OC1PE; // PWM mode 1
	TIM2->CCER = TIM_CC1E;
	silence();
	TIM2->CTLR1 = TIM_ARPE | TIM_CEN;

	while( 1 )
	{
		for( unsigned i = 0; i < sizeof( scale ) / sizeof( scale[0] ); i++ )
		{
			printf( "%s %d Hz\n", scale[i].name, scale[i].hz );
			tone( scale[i].hz );
			Delay_Ms( 250 );
		}
		silence();
		printf( "pause\n" );
		Delay_Ms( 500 );
	}
}
