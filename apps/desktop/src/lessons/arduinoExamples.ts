// The examples made from Arduino sketches (faze/F16-arduino.md, R10; M43): the section "Arduino sketches" of the list of examples and the table of the guide
// "Arduino IDE" of the documentation. The sketches are in `firmware/arduino`. A test runs every one of them and checks what it promises here.
// User-facing texts, English, in one place (ZADANI.md §1.2 bod 5).

export interface ArduinoExample {
  /** The example board (`docs/boards/<board>.json`). */
  readonly board: string;
  /** The sketch (`firmware/arduino/<sketch>/<sketch>.ino`). */
  readonly sketch: string;
  readonly name: string;
  /** What of Arduino it shows. */
  readonly uses: string;
  /** What to do and what happens then. */
  readonly result: string;
}

export const ARDUINO_EXAMPLES: readonly ArduinoExample[] = [
  { board: 'arduino-blink', sketch: 'blink', name: 'Blink', uses: 'pinMode, digitalWrite, delay', result: 'Press Run. The LED is on for half a second and off for half a second.' },
  { board: 'arduino-serial', sketch: 'serial_echo', name: 'Serial', uses: 'Serial, millis', result: 'Press Run. The Serial monitor under the console greets you and counts the seconds; what you type comes back.' },
  { board: 'arduino-button', sketch: 'button_interrupt', name: 'Button and interrupt', uses: 'attachInterrupt, INPUT_PULLUP', result: 'Press Run, then the button. Every press switches the LED, and the Serial monitor counts them.' },
  { board: 'arduino-potentiometer', sketch: 'potentiometer', name: 'Potentiometer', uses: 'analogRead, analogWrite', result: 'Press Run, click the knob and move its slider. The LED gets brighter or darker, and the Serial monitor shows the number that was read.' },
  { board: 'arduino-melody', sketch: 'melody', name: 'Melody', uses: 'tone, noTone', result: 'Press Run and click the buzzer to hear it: six notes, again and again.' },
  { board: 'arduino-wire', sketch: 'wire_scan', name: 'I2C scanner and memory', uses: 'Wire', result: 'Press Run. After a few seconds the Serial monitor says that a device answers at 0x50, and reads back the byte it has stored there.' },
  { board: 'arduino-spi', sketch: 'spi_register', name: 'SPI device', uses: 'SPI', result: 'Press Run, click the device and type another number into temp. The Serial monitor shows it.' },
  { board: 'arduino-servo', sketch: 'servo_sweep', name: 'Servo', uses: 'Servo', result: 'Press Run and choose the net SERVO in the logic analyzer, with a window of 100 ms. The length of the pulse goes from 0.54 ms to 1.5 ms and 2.4 ms.' },
  { board: 'arduino-software-serial', sketch: 'software_serial', name: 'Software serial', uses: 'SoftwareSerial', result: 'Press Run. The Serial monitor listens on PC4 at 9600 Bd; what you type comes back.' },
  { board: 'arduino-eeprom', sketch: 'eeprom_counter', name: 'EEPROM', uses: 'EEPROM', result: 'Press Run, then Reset chip a few times. The number of starts grows: it is stored in the chip.' },
];
