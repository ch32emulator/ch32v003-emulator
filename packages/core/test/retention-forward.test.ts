// The memory limits of the histories (ZADANI.md §6.3, §7.1) must not change what the board does: a receiver that is in the middle of a character, a conversion or a
// synchronizer still reads changes from before the cut, so they stay although no checkpoint is as old (`Board.historyNeeds`, docs/REVERSE.md).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { parseSession, sessionToText } from '../src/snapshot/session';
import { add, addi, andi, bne, jal, li, lw, sw, wordsToBytes } from './helpers/asm';
import { describeBoard } from './helpers/compare';
import { PING_NETS, multiBoard, ringChips, ringNets } from './helpers/multi';
import type { ChipDef } from './helpers/multi';

const MS = 1_000_000;
const US = 1000;

/** The state of the board without the histories (they are what the limits cut) and the insertion counters. */
const stateOf = (b: Board): Record<string, string> => Object.fromEntries(Object.entries(describeBoard(b)).filter(([k]) => !k.startsWith('net ')));
/** The levels of all nets now. */
const levels = (b: Board): number[] => b.nets.nets.map((n) => b.nets.read(n, b.timeNs, 99, 0));

function expectSame(now: Board, ref: Board, where: string): void {
  const x = stateOf(ref);
  const y = stateOf(now);
  x['levels'] = String(levels(ref));
  y['levels'] = String(levels(now));
  for (const k of Object.keys(x)) if (x[k] !== y[k]) expect(y[k], `${k} at ${ref.timeNs} ns, ${where}`).toBe(x[k]);
}

interface Scenario {
  readonly name: string;
  readonly chips: ChipDef[];
  readonly nets: BoardConfig['nets'];
  readonly ms: number;
  readonly cfg?: Partial<BoardConfig>;
}
const two = (elf: string): ChipDef[] => [{ id: 'A', elf: `${elf}_a.elf` }, { id: 'B', elf: `${elf}_b.elf` }];
const SCENARIOS: Scenario[] = [
  { name: 'uart_ping', chips: two('uart_ping'), nets: PING_NETS, ms: 14 },
  { name: 'uart_ping with variations', chips: two('uart_ping'), nets: PING_NETS, ms: 10, cfg: { profile: 'standalone', seed: 3 } },
  { name: 'uart_ping_idle with DMA', chips: two('uart_ping_idle_dma'), nets: PING_NETS, ms: 14 },
  { name: 'uart_ring of 3 chips', chips: ringChips(3), nets: ringNets(3), ms: 10 },
  { name: 'gpio_exti_handshake', chips: two('gpio_exti_handshake'), nets: [{ id: 'REQ', pins: ['A.PD2', 'B.PD3'] }, { id: 'ACK', pins: ['B.PD2', 'A.PD3'] }], ms: 5 },
  { name: 'bitbang_uart', chips: two('bitbang_uart'), nets: [{ id: 'LINE', pins: ['A.PD0', 'B.PD6'] }], ms: 10 },
];

describe.each(['causal', 'lockstep'] as const)('the run does not depend on the budget of the recording (%s)', (scheduler) => {
  it.each(SCENARIOS)('$name', (s) => {
    // (short batches: the cuts where the histories are trimmed fall into every phase of a character)
    const mk = (budgetBytes: number): Board => multiBoard(s.chips, s.nets, { ...s.cfg, scheduler, batchNs: 130 * US, reverse: { intervalNs: 130 * US, budgetBytes } }).board;
    const ref = mk(1e9);
    const small = [1, 25_000 * s.chips.length, 50_000 * s.chips.length].map((n) => [n, mk(n)] as const);
    while (ref.timeNs < s.ms * MS) {
      ref.runBatch();
      for (const [n, b] of small) {
        b.runBatch();
        expectSame(b, ref, `budget ${n}`);
      }
    }
    expect(small[0]![1].timeline().checkpoints).toBe(1);
    expect(small[0]![1].nets.storedChanges()).toBeLessThan(ref.nets.storedChanges());
  }, 180_000);
});

