// i2c_master_slave (ZADANI.md §13, M13): chip A (-DROLE=0) is the I2C master, the other chips are slaves (-DROLE=1) with the register
// library of ch32fun (examples/i2c_slave). The address of a slave is 0x10 + the strap pins PD0, PD2, PD3, PD4 as bits 0..3 (internal
// pull-down = 0; a pin joined to PC0 of the same chip, which the slave drives high, = 1). The master scans 0x08..0x1F (so it also finds
// `examples/i2c_slave` at 0x09), writes 3 registers of every slave it finds (k = address & 0x0F, 0x5A, 0xA0 + k) and reads them
// back. Globals: `g_found`, `g_ok` (slaves that returned what was written), `g_done`.
#include "multi.h"
#ifndef ROLE
#define ROLE 0
#endif

#if ROLE == 0
#include "i2c_master.h"

volatile uint32_t g_found;
volatile uint32_t g_ok;
volatile uint32_t g_done;

int main()
{
	SystemInit();
	i2cm_init( 100000 );
	Delay_Ms( 2 ); // the slaves have started by then
	for ( uint8_t a = 0x08; a < 0x20; a++ )
	{
		uint8_t k = a & 0x0f;
		const uint8_t w[4] = { 0, k, 0x5a, (uint8_t)( 0xa0 + k ) };
		int r = i2cm_write( a, w, 4, 1 );
		if ( r ) continue;
		g_found++;
		uint8_t rd[3] = { 0 };
		r = i2cm_read_reg( a, 0, rd, 3 );
		int ok = r == 0 && rd[0] == k && rd[1] == 0x5a && rd[2] == (uint8_t)( 0xa0 + k );
		if ( ok ) g_ok++;
		say( "slave %02x: %02x %02x %02x %s\n", a, rd[0], rd[1], rd[2], ok ? "ok" : "BAD" );
	}
	say( "found %lu ok %lu\n", g_found, g_ok );
	g_done = 1;
	for ( ;; ) __WFI();
}
#else
#include "../.deps/ch32fun/examples/i2c_slave/i2c_slave.h"

volatile uint8_t regs[3];

int main()
{
	SystemInit();
	funGpioInitAll();
	// address straps: PD0, PD2, PD3, PD4 with the internal pull-down; a strap is 1 when the board joins the pin to PC0, which this
	// firmware drives high (a strong driver beats the pull-down)
	funPinMode( PC0, GPIO_CFGLR_OUT_10Mhz_PP );
	funDigitalWrite( PC0, FUN_HIGH );
	funPinMode( PD0, GPIO_CFGLR_IN_PUPD );
	funPinMode( PD2, GPIO_CFGLR_IN_PUPD );
	funPinMode( PD3, GPIO_CFGLR_IN_PUPD );
	funPinMode( PD4, GPIO_CFGLR_IN_PUPD );
	funDigitalWrite( PD0, FUN_LOW );
	funDigitalWrite( PD2, FUN_LOW );
	funDigitalWrite( PD3, FUN_LOW );
	funDigitalWrite( PD4, FUN_LOW );
	Delay_Us( 10 );
	uint32_t in = GPIOD->INDR;
	uint8_t addr = 0x10 | ( in & 1 ) | ( ( in >> 1 ) & 0xe ); // PD0, PD2, PD3, PD4 (PD1 is SWIO)
	funPinMode( PC1, GPIO_CFGLR_OUT_10Mhz_AF_OD );
	funPinMode( PC2, GPIO_CFGLR_OUT_10Mhz_AF_OD );
	SetupI2CSlave( addr, regs, sizeof( regs ), 0, 0, false );
	for ( ;; ) __WFI();
}
#endif
