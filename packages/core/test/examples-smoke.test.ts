// The remaining ch32fun examples of the CH32V003 (ZADANI.md §8.7, M14, docs/EXAMPLES.md): the SMOKE test. Every example is built by `firmware/build.sh smoke` and has to run for 100 ms of board
// time without a synchronous exception (the model of the chip does not choke on it) and print what it prints first. Examples whose function depends on a device that the board does not
// have (a radio, a DAC, a display, LEDs on WS2812) run against nothing: what they drive is not checked here (docs/EXAMPLES.md). Two examples are not meant for this chip and are checked
// for the reason why (`app_without_flash`, `dma_scheduled_io`).
import { describe, expect, it } from 'vitest';
import { multiBoard } from './helpers/multi';

const MS = 1_000_000;

/** example → the text its console shows within 100 ms (null: it prints nothing) and the number of exceptions allowed. */
const SMOKE: Record<string, { text: RegExp | null; exceptions?: number; ms?: number }> = {
  blink_raw: { text: null },
  branchless_gpio_lib: { text: null },
  direct_gpio: { text: null },
  struct_direct_gpio: { text: null },
  struct_gpio: { text: /CFGLR: 44444444/, ms: 300 },
  breathe: { text: null },
  template: { text: /\+0/ },
  constructors: { text: /Constructors called: 2/ },
  cpp_virtual_methods: { text: /Value: 11/, ms: 300 },
  // main returns after the numbers: the core then jumps to RA, which holds the pattern of the registers at power-on (A-027: random in the dev profile)
  random_numbers: { text: /Random Number 0: 3443170572/, exceptions: 1 },
  bldc_gimbal: { text: /^100000,0,0/, ms: 300 },
  cap_touch_adc: { text: /Capacitive Touch ADC example/ },
  cap_touch_exti: { text: /^\d+ -?\d+ /m }, // counts of a loop timed by the CPU: they follow the timing table (§5.11.5)
  gpio_and_adc: { text: null },
  tim1_capture_dma_pwm_in: { text: /^\.+/ },
  dma_gpio_ws2812: { text: /Setup OK/ },
  ws2812bdemo: { text: null },
  color_lcd: { text: null },
  hc595_demo: { text: /74HC595 test/, ms: 300 },
  spi_max7219: { text: null },
  spi_dac: { text: /initializing spi dac...done/, ms: 300 },
  spi_24L01_rx: { text: /initializing radio as RX/, ms: 300 },
  spi_24L01_tx: { text: /initializing radio as TX/, ms: 300 },
  spi_lora_sx126x: { text: /LoRa SX126x test/ },
  spi_lora_sx127x: { text: /LoRa SX127x test/ },
  bootload: { text: null },
};

describe('smoke test of the remaining ch32fun examples (docs/EXAMPLES.md)', () => {
  it.each(Object.entries(SMOKE))('%s runs without an exception (100 ms, some 300 ms of board time)', (name, exp) => {
    const b = multiBoard([{ id: 'A', elf: `${name}.elf` }], []);
    b.board.runUntilTime((exp.ms ?? 100) * MS);
    const m = b.board.chip('A');
    expect(m.cpu.exceptions).toBeLessThanOrEqual(exp.exceptions ?? 0);
    const text = b.text('A');
    if (exp.text !== null) expect(text).toMatch(exp.text);
  }, 60_000);

  it('app_without_flash: the code is linked into the RAM (the programmer or the boot loader puts it there), the emulator loads flash only: the segment is not loaded (W-ELF)', () => {
    const b = multiBoard([{ id: 'A', elf: 'app_without_flash.elf' }], []);
    b.board.runUntilTime(MS);
    expect(b.board.warnings().some((w) => w.id === 'W-ELF' && /not in flash/.test(w.message))).toBe(true);
    expect(b.board.chip('A').cpu.exceptions).toBeGreaterThan(0); // nothing to run at address 0
  });

  it('dma_scheduled_io: written for a chip with a bigger RAM: its stack above 0x20000800 raises the access fault at once, as on the CH32V003 (A-008, docs/CORE.md)', () => {
    const b = multiBoard([{ id: 'A', elf: 'dma_scheduled_io.elf' }], []);
    b.board.runUntilTime(20 * MS);
    const w = b.board.warnings().find((x) => x.id === 'A-008');
    expect(w?.message).toMatch(/0x20001ffc.*access fault/);
    expect(b.board.chips[0]!.cpu.exceptions).toBeGreaterThan(0);
  });
});
