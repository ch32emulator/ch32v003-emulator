// A chip that has run ahead of its neighbour switches on a receiver (an input that reacts to a net without a read of the CPU) in the middle of a batch: causal = lockstep (docs/CAUSAL.md, rule 5).
// Chip b makes edges with a timer at moments that do not fit the clock of a. The program of a waits, so that a is far ahead of b when nothing is watched yet, and then writes the registers that
// start the receiver. The level the receiver starts with, the edges right behind it and the time of its interrupts must be those of the lockstep.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { Machine } from '../src/machine';
import { BoundaryDriver } from '../src/nets/drivers';
import { Drive } from '../src/nets/history';
import { NetSet } from '../src/nets/netset';
import { addi, bne, csrrsi, csrrw, jal, li, lw, mret, sw, wordsToBytes } from './helpers/asm';
import { diffBoards } from './helpers/compare';

const RCC = 0x40021000, AFIO = 0x40010000, EXTI = 0x40010400, GPIOA = 0x40010800, GPIOC = 0x40011000, GPIOD = 0x40011400, ADC = 0x40012400, TIM1 = 0x40012c00, SPI1 = 0x40013000;
const USART1 = 0x40013800, EXTEN = 0x40023800, TIM2 = 0x40000000, I2C1 = 0x40005400, DMA = 0x40020000, RAM = 0x20000000, PFIC = 0xe000e000;
const US = 1000;
const END = 290 * US; // SCL and SDA are low then: the bus monitor says BUSY
const APB2 = (1 << 14) | (1 << 12) | (1 << 11) | (1 << 9) | (1 << 5) | (1 << 4) | (1 << 2) | 1; // USART1, SPI1, TIM1, ADC1, GPIOD, GPIOC, GPIOA, AFIO
const HANDLER = 0x800;

type Writes = ReadonlyArray<readonly [address: number, value: number]>;
interface Case {
  readonly name: string;
  /** Registers of a written before the run (nothing listens yet). */
  readonly setup?: Writes;
  /** What the program of a writes after its wait. */
  readonly start: Writes;
  /** The interrupt handler besides counting: reads (x13) and writes. */
  readonly reads?: readonly number[];
  readonly clear?: Writes;
  /** Did the receiver see anything (else the case tests nothing)? */
  readonly seen: (a: Machine) => boolean;
}