describe('what starts from the oldest checkpoint', () => {
  // between 6 and 7 ms a character is on the way to both chips
  const mk = (budgetBytes: number): Board => multiBoard(two('uart_ping'), PING_NETS, { batchNs: 50 * US, reverse: { intervalNs: 50 * US, budgetBytes } }).board;

  it('a replay and a session from the middle of a character are the recorded run', () => {
    const ref = mk(1e9);
    ref.runUntilTime(12 * MS);
    let tails = 0;
    for (let t = 6 * MS; t < 7 * MS; t += 150 * US) {
      const b = mk(1);
      b.runUntilTime(t);
      expect(b.timeline().startNs).toBe(t);
      const file = parseSession(sessionToText(b.exportSession()));
      tails += Object.keys(file.start.changes).length;
      const s = Board.fromSession(file);
      // and a session of the session, before it has run
      const again = Board.fromSession(parseSession(sessionToText(s.exportSession())));
      b.seek(t);
      b.resume();
      for (const x of [b, s, again]) {
        x.runUntilTime(12 * MS);
        expectSame(x, ref, `from ${t} ns`);
      }
    }
    expect(tails).toBeGreaterThan(0);
  }, 120_000);

  it('a pin that the user forces in the middle of a character is in the session too', () => {
    const one = (budgetBytes: number): Board => {
      const b = serial({ budgetBytes });
      for (const [k, lv] of [...'101101'].entries()) {
        b.runUntilTime((1000 + 100 * k) * US);
        b.forcePin('c', 'PD6', lv as '0' | '1');
      }
      b.runUntilTime(1550 * US);
      return b;
    };
    const ref = one(1e9);
    const s = Board.fromSession(parseSession(sessionToText(one(1).exportSession())));
    for (let t = 1600 * US; t < 4 * MS; t += 100 * US) {
      ref.runUntilTime(t);
      s.runUntilTime(t);
      expectSame(s, ref, 'session');
    }
  }, 60_000);
});

it('the limit of the histories without a recording (netHistoryMaxEntries) does not change the run either', () => {
  const mk = (netHistoryMaxEntries: number): Board => multiBoard(two('uart_ping'), PING_NETS, { batchNs: 100 * US, netHistoryMaxEntries }).board;
  const ref = mk(1e6);
  const b = mk(2);
  for (let t = 100 * US; t <= 12 * MS; t += 100 * US) {
    ref.runUntilTime(t);
    b.runUntilTime(t);
    expectSame(b, ref, 'limit 2');
  }
  expect(b.nets.storedChanges()).toBeLessThan(ref.nets.storedChanges() / 2);
}, 60_000);

// ------------------------------------------------------------- random lines and registers

const RCC = 0x40021000, AFIO = 0x40010000, EXTI = 0x40010400, GPIOD = 0x40011400, USART1 = 0x40013800, TIM1 = 0x40012c00, TIM2 = 0x40000000, ADC1 = 0x40012400, DMA = 0x40020000;

/**
 * Chip c adds up what it reads from PD4; its USART receives on PD6 (bits of 100 µs), EXTI and TIM2 watch PD4, with long batches the ADC converts PD4 for ever. Chip d puts a PWM of 7.1 µs (with long
 * batches 142 µs) on PD4, so that its edges fall anywhere before a cut. The line PD6 is driven from the UI, at the cuts.
 */
