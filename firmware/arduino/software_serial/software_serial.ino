// SoftwareSerial: a serial line on any two pins, here RX on PC3 and TX on PC4, at 9600 Bd.

#include <SoftwareSerial.h>

const int RX_PIN = PC3;
const int TX_PIN = PC4;

SoftwareSerial line(RX_PIN, TX_PIN);

void setup() {
  // The library of the core 1.0.8 sets the line high before the clock of the port is on, and that is lost: the first characters
  // would be damaged, on a real chip too. This line in front of begin() helps.
  pinMode(TX_PIN, OUTPUT);
  line.begin(9600);
  line.println("Hello from software.");
}

void loop() {
  while (line.available() > 0) line.write(line.read());
}
