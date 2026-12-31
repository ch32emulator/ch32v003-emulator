// tone(): a short melody on a passive buzzer on PD4, again and again.

const int BUZZER = PD4;
const int notes[] = {523, 587, 659, 698, 784, 784};
const int lengths[] = {200, 200, 200, 200, 400, 400};

void setup() {
}

void loop() {
  for (int i = 0; i < 6; i++) {
    tone(BUZZER, notes[i]);
    delay(lengths[i]);
    noTone(BUZZER);
    delay(50);
  }
  delay(500);
}