function serial(o: { budgetBytes: number; scheduler?: 'causal' | 'lockstep'; batchNs?: number }): Board {
  const batchNs = o.batchNs ?? 10 * US;
  const b = new Board({
    ...(o.scheduler !== undefined ? { scheduler: o.scheduler } : {}),
    batchNs,
    chips: [
      { chipId: 'c', timing: { model: 'calibrated' }, ramInit: { mode: 'zero' } },
      { chipId: 'd', timing: { model: 'instruction' }, ramInit: { mode: 'zero' }, clock: { hsiHz: 24_200_000 } },
    ],
    nets: [{ id: 'pwm', pins: ['d.PD2', 'c.PD4'] }],
    reverse: { intervalNs: batchNs, budgetBytes: o.budgetBytes },
  });
  const pwm: ReadonlyArray<readonly [number, number]> = [
    [RCC + 4, 0], [RCC + 0x18, (1 << 11) | (1 << 5) | 1], [GPIOD, 0x44444b44], // TIM1, GPIOD, AFIO; PD2 = CH1
    [TIM1 + 0x28, batchNs > 10 * US ? 19 : 0], [TIM1 + 0x2c, 171], [TIM1 + 0x34, 60], [TIM1 + 0x18, 0x60], [TIM1 + 0x20, 1], [TIM1 + 0x44, 0x8000], [TIM1 + 0x14, 1], [TIM1, 1],
  ];
  b.chips[1]!.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  for (const [a, v] of pwm) b.chips[1]!.bus.write(a, 4, v);
  const m = b.chips[0]!;
  const w = (addr: number, v: number): void => m.bus.write(addr, 4, v);
  // x10 += GPIOD->INDR for ever: the input register through its synchronizer (a turn is 7 cycles, a batch 240: it is read at any distance from a cut)
  // (with long batches it only loops: every read waits for the other chip)
  m.bus.writeFlashDirect(0, batchNs > 10 * US ? Uint8Array.of(0x6f, 0, 0, 0) : new Uint8Array(Uint32Array.of(0x40011437, 0x40840413, 0x00042483, 0x00950533, 0x00000013, 0xff5ff06f).buffer));
  w(RCC + 4, 0x1f << 11); // HCLK = HSI, 24 MHz; the slowest clock for the ADC: a conversion takes far longer than its sampling
  w(RCC + 0x14, 1); // DMA1
  w(RCC + 0x18, (1 << 14) | (1 << 9) | (1 << 5) | 1); // USART1, ADC1, GPIOD, AFIO
  w(RCC + 0x1c, 1); // TIM2
  w(GPIOD, 0x44444444);
  w(AFIO + 8, 3 << 8); // EXTI4 = PD4
  w(EXTI + 8, 0x10);
  w(EXTI + 12, 0x10);
  w(TIM2 + 0x18, 0x21); // IC1 = TI1 (PD4), filter
  w(TIM2 + 0x20, 1);
  w(TIM2, 1);
  w(DMA + 8 + 8, ADC1 + 0x4c); // channel 1, circular: the results to SRAM
  w(DMA + 8 + 12, 0x20000100);
  w(DMA + 8 + 4, 256);
  w(DMA + 8, 0x05a1);
  w(ADC1 + 0x34, 7); // PD4
  // (with short batches it is off: a conversion keeps the history that the input register needs)
  if (batchNs > 10 * US) {
    w(ADC1 + 8, 1);
    w(ADC1 + 8, 0x103); // DMA, CONT
    w(ADC1 + 8, 0x103 | (7 << 17) | (1 << 20) | (1 << 22)); // SWSTART
  }
  w(USART1 + 8, 2400);
  w(USART1 + 0x0c, 0x2004); // UE, RE
  return b;
}

