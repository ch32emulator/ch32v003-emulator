// spi_master_slave (ZADANI.md §13, M13): chip A (-DROLE=0) is the SPI master of `examples/spi_slave` (ch32fun) on chip B: the protocol of
// that example (its README): CS low, 4 bytes written, 4 bytes read, CS high; the slave answers the read with the first two written bytes
// and 0xBE 0xEF. Mode 0, PCLK / 256. Pins: SCK PC5, MOSI PC6, MISO PC7 (SPI1 default mapping), CS = PC4 of A → PC1 (NSS) of B.
// Globals: `g_ok` (transactions answered right), `g_done`, `g_last` (the last 4 bytes read).
#include "multi.h"

#define ROUNDS 5

volatile uint32_t g_ok;
volatile uint32_t g_done;
volatile uint32_t g_last;

static uint8_t xfer( uint8_t b )
{
	while ( !( SPI1->STATR & SPI_STATR_TXE ) );
	SPI1->DATAR = b;
	while ( !( SPI1->STATR & SPI_STATR_RXNE ) );
	return SPI1->DATAR;
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOC | RCC_APB2Periph_SPI1 | RCC_APB2Periph_AFIO;
	funPinMode( PC4, GPIO_CFGLR_OUT_10Mhz_PP ); // CS
	funDigitalWrite( PC4, FUN_HIGH );
	funPinMode( PC5, GPIO_CFGLR_OUT_10Mhz_AF_PP ); // SCK
	funPinMode( PC6, GPIO_CFGLR_OUT_10Mhz_AF_PP ); // MOSI
	funPinMode( PC7, GPIO_CFGLR_IN_FLOAT ); // MISO
	SPI1->CTLR1 = SPI_NSS_Soft | SPI_CPHA_1Edge | SPI_CPOL_Low | SPI_DataSize_8b | SPI_Mode_Master | SPI_BaudRatePrescaler_256;
	SPI1->CTLR1 |= CTLR1_SPE_Set;
	Delay_Ms( 2 ); // the slave has started by then
	for ( uint32_t k = 0; k < ROUNDS; k++ )
	{
		const uint8_t w[4] = { (uint8_t)k, (uint8_t)( 'A' + k ), 41, 42 };
		uint8_t r[4];
		funDigitalWrite( PC4, FUN_LOW );
		Delay_Us( 20 );
		for ( int i = 0; i < 4; i++ ) (void)xfer( w[i] );
		Delay_Us( 50 ); // the slave prepares its answer
		for ( int i = 0; i < 4; i++ ) r[i] = xfer( 0 );
		while ( SPI1->STATR & SPI_STATR_BSY );
		funDigitalWrite( PC4, FUN_HIGH );
		g_last = ( (uint32_t)r[0] << 24 ) | ( (uint32_t)r[1] << 16 ) | ( (uint32_t)r[2] << 8 ) | r[3];
		int ok = r[0] == w[0] && r[1] == w[1] && r[2] == 0xbe && r[3] == 0xef;
		if ( ok ) g_ok++;
		say( "spi %lu: %02x %02x %02x %02x %s\n", k, r[0], r[1], r[2], r[3], ok ? "ok" : "BAD" );
		Delay_Ms( 1 ); // the slave prints its line
	}
	g_done = 1;
	say( "done %lu ok\n", g_ok );
	for ( ;; ) __WFI();
}
