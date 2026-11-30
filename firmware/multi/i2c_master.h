// A polled I2C1 master for the test firmwares (ZADANI.md §8.5, M13): the sequences of the reference manual (TRM 13.3, the STM32F1
// event sequences: SB → address → ADDR, TXE / BTF, RXNE; NACK of the last byte, STOP). Pins: SCL = PC2, SDA = PC1 (default mapping),
// open-drain alternate function; the board provides the pull-ups. Every wait has a timeout: a missing device ends in an error code.
#ifndef I2C_MASTER_H
#define I2C_MASTER_H

#include "ch32fun.h"
#include <stdint.h>

#define I2C_TIMEOUT 200000

static inline void i2cm_init( uint32_t hz )
{
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOC | RCC_APB2Periph_AFIO;
	RCC->APB1PCENR |= RCC_APB1Periph_I2C1;
	funPinMode( PC1, GPIO_CFGLR_OUT_10Mhz_AF_OD ); // SDA
	funPinMode( PC2, GPIO_CFGLR_OUT_10Mhz_AF_OD ); // SCL
	RCC->APB1PRSTR |= RCC_APB1Periph_I2C1;
	RCC->APB1PRSTR &= ~RCC_APB1Periph_I2C1;
	I2C1->CTLR2 = ( FUNCONF_SYSTEM_CORE_CLOCK / 2000000 ) & I2C_CTLR2_FREQ; // as ch32fun (ssd1306_i2c.h): 24 at 48 MHz
	if ( hz <= 100000 ) I2C1->CKCFGR = ( FUNCONF_SYSTEM_CORE_CLOCK / ( 2 * hz ) ) & I2C_CKCFGR_CCR;
	else I2C1->CKCFGR = ( ( FUNCONF_SYSTEM_CORE_CLOCK / ( 3 * hz ) ) & I2C_CKCFGR_CCR ) | I2C_CKCFGR_FS;
	I2C1->CTLR1 = I2C_CTLR1_PE | I2C_CTLR1_ACK;
}

static inline int i2cm_wait1( uint16_t mask )
{
	for ( uint32_t t = 0; t < I2C_TIMEOUT; t++ )
	{
		uint16_t s = I2C1->STAR1;
		if ( s & mask ) return 0;
		if ( s & I2C_STAR1_AF ) return -2;
	}
	return -1;
}

static inline void i2cm_stop( void )
{
	I2C1->CTLR1 |= I2C_CTLR1_STOP;
	for ( uint32_t t = 0; t < I2C_TIMEOUT && ( I2C1->STAR2 & I2C_STAR2_BUSY ); t++ );
}

/** START (or repeated START) and the address; 0 = acknowledged, −2 = NACK (STOP sent), −1 = timeout. */
static inline int i2cm_start( uint8_t addr7, int read )
{
	I2C1->CTLR1 |= I2C_CTLR1_START;
	if ( i2cm_wait1( I2C_STAR1_SB ) ) return -1;
	I2C1->DATAR = ( addr7 << 1 ) | ( read ? 1 : 0 );
	int r = i2cm_wait1( I2C_STAR1_ADDR );
	if ( r == -2 )
	{
		I2C1->STAR1 &= ~I2C_STAR1_AF;
		i2cm_stop();
		return -2;
	}
	return r;
}

/** Write `n` bytes after the address; with `stop` = 0 the bus stays held for a repeated START. */
static inline int i2cm_write( uint8_t addr7, const uint8_t *d, int n, int stop )
{
	for ( uint32_t t = 0; t < I2C_TIMEOUT && ( I2C1->STAR2 & I2C_STAR2_BUSY ) && !( I2C1->STAR2 & I2C_STAR2_MSL ); t++ );
	int r = i2cm_start( addr7, 0 );
	if ( r ) return r;
	(void)I2C1->STAR2; // clears ADDR
	for ( int i = 0; i < n; i++ )
	{
		if ( i2cm_wait1( I2C_STAR1_TXE ) ) { i2cm_stop(); return -3; }
		I2C1->DATAR = d[i];
	}
	if ( i2cm_wait1( I2C_STAR1_BTF ) ) { i2cm_stop(); return -3; }
	if ( stop ) i2cm_stop();
	return 0;
}

/** Read `n` ≥ 1 bytes (a repeated START when the bus is held by a previous write); the last one is not acknowledged, then STOP. */
static inline int i2cm_read( uint8_t addr7, uint8_t *d, int n )
{
	int r = i2cm_start( addr7, 1 );
	if ( r ) return r;
	if ( n == 1 ) I2C1->CTLR1 &= ~I2C_CTLR1_ACK; // NACK the only byte (before ADDR is cleared)
	else I2C1->CTLR1 |= I2C_CTLR1_ACK;
	(void)I2C1->STAR2; // clears ADDR: the reception begins
	if ( n == 1 ) I2C1->CTLR1 |= I2C_CTLR1_STOP;
	for ( int i = 0; i < n; i++ )
	{
		if ( i2cm_wait1( I2C_STAR1_RXNE ) ) { i2cm_stop(); return -4; }
		d[i] = I2C1->DATAR;
		if ( i == n - 2 )
		{
			// the last byte is being received now: NACK it and STOP after it
			I2C1->CTLR1 &= ~I2C_CTLR1_ACK;
			I2C1->CTLR1 |= I2C_CTLR1_STOP;
		}
	}
	for ( uint32_t t = 0; t < I2C_TIMEOUT && ( I2C1->STAR2 & I2C_STAR2_BUSY ); t++ );
	I2C1->CTLR1 |= I2C_CTLR1_ACK;
	return 0;
}

/** Register read: write the register number, repeated START, read `n` bytes. */
static inline int i2cm_read_reg( uint8_t addr7, uint8_t reg, uint8_t *d, int n )
{
	int r = i2cm_write( addr7, &reg, 1, 0 );
	if ( r ) return r;
	return i2cm_read( addr7, d, n );
}

#endif
