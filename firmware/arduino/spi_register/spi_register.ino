// SPI: reads two registers of a device. CS is PC4, SCK PC5, MOSI PC6, MISO PC7.
// The device answers a command byte with the highest bit set by the register of that number.

#include <SPI.h>

const int CS = PC4;

int readRegister(int number) {
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  digitalWrite(CS, LOW);
  SPI.transfer(0x80 | number);
  int value = SPI.transfer(0);
  digitalWrite(CS, HIGH);
  SPI.endTransaction();
  return value;
}

void setup() {
  Serial.begin(115200);
  pinMode(CS, OUTPUT);
  digitalWrite(CS, HIGH);
  SPI.begin();
  Serial.print("id 0x");
  Serial.println(readRegister(0), HEX);
}

void loop() {
  Serial.print("temperature ");
  Serial.println(readRegister(16));
  delay(500);
}
