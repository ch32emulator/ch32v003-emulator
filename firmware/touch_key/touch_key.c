// touch_key: a touch pad on PD4 (channel 7 of the ADC) read by the touch key unit of the CH32V006; an LED on PC1 is on while the pad is touched.
// The unit discharges the pad, charges it for a given time and converts its voltage: a finger adds capacitance, so the voltage stays lower
// (CH32V00x RM, chapter 10). The chip has not been measured on a bench: docs/ASSUMPTIONS.md A-055.
#include "ch32fun.h"
#include <stdio.h>

#define TKENABLE ( 1 << 24 )
#define CHARGE_CYCLES 100
#define DISCHARGE_CYCLES 20

// the touch key unit is written at the addresses of two result registers of the ADC
#define TKEY_CHARGE ( *(volatile uint32_t *)&ADC1->IDATAR1 )
#define TKEY_START ( *(volatile uint32_t *)&ADC1->RDATAR )

static int touch_code( void )
{
	TKEY_CHARGE = CHARGE_CYCLES;
	TKEY_START = DISCHARGE_CYCLES; // starts the conversion
	while( !( ADC1->STATR & ADC_EOC ) );
	return ADC1->RDATAR; // (clears EOC)
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD | RCC_APB2Periph_ADC1;
	funPinMode( PC1, GPIO_CFGLR_OUT_10Mhz_PP );
	funPinMode( PD4, GPIO_CFGLR_IN_ANALOG );
	ADC1->RSQR1 = 0;
	ADC1->RSQR2 = 0;
	ADC1->RSQR3 = 7; // PD4
	ADC1->CTLR2 = ADC_ADON;
	ADC1->CTLR1 = TKENABLE;
	Delay_Ms( 1 );

	int idle = touch_code(); // nobody touches the pad at the start
	printf( "not touched: %d\n", idle );
	int was = 0;
	while( 1 )
	{
		int code = touch_code();
		int touched = code < idle - idle / 8;
		if( touched != was ) printf( "%s: %d\n", touched ? "touched" : "released", code );
		was = touched;
		funDigitalWrite( PC1, touched );
		Delay_Ms( 10 );
	}
}