describe('random levels on the line and random writes of the USART registers, a budget of one byte', () => {
  // every second seed has a slow line: a character is longer than the reach that every receiver has
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('seed %i', (seed) => {
    let x = seed * 7919;
    const next = (n: number): number => {
      x = (x * 48271) % 2147483647;
      return x % n;
    };
    const slow = seed % 2 === 0;
    const batchNs = slow ? 130 * US : 10 * US;
    const rates = slow ? [40_000, 40_000, 25_000, 60_000, 2400] : [2400, 2400, 480, 9600, 60_000];
    const scheduler = seed === 3 ? 'lockstep' : 'causal';
    const ref = serial({ budgetBytes: 1e9, batchNs, scheduler });
    const b = serial({ budgetBytes: 1, batchNs, scheduler });
    const boards = [ref, b];
    for (const q of boards) q.chips[0]!.bus.write(USART1 + 8, 4, rates[0]!);
    let until = 0;
    for (let k = 0; k < 250; k++) {
      const pick = next(70);
      const n = next(60);
      for (const q of boards) {
        const { bus } = q.chips[0]!;
        const w = (off: number, v: number): void => void bus.write(USART1 + off, 4, v);
        if (pick === 0) w(8, rates[n % 5]!);
        else if (pick === 1) w(0x0c, 0x2004 | [0, 0x10, 0x1000, 0x2][n % 4]!); // IDLEIE, M, RWU
        else if (pick === 2) w(0x10, [0, 0x1000, 0x2000, 0x3000, 0x20, 0x4000][n % 6]!); // stop bits, LBDL, LINEN
        else if (pick === 3) w(0x0c, 0);
        else if (pick === 4) w(0x0c, 0x2004);
        else if (pick === 5) w(0x14, n % 3 === 0 ? 8 : 0); // half duplex
        else if (pick === 6) bus.read(USART1 + 4, 4);
        else if (pick === 7) bus.write(RCC + 0x18, 4, (n % 2) * (1 << 14) + ((1 << 9) | (1 << 5) | 1)); // the clock of the USART
      }
      if (next(3) === 0) {
        const pin = next(5) === 0 ? 'PD5' : 'PD6';
        const lv = next(2) === 0 ? '0' : '1';
        for (const q of boards) q.forcePin('c', pin, lv);
      }
      until += (next(40) === 0 ? 100 + next(150) : 1 + next(12)) * batchNs; // now and then silence, or a long break
      for (const q of boards) q.runUntilTime(until);
      expectSame(b, ref, `seed ${seed}, step ${k}`);
    }
    expect(b.nets.storedChanges()).toBeLessThan(ref.nets.storedChanges() / 10);
  }, 120_000);
});

describe('what a receiver reads from long ago, a budget of one byte', () => {
  const pair = (batchNs?: number): Board[] => [1e9, 1].map((budgetBytes) => serial({ budgetBytes, ...(batchNs !== undefined ? { batchNs } : {}) }));
  const each = (boards: readonly Board[], f: (b: Board) => void): void => boards.forEach(f);

  it('the idle line: a short low pulse several bits ago is a bit that reads 0, the count starts behind it', () => {
    const tick = 156_250; // ns, BRR = 60000
    const idleAt: number[] = [];
    for (const low of [0, 5]) {
      const boards = pair(tick / 5);
      each(boards, (b) => {
        b.chips[0]!.bus.write(USART1 + 8, 4, 60_000);
        b.forcePin('c', 'PD6', '1');
      });
      // a character (0xff), then the pulse in the middle of the third bit of silence
      const edges: Array<readonly [number, '0' | '1']> = [[20, '0'], [36, '1'], ...(low > 0 ? [[20 + 16 * 12 + 5, '0'], [20 + 16 * 12 + 5 + low, '1']] as const : [])];
      for (const [t, lv] of edges) {
        each(boards, (b) => {
          b.runUntilTime(t * tick);
          b.forcePin('c', 'PD6', lv);
        });
      }
      let at = -1;
      for (let t = 220; t < 500; t++) {
        each(boards, (b) => void b.runUntilTime(t * tick));
        expectSame(boards[1]!, boards[0]!, `pulse of ${low} ticks`);
        if (at < 0 && (boards[1]!.chips[0]!.bus.peek(USART1, 4) & 0x10) !== 0) at = t;
      }
      idleAt.push(at);
    }
    expect(idleAt[0]).toBeGreaterThan(0);
    expect(idleAt[1]! - idleAt[0]!).toBeGreaterThan(16);
  }, 60_000);

  it('a slower BRR in the middle of the start bit: the ticks that are over move back', () => {
    for (let high = 4; high < 20; high += 2) {
      for (const wait of [2, 4, 6, 8]) {
        const boards = pair();
        each(boards, (b) => {
          const step = (n: number): void => void b.runUntilTime(b.timeNs + n * 12_500);
          b.chips[0]!.bus.write(USART1 + 8, 4, 4800); // ticks of 12.5 µs
          b.forcePin('c', 'PD6', '0');
          step(60);
          b.forcePin('c', 'PD6', '1');
          step(high);
          b.forcePin('c', 'PD6', '0');
          step(wait);
          b.chips[0]!.bus.write(USART1 + 8, 4, 60_000);
          step(120);
        });
        expectSame(boards[1]!, boards[0]!, `${high} ticks high, BRR after ${wait}`);
      }
    }
  }, 60_000);
});

