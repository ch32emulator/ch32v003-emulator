// spi_sensor_read: reads the registers of a generic SPI device (board.json type "spi-device") and prints a line whenever its value changes.
// Register 0x00 is an identification byte; 0x10..0x11 a 16-bit value (MSB first) that the user changes in the Board panel (a value source).
// The device takes a command byte first: bit 7 = read, bits 6..0 = the register. Mode 0; SCK PC5, MOSI PC6, MISO PC7 (SPI1), CS PC4.
#include "ch32fun.h"
#include <stdio.h>

#define READ 0x80

static uint8_t xfer( uint8_t b )
{
	while( !( SPI1->STATR & SPI_STATR_TXE ) );
	SPI1->DATAR = b;
	while( !( SPI1->STATR & SPI_STATR_RXNE ) );
	return SPI1->DATAR;
}

static void read_registers( uint8_t reg, uint8_t *to, int n )
{
	funDigitalWrite( PC4, FUN_LOW );
	(void)xfer( READ | reg );
	while( n-- ) *to++ = xfer( 0 );
	while( SPI1->STATR & SPI_STATR_BSY );
	funDigitalWrite( PC4, FUN_HIGH );
}

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOC | RCC_APB2Periph_SPI1;
	funDigitalWrite( PC4, FUN_HIGH );
	funPinMode( PC4, GPIO_CFGLR_OUT_10Mhz_PP ); // CS
	funPinMode( PC5, GPIO_CFGLR_OUT_10Mhz_AF_PP ); // SCK
	funPinMode( PC6, GPIO_CFGLR_OUT_10Mhz_AF_PP ); // MOSI
	funPinMode( PC7, GPIO_CFGLR_IN_FLOAT ); // MISO
	SPI1->CTLR1 = SPI_NSS_Soft | SPI_CPHA_1Edge | SPI_CPOL_Low | SPI_DataSize_8b | SPI_Mode_Master | SPI_BaudRatePrescaler_64;
	SPI1->CTLR1 |= CTLR1_SPE_Set;

	uint8_t id;
	read_registers( 0x00, &id, 1 );
	printf( "device id=%02x\n", id );
	int32_t last = -1;
	while( 1 )
	{
		uint8_t v[2];
		read_registers( 0x10, v, 2 );
		int32_t now = ( v[0] << 8 ) | v[1];
		if( now != last ) printf( "temp=%d\n", (int)now );
		last = now;
		Delay_Ms( 10 );
	}
}
