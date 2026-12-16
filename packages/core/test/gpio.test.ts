// GPIO ports A, C, D (TRM chapter 7; ZADANI.md §8.1): register behaviour, pin drivers on nets, INDR through nets.
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { Drive } from '../src/nets/history';
import { BusStatus } from '../src/bus/bus';
import { advance, r32, w32 } from './helpers/machine';

const GPIOA = 0x40010800;
const GPIOC = 0x40011000;
const GPIOD = 0x40011400;
const CFGLR = 0x00;
const INDR = 0x08;
const OUTDR = 0x0c;
const BSHR = 0x10;
const BCR = 0x14;
const LCKR = 0x18;
const RCC_APB2PCENR = 0x40021018;

function chip(cfg = {}): Machine {
  const m = new Machine({ timing: { model: 'instruction' }, ramInit: { mode: 'zero' }, ...cfg });
  w32(m, RCC_APB2PCENR, (1 << 2) | (1 << 4) | (1 << 5)); // IOPAEN | IOPCEN | IOPDEN
  return m;
}
/** Level of a pin's net as the UI sees it (no synchronizer delay, any time after the last change). */
const net = (m: Machine, pin: string): number => m.nets.read(m.nets.pinNet(0, pin), 1e12, 0, 0);
const warned = (m: Machine, id: string): boolean => m.warnings.records.some((w) => w.id === id);

describe('GPIO registers', () => {
  it('reset values: CFGLR 0x44444444 (floating inputs), OUTDR 0, LCKR 0', () => {
    const m = chip();
    for (const base of [GPIOA, GPIOC, GPIOD]) {
      expect(r32(m, base + CFGLR)).toBe(0x44444444);
      expect(r32(m, base + OUTDR)).toBe(0);
      expect(r32(m, base + LCKR)).toBe(0);
      expect(r32(m, base + BSHR)).toBe(0); // write-only registers read 0
      expect(r32(m, base + BCR)).toBe(0);
    }
  });

  it('OUTDR keeps 8 bits; reading back works at 8/16/32 bits; INDR is read-only', () => {
    const m = chip();
    w32(m, GPIOD + OUTDR, 0xffffabcd);
    expect(r32(m, GPIOD + OUTDR)).toBe(0xcd);
    expect(m.bus.read(GPIOD + OUTDR, 1)).toBe(0xcd);
    expect(m.bus.read(GPIOD + OUTDR, 2)).toBe(0xcd);
    w32(m, GPIOD + INDR, 0xffffffff);
    expect(r32(m, GPIOD + INDR) & 0xffffff00).toBe(0);
  });

  it('BSHR sets with BS[7:0] and clears with BR[23:16]; BS wins when both are set; BCR clears', () => {
    const m = chip();
    w32(m, GPIOD + BSHR, 0b0000_0101);
    expect(r32(m, GPIOD + OUTDR)).toBe(0b101);
    w32(m, GPIOD + BSHR, 0b1000 << 16);
    expect(r32(m, GPIOD + OUTDR)).toBe(0b101);
    w32(m, GPIOD + BSHR, (0b101 << 16) | 0b100); // BR0 and BR2 together with BS2: BS2 wins
    expect(r32(m, GPIOD + OUTDR)).toBe(0b100);
    w32(m, GPIOD + BSHR, 0b11);
    w32(m, GPIOD + BCR, 0b101);
    expect(r32(m, GPIOD + OUTDR)).toBe(0b010);
    // 16-bit accesses to BSHR (BS in the low half, BR in the high half)
    m.bus.write(GPIOD + BSHR, 2, 0x80);
    m.bus.write(GPIOD + BSHR + 2, 2, 0x02);
    expect(r32(m, GPIOD + OUTDR)).toBe(0x80);
  });

  it('port A has only PA1 and PA2', () => {
    const m = chip();
    expect(m.gpio.A.pinMode(0)).toBe('unavailable');
    expect(m.gpio.A.pinMode(1)).toBe('input');
    expect(m.gpio.A.netOf(3)).toBeNull();
    expect(m.gpio.C.netOf(7)).not.toBeNull();
  });
});

