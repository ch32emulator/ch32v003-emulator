// A sketch for the Arduino IDE that is debugged in the emulator: an LED on PC4 blinks, the serial monitor counts.

const int LED = PC4;

int blinks = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  Serial.println("ready");
}

void loop() {
  digitalWrite(LED, HIGH);
  delay(200);
  digitalWrite(LED, LOW);
  delay(200);
  blinks++;
  Serial.print("blink ");
  Serial.println(blinks);
}