it('a standby: the lines that move meanwhile, and what the receiver and CTS saw just before it', () => {
  const WFE_DEEP = (1 << 3) | (1 << 2);
  const put = (base: number, list: ReadonlyArray<readonly [number, number]>): number[] => [...li(8, base), ...list.flatMap(([o, v]) => [...li(9, v), sw(9, 8, o)])];
  const setup = [
    ...put(RCC, [[4, 0], [0x18, (1 << 14) | (1 << 5) | 1], [0x1c, 1 << 28], [0x24, 1]]), // USART1, GPIOD, AFIO, PWR, LSI
    ...put(GPIOD, [[0, 0x44b44444]]), // PD5 = TX
    ...put(EXTI, [[4, 0x200], [8, 0x200]]), ...put(0x40007000, [[0, 2], [0x10, 2], [0x0c, 20], [8, 2]]), // the AWU ends the standby
    ...put(USART1, [[8, 480], [0x14, 0x200], [0x0c, 0x200c]]), // 20 µs a bit, CTSE, UE, TE, RE
    ...li(10, 0xe000ed10), ...li(11, WFE_DEEP | (1 << 5)), ...li(12, WFE_DEEP), ...li(14, USART1), ...li(13, 0),
  ];
  const work = [sw(11, 10, 0), sw(12, 10, 0), 0x10500073, 0x10500073, sw(13, 14, 4), lw(15, 14, 0), add(13, 13, 15), lw(15, 14, 4), add(13, 13, 15)];
  // the work goes on for 0 to 255 turns of a loop, so that the standby begins anywhere in a character
  const pause = [andi(9, 13, 255), addi(9, 9, 1), addi(9, 9, -1), bne(9, 0, -4)];
  const body = [...work, ...pause];
  const program = wordsToBytes([...setup, ...body, jal(0, -4 * body.length)]);
  const mk = (budgetBytes: number): Board => {
    const b = new Board({ batchNs: 10 * US, chips: [{ chipId: 'c', ramInit: { mode: 'zero' } }], reverse: { intervalNs: 10 * US, budgetBytes } });
    b.chips[0]!.bus.writeFlashDirect(0, program);
    return b;
  };
  const ref = mk(1e9);
  const b = mk(1);
  let x = 77;
  let stood = 0;
  let most = 0;
  for (let k = 1; k < 12_000; k++) {
    x = (x * 48271) % 2147483647;
    for (const q of [ref, b]) {
      if (x % 3 === 0) q.forcePin('c', (x >> 4) % 2 === 0 ? 'PD6' : 'PD3', (x >> 5) % 2 === 0 ? '0' : '1');
      q.runUntilTime(k * 10 * US);
    }
    if (b.chips[0]!.standing) stood++;
    most = Math.max(most, b.nets.storedChanges());
    if (k % 4 === 0) expectSame(b, ref, `step ${k}`);
  }
  expect(stood).toBeGreaterThan(500);
  expect(b.chips[0]!.cpu.regs[13]).not.toBe(0);
  expect(most).toBeLessThan(400);
}, 120_000);
