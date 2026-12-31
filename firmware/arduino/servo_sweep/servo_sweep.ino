// Servo: the arm goes from one side to the other. The signal is on PD4: a pulse every 20 ms,
// 0.54 ms long for 0 degrees and 2.4 ms for 180 degrees (look at it in the logic analyzer).

#include <Servo.h>

Servo servo;

void setup() {
  servo.attach(PD4);
}

void loop() {
  servo.write(0);
  delay(500);
  servo.write(90);
  delay(500);
  servo.write(180);
  delay(500);
}
