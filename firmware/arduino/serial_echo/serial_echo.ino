// Serial both ways: the sketch says how long it runs and sends back every line it gets.
// Serial of the CH32V003 is on PD5 (TX) and PD6 (RX). The serial monitor has to use the same speed.

unsigned long last = 0;

void setup() {
  Serial.begin(115200);
  Serial.println("Hello from Arduino. Type something.");
}

void loop() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    Serial.write(c);
  }
  if (millis() - last >= 1000) {
    last += 1000;
    Serial.print("running for ");
    Serial.print(last / 1000);
    Serial.println(" s");
  }
}
