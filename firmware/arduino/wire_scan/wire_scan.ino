// I2C: looks for devices on the bus, then writes a byte into the EEPROM 24C02 it found and reads it back.
// SDA is PC1 and SCL is PC2; both need a pull-up resistor.

#include <Wire.h>

const int EEPROM_ADDRESS = 0x50;

void scan() {
  Serial.println("Looking for I2C devices...");
  int found = 0;
  for (int address = 8; address < 120; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      Serial.print("found 0x");
      Serial.println(address, HEX);
      found++;
    }
  }
  Serial.print(found);
  Serial.println(" found");
}

void writeByte(int place, int value) {
  Wire.beginTransmission(EEPROM_ADDRESS);
  Wire.write(place);
  Wire.write(value);
  Wire.endTransmission();
  delay(6);  // the memory needs up to 5 ms to store it
}

int readByte(int place) {
  Wire.beginTransmission(EEPROM_ADDRESS);
  Wire.write(place);
  Wire.endTransmission();
  Wire.requestFrom(EEPROM_ADDRESS, 1);
  return Wire.available() ? Wire.read() : -1;
}

void setup() {
  Serial.begin(115200);
  Wire.begin();
  scan();
  writeByte(16, 42);
  Serial.print("the memory says ");
  Serial.println(readByte(16));
}

void loop() {
}
