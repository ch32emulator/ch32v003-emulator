// ds18b20_read: finds the DS18B20 thermometers on a 1-Wire bus at PD2 and prints their temperatures. The bits go through the library of ch32fun
// (extralibs/static_onewire.h); the bus needs a resistor of about 4.7 kOhm to the supply.
#include "ch32fun.h"
#include <stdio.h>

#define PIN_ONE PD2
// The library resets the bus for 480 us. The DS18B20 made by UMW asks for 1 ms, and the original one does not mind.
#define DELAY(n)   Delay_Us( ( n ) == 480 ? 1000 : ( n ) )
#define ONE_INPUT  { funPinMode( PIN_ONE, GPIO_CFGLR_IN_FLOAT ); }
#define ONE_OUTPUT { funDigitalWrite( PIN_ONE, 0 ); funPinMode( PIN_ONE, GPIO_CFGLR_OUT_10Mhz_PP ); }
#define ONE_SET    { funDigitalWrite( PIN_ONE, 1 ); }
#define ONE_CLEAR  { funDigitalWrite( PIN_ONE, 0 ); }
#define ONE_READ   funDigitalRead( PIN_ONE )
#define ONENEEDSCAN 1
#define ONENEEDCRC8 1
#include "static_onewire.h"

#define MAX_SENSORS 4
#define CONVERT_T 0x44
#define READ_SCRATCHPAD 0xBE

static OneWire_dev_t sensors[MAX_SENSORS];

static void print_temperature( int raw ) // sixteenths of a degree
{
	const char * sign = raw < 0 ? "-" : "";
	if( raw < 0 ) raw = -raw;
	printf( "%s%d.%04d C\n", sign, raw >> 4, ( raw & 15 ) * 625 );
}

int main()
{
	SystemInit();
	funGpioInitAll();
	ONE_INPUT;
	Delay_Ms( 1 );

	int found = Scan( sensors, MAX_SENSORS );
	printf( "%d on the bus\n", found );

	while( 1 )
	{
		// all of them measure at once
		if( Reset() ) { printf( "nobody answers\n" ); Delay_Ms( 500 ); continue; }
		SendByte( ONEWIRE_SKIP_CMD );
		SendByte( CONVERT_T );
		while( !GetBit() ) Delay_Ms( 10 ); // 0 as long as one of them is not done

		for( int i = 0; i < found; i++ )
		{
			uint8_t data[9];
			Reset();
			Select( sensors[i] );
			SendByte( READ_SCRATCHPAD );
			for( int k = 0; k < 9; k++ ) data[k] = GetByte();
			printf( "%02x%02x%02x%02x%02x%02x: ", sensors[i].serial[5], sensors[i].serial[4], sensors[i].serial[3], sensors[i].serial[2], sensors[i].serial[1], sensors[i].serial[0] );
			if( CRC8( 0, data, 8 ) != data[8] ) printf( "wrong CRC\n" );
			else print_temperature( (int16_t)( data[0] | ( data[1] << 8 ) ) );
		}
	}
}
