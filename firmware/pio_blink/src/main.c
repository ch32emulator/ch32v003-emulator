// "PlatformIO blink" (ZADANI.md §10.5, M5): blinks PD6 and sums a table byte by byte.
//
// Built by PlatformIO (platform-ch32v, board genericCH32V003F4P6: -march=rv32ecxw with the WCH compiler) the compiler uses
// the XW compressed byte/half-word loads and stores (`c.lbu`, `c.sb`, …) for `xw_sum`. Without that compiler (CI, Ubuntu without
// MounRiver) `firmware/build.sh` builds the SAME file with GCC and takes `xw_sum` from `substitute/xw_sum.S`, where the XW
// instruction is written as a raw halfword (the encodings come from llvm-mc, see docs/GDB.md). Either ELF is called
// `firmware/prebuilt/pio_blink.elf` and the tests do not care which of them it is.
#if __has_include("ch32fun.h")
#include "ch32fun.h"
#else
#include "ch32v003fun.h"
#endif
#include <stdint.h>

const uint8_t table[16] = { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 };
volatile uint32_t xw_result;

#ifdef PIO_BLINK_SUBSTITUTE
extern uint32_t xw_sum( const uint8_t *p, int n ); // substitute/xw_sum.S
#else
__attribute__(( noinline )) uint32_t xw_sum( const uint8_t *p, int n ) // not inlined: debuggers and tests look for the symbol
{
	uint32_t s = 0;
	while( n-- ) s += *p++;
	return s;
}
#endif

int main()
{
	SystemInit();
	funGpioInitAll();
	funPinMode( PD6, GPIO_Speed_10MHz | GPIO_CNF_OUT_PP );

	while( 1 )
	{
		xw_result = xw_sum( table, 16 );
		funDigitalWrite( PD6, FUN_HIGH );
		Delay_Ms( 100 );
		funDigitalWrite( PD6, FUN_LOW );
		Delay_Ms( 100 );
	}
}
