// i2c_scan (faze/F16-arduino.md, M41): looks for devices on the bus the way the Wire library of the Arduino core does it. I2C1 has an own address, so the
// emulator watches the bus all the time; an address nobody has is given up after a time limit and AF stays set. Then it writes a byte into the EEPROM 24C02 at
// 0x50 and reads it back, still with AF set (Q-055). Results in globals.
#include "ch32fun.h"
#include <stdio.h>

#define FIRST 0x4c
#define LAST 0x53
#define LIMIT_US 1000 /* the library waits more than 3 ms */

volatile uint32_t g_found; /* the sum of the addresses that answered */
volatile uint32_t g_count;
volatile uint32_t g_read;
volatile uint32_t g_errors;
volatile uint32_t g_done;

/* both status registers like I2C_CheckEvent of the library: are all the flags of `ev` set (STAR2 in the upper half)? */
static int event( uint32_t ev )
{
	uint32_t s = I2C1->STAR1;
	s |= (uint32_t)I2C1->STAR2 << 16;
	return ( s & ev ) == ev;
}
static int wait_event( uint32_t ev )
{
	uint32_t t0 = SysTick->CNT;
	while ( !event( ev ) ) if ( SysTick->CNT - t0 > Ticks_from_Us( LIMIT_US ) ) return 0;
	return 1;
}
#define EV_SB 0x00030001     /* BUSY, MSL, SB */
#define EV_TX 0x00070082     /* BUSY, MSL, TRA, ADDR, TXE */
#define EV_RX 0x00030002     /* BUSY, MSL, ADDR */
#define EV_SENT 0x00070084   /* BUSY, MSL, TRA, TXE, BTF */

static int start( int address )
{
	uint32_t t0 = SysTick->CNT;
	while ( I2C1->STAR2 & I2C_STAR2_BUSY ) if ( SysTick->CNT - t0 > Ticks_from_Us( LIMIT_US ) ) return 0;
	I2C1->CTLR1 |= I2C_CTLR1_START;
	if ( !wait_event( EV_SB ) ) return 0;
	I2C1->DATAR = (uint16_t)address;
	return wait_event( address & 1 ? EV_RX : EV_TX );
}
static void stop( void ) { I2C1->CTLR1 |= I2C_CTLR1_STOP; }

static int write_bytes( int address, const uint8_t *p, int n )
{
	int ok = start( address << 1 );
	if ( ok && n )
	{
		while ( n-- ) { while ( !( I2C1->STAR1 & I2C_STAR1_TXE ) ) {} I2C1->DATAR = *p++; } /* no limit here, as in the library */
		ok = wait_event( EV_SENT );
	}
	stop();
	return ok;
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOC | RCC_APB2Periph_AFIO;
	RCC->APB1PCENR |= RCC_APB1Periph_I2C1;
	funPinMode( PC1, GPIO_CFGLR_OUT_10Mhz_AF_OD );
	funPinMode( PC2, GPIO_CFGLR_OUT_10Mhz_AF_OD );
	I2C1->CTLR2 = 48;
	I2C1->CKCFGR = 240;   /* 100 kHz */
	I2C1->OADDR1 = 2;     /* the own address 0x01 */
	I2C1->CTLR1 = I2C_CTLR1_PE | I2C_CTLR1_ACK;

	for ( int a = FIRST; a <= LAST; a++ )
		if ( write_bytes( a, 0, 0 ) ) { g_found += a; g_count++; printf( "found %02x\n", a ); }

	const uint8_t data[2] = { 0x10, 0x5a };
	if ( !write_bytes( 0x50, data, 2 ) ) g_errors |= 1;
	Delay_Ms( 6 ); /* the write cycle */
	if ( !write_bytes( 0x50, data, 1 ) ) g_errors |= 2;
	if ( !start( 0x50 << 1 | 1 ) ) g_errors |= 4;
	I2C1->CTLR1 &= ~I2C_CTLR1_ACK;
	uint32_t t0 = SysTick->CNT;
	while ( !( I2C1->STAR1 & I2C_STAR1_RXNE ) ) if ( SysTick->CNT - t0 > Ticks_from_Us( LIMIT_US ) ) { g_errors |= 8; break; }
	g_read = I2C1->DATAR;
	stop();
	printf( "read %02x errors %x\n", (int)g_read, (int)g_errors );
	g_done = 1;
	for ( ;; ) __WFI();
}
