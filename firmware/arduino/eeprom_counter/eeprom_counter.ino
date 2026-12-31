// EEPROM: counts how often the chip has started. The number survives a reset, because it is stored in the chip.

#include <EEPROM.h>

void setup() {
  Serial.begin(115200);
  EEPROM.begin();
  byte starts = EEPROM.read(0);
  if (starts == 255) starts = 0;  // an empty memory
  starts++;
  EEPROM.write(0, starts);
  EEPROM.commit();
  Serial.print("start number ");
  Serial.println(starts);
  Serial.println("Press Reset chip.");
}

void loop() {
}