describe('pin modes drive the net (TRM 7.2.6–7.2.8)', () => {
  const state = (m: Machine, pin: string): number => m.gpio[pin[1] as 'A' | 'C' | 'D'].driverOf(Number(pin[2]))!.state;

  it('floating input, analog input and the reserved code do not drive; pull mode follows OUTDR', () => {
    const m = chip();
    expect(state(m, 'PD3')).toBe(Drive.Z);
    w32(m, GPIOD + CFGLR, 0x44444444 & ~(0xf << 12)); // PD3: analog input (CNF 00, MODE 00)
    expect(state(m, 'PD3')).toBe(Drive.Z);
    expect(m.gpio.D.pinMode(3)).toBe('analog');
    w32(m, GPIOD + CFGLR, (0x44444444 & ~(0xf << 12)) | (0b1000 << 12)); // CNF 10: pull
    expect(m.gpio.D.pinMode(3)).toBe('input-pull');
    expect(state(m, 'PD3')).toBe(Drive.WLOW); // OUTDR = 0: pull-down
    w32(m, GPIOD + OUTDR, 1 << 3);
    expect(state(m, 'PD3')).toBe(Drive.WHIGH); // OUTDR = 1: pull-up
  });

  it('push-pull output drives 0/1; open-drain drives only 0; speed does not matter', () => {
    const m = chip();
    w32(m, GPIOD + CFGLR, 0x44444444 & ~(0xf << 16) | (0b0001 << 16)); // PD4 output 10 MHz push-pull
    expect(state(m, 'PD4')).toBe(Drive.LOW);
    w32(m, GPIOD + BSHR, 1 << 4);
    expect(state(m, 'PD4')).toBe(Drive.HIGH);
    w32(m, GPIOD + CFGLR, (0x44444444 & ~(0xf << 16)) | (0b0111 << 16)); // 50 MHz open-drain
    expect(m.gpio.D.pinMode(4)).toBe('output-od');
    expect(state(m, 'PD4')).toBe(Drive.Z); // OUTDR = 1: released
    w32(m, GPIOD + BCR, 1 << 4);
    expect(state(m, 'PD4')).toBe(Drive.LOW);
  });

  it('alternate-function output without a peripheral: floating + warning W-GPIO-AF (until the peripherals exist)', () => {
    const m = chip();
    // PD6 (the RX input of USART1) belongs to no output of an emulated peripheral (TIM1/TIM2/USART1/I2C1 pins idle or drive their pins, M11, M13)
    w32(m, GPIOD + CFGLR, (0x44444444 & ~(0xf << 24)) | (0b1001 << 24)); // PD6: AF push-pull, 10 MHz
    expect(m.gpio.D.pinMode(6)).toBe('af');
    expect(state(m, 'PD6')).toBe(Drive.Z);
    expect(warned(m, 'W-GPIO-AF')).toBe(true);
    m.gpio.D.setAfLevel(6, 1); // a peripheral takes over
    expect(state(m, 'PD6')).toBe(Drive.HIGH);
    w32(m, GPIOD + CFGLR, (0x44444444 & ~(0xf << 24)) | (0b1101 << 24)); // AF open-drain
    expect(state(m, 'PD6')).toBe(Drive.Z);
    m.gpio.D.setAfLevel(6, 0);
    expect(state(m, 'PD6')).toBe(Drive.LOW);
  });

  it('an alternate-function pin of TIM1 idles low while its output is off and gives way to a peripheral that drives it; it floats without the clock, like the pins of TIM2 (A-040, measured)', () => {
    const m = chip();
    w32(m, GPIOD + CFGLR, (0x44444444 & ~0xf000f) | 0b1001 | (0b1001 << 16)); // PD0 = TIM1_CH1N, PD4 = TIM2_CH1
    expect(state(m, 'PD0')).toBe(Drive.Z);
    w32(m, 0x4002101c, 1); // TIM2
    w32(m, 0x40021018, (1 << 11) | (1 << 5)); // TIM1, GPIOD
    expect(state(m, 'PD4')).toBe(Drive.Z);
    expect(state(m, 'PD0')).toBe(Drive.LOW);
    expect(warned(m, 'W-GPIO-AF')).toBe(false);
    m.gpio.D.setAfLevel(0, 1);
    expect(state(m, 'PD0')).toBe(Drive.HIGH);
    m.gpio.D.setAfLevel(0, -1);
    expect(state(m, 'PD0')).toBe(Drive.LOW);
  });

  it('pin changes are recorded at the key of the writing instruction time', () => {
    const m = chip();
    w32(m, GPIOD + CFGLR, 0x44444444 & ~0xf | 0b0001);
    advance(m, 48); // 1 µs at 24 MHz... the chip runs at HCLK of the reset state; use the time base to compute
    const t = m.time.timeOf(m.cpu.cycles);
    w32(m, GPIOD + BSHR, 1);
    const h = m.gpio.D.driverOf(0)!.history;
    expect(h.length).toBe(2);
    expect(h.lastKey()![0]).toBe(t);
    expect(h.lastKey()![1]).toBe(0); // chip index
  });
});