const peek = (m: Machine, addr: number): number => m.bus.peek(addr, 4);
const edges = (m: Machine, pin: string): number => {
  let n = 0;
  m.nets.levelChanges(m.nets.pinNet(0, pin), 0, END, 0, () => n++);
  return n;
};
const counter = (m: Machine): number => m.cpu.regs[12]!;
const CASES: readonly Case[] = [
  { name: 'EXTI', setup: [[AFIO + 8, 3 << 8], [EXTI + 8, 1 << 4], [EXTI + 12, 1 << 4]], start: [[EXTI, 1 << 4]], clear: [[EXTI + 0x14, 1 << 4]], seen: (a) => counter(a) > 10 },
  { name: 'EXTI, the edges before the line', start: [[AFIO + 8, 3 << 8], [EXTI, 1 << 4], [EXTI + 8, 1 << 4], [EXTI + 12, 1 << 4]], clear: [[EXTI + 0x14, 1 << 4]], seen: (a) => counter(a) > 10 },
  { name: 'EXTI moved to another pin', setup: [[AFIO + 8, 2 << 8], [EXTI + 8, 1 << 4], [EXTI + 12, 1 << 4], [EXTI, 1 << 4]], start: [[AFIO + 8, 3 << 8]], clear: [[EXTI + 0x14, 1 << 4]], seen: (a) => counter(a) > 10 },
  { name: 'TIM2 counts the edges of TI1', setup: [[TIM2 + 0x2c, 0xffff], [TIM2, 1]], start: [[TIM2 + 8, 0x47]], seen: (a) => peek(a, TIM2 + 0x24) > 10 },
  { name: 'TIM2 captures, filtered', setup: [[TIM2 + 0x2c, 0xffff], [TIM2 + 0x18, 0x31], [TIM2 + 0x0c, 2], [TIM2, 1]], start: [[TIM2 + 0x20, 1]], reads: [TIM2 + 0x34], seen: (a) => counter(a) > 5 },
  { name: 'TIM1 from the exclusive or of three pins', setup: [[TIM1 + 0x2c, 0xffff], [TIM1 + 4, 0x80], [TIM1, 1]], start: [[TIM1 + 8, 0x47]], seen: (a) => peek(a, TIM1 + 0x24) > 10 },
  { name: 'TIM2 gets its clock', setup: [[TIM2 + 0x2c, 0xffff], [TIM2, 1], [TIM2 + 8, 0x47], [RCC + 0x1c, 1 << 21]], start: [[RCC + 0x1c, 1 | (1 << 21)]], seen: (a) => peek(a, TIM2 + 0x24) > 10 },
  { name: 'USART1 receiver', setup: [[USART1 + 8, 16]], start: [[USART1 + 0x0c, 0x2024]], reads: [USART1, USART1 + 4], seen: (a) => counter(a) > 5 },
  { name: 'USART1 receiver polled, then with the interrupt', setup: [[USART1 + 8, 16]], start: [[USART1 + 0x0c, 0x2004], ...Array.from({ length: 60 }, () => [RAM + 0x80, 1] as const), [USART1 + 0x0c, 0x2024]], reads: [USART1, USART1 + 4], seen: (a) => counter(a) > 5 },
  { name: 'USART1 CTS', setup: [[USART1 + 8, 16]], start: [[USART1 + 0x14, 0x600], [USART1 + 0x0c, 0x2008]], seen: (a) => (peek(a, USART1) & (1 << 9)) !== 0 },
  { name: 'SPI1 slave', setup: [[SPI1 + 4, 0x40]], start: [[SPI1, 0x240]], reads: [SPI1 + 12], seen: (a) => counter(a) > 0 },
  { name: 'SPI1 slave selected by NSS', setup: [[SPI1 + 4, 0x40]], start: [[SPI1, 0x40]], seen: (a) => peek(a, SPI1) !== 0 },
  { name: 'SPI1 master that looks at NSS', start: [[SPI1, 0x44]], seen: () => true },
  { name: 'I2C1 bus monitor', setup: [[I2C1 + 4, 8], [I2C1 + 8, 0x4000 | 0x20]], start: [[I2C1, 1]], seen: (a) => (peek(a, I2C1 + 0x18) & 2) !== 0 },
  { name: 'ADC1 triggered from a pin', setup: [[ADC + 4, 0x2000020], [ADC + 8, 1]], start: [[ADC + 8, 1 | (1 << 20) | (6 << 17)]], reads: [ADC + 0x4c], seen: (a) => counter(a) > 5 },
  { name: 'the amplifier drives its pin', start: [[EXTEN, 1 << 16]], seen: (a) => edges(a, 'PD4') > 10 },
  { name: 'a DMA transfer switches EXTI on', setup: [[AFIO + 8, 3 << 8], [EXTI + 8, 1 << 4], [EXTI + 12, 1 << 4], [RAM + 0x100, 1 << 4], [DMA + 8 + 8, RAM + 0x100], [DMA + 8 + 12, EXTI], [DMA + 8 + 4, 1]], start: [[DMA + 8, 0x4a01]], clear: [[EXTI + 0x14, 1 << 4]], seen: (a) => counter(a) > 10 },
];

const put = (list: Writes): number[] => list.flatMap(([addr, v]) => [...li(8, addr), ...li(9, v), sw(9, 8, 0)]);

function mk(c: Case, wait: number, scheduler: 'lockstep' | 'causal', batchNs: number, model: 'instruction' | 'calibrated'): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [{ chipId: 'a', timing: { model } }, { chipId: 'b', timing: { model }, clock: { hsiHz: 24_200_000 } }],
    nets: [
      { id: 'x', pins: ['b.PD2', ...(c.name.includes('amplifier') ? [] : ['a.PD4']), 'a.PD6', 'a.PD3', 'a.PC5', 'a.PC2'] }, // TIM2 CH1 and EXTI4, USART1 RX, CTS and ADC trigger, SCK, SCL
      { id: 'y', pins: ['b.PD0', 'a.PA2', 'a.PD2'] }, // OPA +, TIM1 CH1
      { id: 'z', pins: ['b.PA1', 'a.PC1', 'a.PC3'] }, // NSS and SDA, TIM1 CH3
      { id: 'w', pins: ['b.PC3', 'a.PA1'] }, // TIM1 CH2, OPA −
    ],
  });
  const [a, r] = b.chips as [Machine, Machine];
  const w = (m: Machine, addr: number, v: number): void => m.bus.write(addr, 4, v);
  // a: wait, start the receiver, count in x5; the handler counts in x12
  const body = [...li(7, HANDLER), csrrw(0, 0x305, 7), csrrsi(0, 0x300, 8), ...li(7, wait), addi(7, 7, -1), bne(7, 0, -4), ...put(c.start), addi(5, 5, 1), jal(0, -4)];
  expect(4 * body.length).toBeLessThan(HANDLER);
  a.bus.writeFlashDirect(0, wordsToBytes(body));
  a.bus.writeFlashDirect(HANDLER, wordsToBytes([addi(12, 12, 1), ...(c.reads ?? []).flatMap((addr) => [...li(14, addr), lw(13, 14, 0)]), ...(c.clear ?? []).flatMap(([addr, v]) => [...li(14, addr), ...li(13, v), sw(13, 14, 0)]), mret()]));
  r.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  for (const m of b.chips) {
    w(m, RCC + 4, 0); // HCLK = HSI
    w(m, RCC + 0x14, 1); // DMA1
    w(m, RCC + 0x18, APB2);
    w(m, RCC + 0x1c, 1 | (1 << 21)); // TIM2, I2C1
  }
  w(a, PFIC + 0x100, 1 << 20); // EXTI7_0
  w(a, PFIC + 0x100, 1 << 29); // ADC
  w(a, PFIC + 0x104, (1 << 0) | (1 << 1) | (1 << 6)); // USART1 (32), SPI1 (33), TIM2 (38)
  for (const [addr, v] of c.setup ?? []) w(a, addr, v);
  // b: PWM of TIM1, period 18.6 µs: CH1 on PD2, CH1N on PD0, CH2 on PA1, CH3 on PC3
  w(r, GPIOD, 0x44444b4b);
  w(r, GPIOA, 0x444444b4);
  w(r, GPIOC, 0x4444b444);
  for (const [o, v] of [[0x2c, 451], [0x34, 200], [0x38, 133], [0x3c, 301], [0x18, 0x6060], [0x1c, 0x60], [0x20, 0x115], [0x44, 0x8000], [0x14, 1], [0, 1]] as const) w(r, TIM1 + o, v);
  return b;
}

