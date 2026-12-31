// An example board for every component of the catalog (faze/F12-editor-desky.md): the section "One part at a time" of the examples and the page
// "Parts of a board" of the documentation show the same boards and the same texts. A test runs every one of them and checks the result it promises.
// User-facing texts, English, in one place (ZADANI.md §1.2 bod 5).

export interface PartExample {
  /** Type of the component (`COMPONENT_CATALOG`). */
  readonly type: string;
  /** The example board (`docs/boards/<board>.json`). */
  readonly board: string;
  /** How the part is wired there. */
  readonly wiring: string;
  /** What to do and what happens then. */
  readonly result: string;
}

const twoLeds = 'Press Run, then the button. Every press swaps the LEDs: one goes on, the other one off.';

/** In the order of the catalog. */
export const PART_EXAMPLES: readonly PartExample[] = [
  { type: 'gnd', board: 'button-swaps-leds', wiring: 'The other side of the button and the cathode of the green LED are on the ground.', result: twoLeds },
  { type: 'vdd', board: 'button-swaps-leds', wiring: 'The pull-up resistor of the button and the anode of the red LED are on the supply.', result: twoLeds },
  { type: 'resistor', board: 'button-swaps-leds', wiring: 'r1 goes from PD3 to the supply: a pull-up. r2 and r3 are in series with the LEDs.', result: twoLeds },
  { type: 'pullup', board: 'button-pullup', wiring: 'PD3 is joined with the button and the pull-up.', result: 'Press Run, then the button. The console says PD3=0 while it is pressed and PD3=1 when you let go: the pull-up holds the pin high.' },
  { type: 'pulldown', board: 'button-pulldown', wiring: 'PD3 is joined with the button and the pull-down. The other side of the button is on the supply.', result: 'Press Run, then the button. The console says PD3=1 while it is pressed and PD3=0 when you let go: the pull-down holds the pin low.' },
  { type: 'button', board: 'button-swaps-leds', wiring: 'Terminal A is on PD3 with a pull-up resistor, terminal B on the ground.', result: twoLeds },
  { type: 'encoder', board: 'encoder', wiring: 'A is on PC5 and B on PC2, the two inputs of the timer TIM2, each with a pull-up; C is on the ground.', result: 'Press Run and turn the knob with the arrows under it. The console prints the position: every detent to the right adds 4, every one to the left takes 4 away.' },
  { type: 'analog', board: 'adc-pot', wiring: 'OUT is on PD4, which is the input A7 of the ADC.', result: 'Press Run and move the slider. The console prints the result of the ADC five times a second: 0 at 0 V, about 310 at 1 V, 1023 at 3.3 V.' },
  { type: 'touch-pad', board: 'touch-pad', wiring: 'OUT is on PD4 of a CH32V006, an LED on PC1.', result: 'Press Run and hold the pad. The LED lights and the console says touched, with the lower number the touch key unit has measured.' },
  { type: 'led', board: 'blink-leds', wiring: 'The anodes are on PD6 and PC0, the cathodes on the ground.', result: 'Press Run. Both LEDs blink.' },
  { type: 'seven-segment', board: 'seven-segment', wiring: 'The segments A to G are on PC7 to PC1 and the point on PC0, each through a resistor, the common cathode is on the ground.', result: 'Press Run. The digit counts from 0 to 9 twice a second; the point goes with the odd numbers.' },
  { type: 'seven-segment-4', board: 'seven-segment-4', wiring: 'The segments A to G are on PC7 to PC1 and the point on PC0, each through a resistor, the cathodes of the digits D1 to D4 on PD2 to PD5.', result: 'Press Run. The number starts at 123.4 and goes up by one tenth ten times a second. The program lights one digit at a time, but you see all four.' },
  { type: 'buzzer', board: 'buzzer', wiring: 'The plus is on PD4, the output of a timer, the minus on the ground.', result: 'Press Run and click the buzzer to hear it. It plays the scale of C major, from 523 Hz to 1047 Hz, and the frequency is written under it.' },
  { type: 'ssd1306-i2c', board: 'i2c-oled', wiring: 'SCL is on PC2 and SDA on PC1, each with a pull-up.', result: 'Press Run. After a moment the display goes through test pictures: patterns, lines, circles and text.' },
  { type: 'ssd1306-spi', board: 'spi-oled', wiring: 'SCK is on PC5, MOSI on PC6, CS on PC3, D/C on PC4 and RES on PC2.', result: 'Press Run. After a moment the display goes through test pictures: patterns, lines, circles and text.' },
  { type: 'ws2812', board: 'ws2812-strip', wiring: 'DIN is on PC6 (MOSI) through a resistor. The strip has a supply of 5 V, the chip its own 3.3 V.', result: 'Press Run. A rainbow walks along the eight LEDs and a white dot jumps to the next one twice a second. Click the strip to see the colours larger.' },
  { type: 'serial-monitor', board: 'serial-echo', wiring: 'RX is on PD5, where the chip sends, and TX on PD6, where it receives. An LED is on PC4.', result: 'Press Run. The Serial monitor under the console asks you to type: send on or off and the LED follows. Everything you type comes back.' },
  { type: 'generator', board: 'generator-led', wiring: 'OUT is on PD3, in the place of a button.', result: 'Press Run. The generator "presses" 2.5 times a second: the console counts the presses, and each one switches the LED.' },
  { type: 'i2c-master', board: 'i2c-slave', wiring: 'SCL is on PC2 and SDA on PC1, each with a pull-up. The chip is the slave with the address 0x09.', result: 'Press Run. The master writes 1 and 0 into a register of the chip: the LED goes on and off twice in two seconds. The Board panel shows its last transfer, ACK 01 00 00 for example.' },
  { type: 'spi-master', board: 'spi-slave', wiring: 'SCK is on PC5, MOSI on PC6, MISO on PC7 and CS on PC1. The chip is the slave.', result: 'Press Run. The console prints what the chip received and answered, and the Board panel the last answer the master has read: 01 41 be ef.' },
  { type: 'gate', board: 'gate-inverter', wiring: 'A is on PD6 together with the orange LED, the green LED is on Y. The function is not.', result: 'Press Run. The LEDs take turns: the green one lights while PD6 is low.' },
  { type: 'i2c-device', board: 'i2c-sensor', wiring: 'SCL is on PC2 and SDA on PC1, each with a pull-up.', result: 'Press Run and type another number into the field temp in the Board panel. The console prints it as value=.' },
  { type: 'eeprom-24c02', board: 'i2c-eeprom', wiring: 'SCL is on PC2 and SDA on PC1, each with a pull-up.', result: 'Press Run. The program writes 8 bytes, waits until the memory answers again, and prints the first 16: 8 empty ones (ff), then 1122334455667788.' },
  { type: 'ds18b20', board: 'ds18b20', wiring: 'DQ of both sensors is on PD2, with one pull-up of 4.7 kΩ.', result: 'Press Run. The program finds both sensors by their serial numbers and prints their temperatures after 750 ms of board time. Click a sensor and move the slider: the next reading has the new temperature.' },
  { type: 'spi-device', board: 'spi-sensor', wiring: 'SCK is on PC5, MOSI on PC6, MISO on PC7 and CS on PC4.', result: 'Press Run and type another number into the field temp in the Board panel. The console prints it as temp=.' },
];
