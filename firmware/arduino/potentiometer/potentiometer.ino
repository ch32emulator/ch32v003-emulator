// A potentiometer on PD4 sets the brightness of the LED on PC3.
// analogRead gives 0 to 1023. analogWrite of the core for the CH32 takes 0 to 4095, unlike other Arduino boards:
// analogWriteResolution(8) makes it 0 to 255, so that sketches written for them work.

const int KNOB = PD4;
const int LED = PC3;

void setup() {
  Serial.begin(115200);
  analogWriteResolution(8);
}

void loop() {
  int value = analogRead(KNOB);
  analogWrite(LED, value / 4);
  Serial.print("knob ");
  Serial.println(value);
  delay(200);
}