describe('INDR reads the net (also of an output pin)', () => {
  it('an output pin reads back its own level; an unconnected floating input reads 0 with a warning (A-015)', () => {
    const m = chip();
    w32(m, GPIOD + CFGLR, 0x44444444 & ~0xf | 0b0001);
    w32(m, GPIOD + BSHR, 1);
    advance(m, 10); // the value passes the (zero-cycle in this model) synchronizer
    expect(r32(m, GPIOD + INDR) & 1).toBe(1);
    expect(r32(m, GPIOD + INDR) & 2).toBe(0);
    expect(warned(m, 'A-015')).toBe(true); // PD1..PD7 float
    expect(net(m, 'PD0')).toBe(1);
  });

  it('a pull-up on the net makes a floating input read 1; open-drain low pulls it down', () => {
    const m = chip();
    const n = m.nets.pinNet(0, 'PD3');
    // a pull-up resistor of the board on the pin's net
    m.nets.attach(n, { id: -1, name: 'r', source: 9, stateAt: () => Drive.WHIGH, validAt: () => true, forEachChange: () => {}, trim: () => {}, nextChangeAtOrAfter: () => Infinity, coveredUntilNs: () => Infinity });
    advance(m, 5);
    expect(r32(m, GPIOD + INDR) & 8).toBe(8);
    w32(m, GPIOD + CFGLR, (0x44444444 & ~(0xf << 12)) | (0b0101 << 12)); // PD3 open-drain output
    w32(m, GPIOD + OUTDR, 0);
    advance(m, 5);
    expect(r32(m, GPIOD + INDR) & 8).toBe(0);
    w32(m, GPIOD + OUTDR, 8);
    advance(m, 5);
    expect(r32(m, GPIOD + INDR) & 8).toBe(8);
  });

  it('analog input mode reads 0 in INDR', () => {
    const m = chip();
    const n = m.nets.pinNet(0, 'PD3');
    m.nets.attach(n, { id: -1, name: 'r', source: 9, stateAt: () => Drive.WHIGH, validAt: () => true, forEachChange: () => {}, trim: () => {}, nextChangeAtOrAfter: () => Infinity, coveredUntilNs: () => Infinity });
    w32(m, GPIOD + CFGLR, 0x44444444 & ~(0xf << 12)); // analog
    advance(m, 5);
    expect(r32(m, GPIOD + INDR) & 8).toBe(0);
  });

  it('the input synchronizer delays the visibility by the table parameter (A-010), calibrated model only', () => {
    const m = new Machine({ timing: { model: 'calibrated' }, ramInit: { mode: 'zero' } });
    w32(m, RCC_APB2PCENR, 1 << 5);
    const sync = m.timing.inputSyncCycles;
    expect(sync).toBe(2);
    w32(m, GPIOD + CFGLR, 0x44444444 & ~0xf | 0b0001);
    advance(m, 10);
    w32(m, GPIOD + BSHR, 1); // the pin rises at the current instruction
    const edge = m.cpu.cycles;
    expect(r32(m, GPIOD + INDR) & 1).toBe(0); // same instant: not visible (key order and synchronizer)
    advance(m, 1);
    expect(r32(m, GPIOD + INDR) & 1).toBe(0); // sync − 1 cycles later: still the old value
    m.cpu.cycles = edge + sync + 1;
    expect(r32(m, GPIOD + INDR) & 1).toBe(1);
  });

  it('the debugger peeks at INDR without side effects (no warning)', () => {
    const m = chip();
    m.warnings.clear();
    m.bus.peek(GPIOD + INDR, 4);
    expect(m.warnings.records).toHaveLength(0);
  });
});

