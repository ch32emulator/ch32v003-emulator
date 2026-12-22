#include "ch32fun.h"
#include "button.h"

#define BUTTON_PIN PD3
#define DEBOUNCE_MS 10

static uint8_t stable_ms;
static uint8_t down;

void button_init( void )
{
	funPinMode( BUTTON_PIN, GPIO_CNF_IN_FLOATING );
}

int button_pressed( void )
{
	int now = !funDigitalRead( BUTTON_PIN );
	if( now == down )
	{
		stable_ms = 0;
		return 0;
	}
	if( ++stable_ms < DEBOUNCE_MS ) return 0;
	stable_ms = 0;
	down = now;
	return down;
}
