// A button and an interrupt: every press switches the LED on PC4. The button joins PD2 to the ground,
// the pull-up inside the chip holds the pin high while it is not pressed.

const int LED = PC4;
const int BUTTON = PD2;

volatile unsigned int presses = 0;

void pressed() {
  presses++;
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(BUTTON), pressed, FALLING);
  Serial.println("Press the button.");
}

void loop() {
  static unsigned int shown = 0;
  unsigned int now = presses;
  if (now != shown) {
    shown = now;
    digitalWrite(LED, now % 2);
    Serial.print("presses: ");
    Serial.println(now);
  }
}