describe('lock register (TRM 7.3.1.6): write 1 – write 0 – write 1 – read 0 – read 1', () => {
  it('the sequence locks the configuration of the selected pins until reset', () => {
    const m = chip();
    w32(m, GPIOD + LCKR, 0x100 | 0b0001); // LCKK = 1, lock PD0
    w32(m, GPIOD + LCKR, 0b0001);
    w32(m, GPIOD + LCKR, 0x100 | 0b0001);
    expect(r32(m, GPIOD + LCKR)).toBe(0b0001); // read 0: LCKK shows 0
    expect(r32(m, GPIOD + LCKR)).toBe(0x100 | 0b0001); // read 1: the lock is active
    w32(m, GPIOD + CFGLR, 0x11111111);
    expect(r32(m, GPIOD + CFGLR)).toBe(0x11111114); // PD0 keeps its configuration
    w32(m, GPIOD + LCKR, 0); // no effect while locked
    expect(r32(m, GPIOD + LCKR) & 0x100).toBe(0x100);
    m.resetChip();
    expect(r32(m, GPIOD + LCKR)).toBe(0);
    expect(r32(m, GPIOD + CFGLR)).toBe(0x44444444);
  });

  it('an error in the sequence (a changed LCK mask, a wrong key bit) aborts it', () => {
    const m = chip();
    w32(m, GPIOD + LCKR, 0x100 | 0b0010);
    w32(m, GPIOD + LCKR, 0b0010);
    w32(m, GPIOD + LCKR, 0x100 | 0b0110); // different mask
    expect(r32(m, GPIOD + LCKR) & 0x100).toBe(0);
    w32(m, GPIOD + CFGLR, 0x11111111);
    expect(r32(m, GPIOD + CFGLR)).toBe(0x11111111);
  });
});

describe('clock gate and reset', () => {
  it('access with the port clock off warns (tolerant) and faults (strict)', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    r32(m, GPIOD + CFGLR);
    expect(warned(m, 'W-CLK')).toBe(true);
    const s = new Machine({ timing: { model: 'instruction' }, strict: true });
    s.bus.read(GPIOD + CFGLR, 4);
    expect(s.bus.status).toBe(BusStatus.FAULT);
  });

  it('a chip reset releases every pin (the net is floating again) and restores the reset values', () => {
    const m = chip();
    w32(m, GPIOD + CFGLR, 0x44444444 & ~0xf | 0b0001);
    w32(m, GPIOD + BSHR, 1);
    expect(m.gpio.D.driverOf(0)!.state).toBe(Drive.HIGH);
    m.resetChip();
    expect(m.gpio.D.driverOf(0)!.state).toBe(Drive.Z);
    expect(r32(m, GPIOD + OUTDR)).toBe(0);
  });

  it('snapshot: state and pin histories are restored exactly', () => {
    const m = chip();
    w32(m, GPIOD + CFGLR, 0x44444444 & ~0xf | 0b0001);
    w32(m, GPIOD + BSHR, 1);
    const snap = m.saveState();
    advance(m, 20);
    w32(m, GPIOD + BCR, 1);
    expect(m.gpio.D.driverOf(0)!.history.length).toBe(3);
    m.loadState(JSON.parse(JSON.stringify({ ...snap, ram: Array.from(snap.ram), flash: null })) as never as typeof snap);
    expect(m.gpio.D.driverOf(0)!.history.length).toBe(2);
    expect(m.gpio.D.driverOf(0)!.state).toBe(Drive.HIGH);
  });
});