describe('a receiver that is switched on in the middle of a batch, causal = lockstep', () => {
  const run = (c: Case, wait: number, scheduler: 'lockstep' | 'causal', batchNs: number, model: 'instruction' | 'calibrated'): Board => {
    const b = mk(c, wait, scheduler, batchNs, model);
    b.runUntilTime(END);
    return b;
  };
  describe.each(['instruction', 'calibrated'] as const)('%s model', (model) => {
    it.each(CASES)('$name', (c) => {
      for (const wait of [1, 37, 100, 211]) {
        const ref = run(c, wait, 'lockstep', 1000 * US, model);
        expect(c.seen(ref.chips[0]!), `wait ${wait}: the receiver saw nothing`).toBe(true);
        for (const batch of [7919, 50_000, 1000 * US]) {
          const l = batch === 1000 * US ? ref : run(c, wait, 'lockstep', batch, model);
          expect(diffBoards(run(c, wait, 'causal', batch, model), l), `wait ${wait}, batch ${batch} ns`).toBeNull();
        }
      }
    }, 60_000);
  });
});

describe('a change exactly at the end of what the other driver has covered', () => {
  // `advance` takes only what lies before the end (the driver may still change the net there), so a look planned again for the same cycle would never end
  const LISTEN: ReadonlyArray<readonly [name: string, pin: string, writes: Writes, seen: (m: Machine) => boolean]> = [
    ['EXTI', 'PD4', [[AFIO + 8, 3 << 8], [EXTI + 8, 1 << 4], [EXTI, 1 << 4]], (m) => peek(m, EXTI + 0x14) === 1 << 4],
    ['TIM2', 'PD4', [[TIM2 + 8, 0x47], [TIM2, 1]], (m) => peek(m, TIM2 + 0x24) === 1],
    ['USART1 CTS', 'PD3', [[USART1 + 8, 16], [USART1 + 0x14, 0x200]], (m) => (peek(m, USART1) & (1 << 9)) !== 0],
    ['USART1 RX', 'PD6', [[USART1 + 8, 16], [USART1 + 0x0c, 0x2004]], (m) => m.usart.unscannedNs() === Infinity],
    ['SPI1', 'PC5', [[SPI1, 0x240]], (m) => m.spi.unscannedNs() === Infinity],
    ['I2C1', 'PC2', [[I2C1 + 8, 0x20], [I2C1, 1]], (m) => m.i2c.unscannedNs() === Infinity],
    ['ADC1', 'PD3', [[ADC + 8, 1], [ADC + 8, 1 | (1 << 20) | (6 << 17)]], (m) => (peek(m, ADC) & 2) !== 0],
  ];
  it.each(LISTEN)('%s: the look waits for the next run', (_name, pin, writes, seen) => {
    const nets = new NetSet();
    const m = new Machine({ timing: { model: 'instruction' } }, { nets });
    m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    let covered = 100 * US;
    const other = new BoundaryDriver('other', 1, () => covered);
    nets.attach(nets.pinNet(0, pin), other);
    m.bus.write(RCC + 0x18, 4, APB2);
    m.bus.write(RCC + 0x1c, 4, 1 | (1 << 21));
    for (const [addr, v] of writes) m.bus.write(addr, 4, v);
    other.set(covered, Drive.HIGH);
    const schedule = m.sched.schedule.bind(m.sched);
    let planned = 0;
    m.sched.schedule = (...e) => {
      if (++planned > 1000) throw new Error('the same look is planned for ever');
      schedule(...e);
    };
    m.runUntil(m.time.firstCycleAtOrAfter(150 * US));
    covered = 200 * US;
    m.runUntil(m.time.firstCycleAtOrAfter(190 * US));
    expect(seen(m)).toBe(true);
  });
});
