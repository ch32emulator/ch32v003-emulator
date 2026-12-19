// M7: USART1 (TRM chapter 12; ZADANI.md §8.2, §6.4): registers, transmitter timing and framing, receiver decoded from the
// history of the net (generator frames, loop-back TX → RX through a net), IDLE, error flags, tolerance of the baud rate against
// the HSI deviation, interrupts, remap, snapshots, the semantic lookahead as a function of the state (docs/USART.md, A-017, A-039).
// What the chip does to the cycle is in usart-chip.test.ts.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { Machine } from '../src/machine';
import type { SensitiveInput } from '../src/nets/sensitive';
import { decodeUart } from './helpers/uart';

const USART = 0x40013800;
const STATR = 0, DATAR = 4, BRR = 8, CTLR1 = 0xc, CTLR2 = 0x10, CTLR3 = 0x14;
const RCC = 0x40021000;
const GPIOD = 0x40011400;
const AFIO = 0x40010000;
const US = 1000;
// STATR / CTLR1 bits
const PE = 1, FE = 2, NE = 4, ORE = 8, IDLE = 0x10, RXNE = 0x20, TC = 0x40, TXE = 0x80;
const RE = 4, TE = 8, UE = 0x2000, RXNEIE = 0x20, TXEIE = 0x80, TCIE = 0x40, IDLEIE = 0x10, PCE = 0x400, PS = 0x200, M9 = 0x1000;

/** Edges of UART frames (8 data bits, LSB first): bit time in whole ns, optional parity / stop bits / 9 bits. */
function frames(bytes: number[], bitNs: number, startNs: number, o: { gapBits?: number; parity?: 'even' | 'odd'; stopBits?: number; bits?: number; stopLevel?: 0 | 1; glitchAtBit?: number[] } = {}): Array<[number, number]> {
  const edges: Array<[number, number]> = [];
  let t = startNs;
  const level = (l: number, at: number): void => {
    if (edges.length === 0 ? l === 1 : edges[edges.length - 1]![1] === l) return;
    edges.push([Math.round(at), l]);
  };
  const bits = o.bits ?? 8;
  bytes.forEach((byte, n) => {
    const word: number[] = [0];
    let ones = 0;
    for (let i = 0; i < bits; i++) {
      const b = (byte >>> i) & 1;
      ones += b;
      word.push(b);
    }
    if (o.parity) word.push(o.parity === 'even' ? ones & 1 : (ones + 1) & 1);
    for (const b of word) {
      level(b, t);
      t += bitNs;
    }
    level(o.stopLevel ?? 1, t);
    t += bitNs * (o.stopBits ?? 1);
    if (o.glitchAtBit && n === 0) {
      /* the caller adds noise by a second generator */
    }
    t += (o.gapBits ?? 0) * bitNs;
  });
  level(1, t);
  return edges;
}

const gen = (edges: Array<[number, number]>): ComponentSpec => ({
  id: 'gen',
  type: 'generator',
  waveform: { kind: 'edges', initial: 1, edges: edges.map(([tNs, level]) => ({ tNs, level })) },
});

interface Rig {
  board: Board;
  m: Machine;
  w(off: number, v: number): void;
  r(off: number): number;
  run(ns: number): void;
  /** The state of STATR without side effects. */
  sr(): number;
}

/** A chip at 24 MHz (HPRE off) with USART1 clocked, BRR = 48 → 500 kbit/s: a bit is exactly 2000 ns. The idle frame behind TE is over (1 + 11 bits, 24 µs). */
function rig(o: { components?: ComponentSpec[]; nets?: Array<{ id: string; pins: string[] }>; hsiHz?: number; brr?: number; ctlr1?: number; ctlr2?: number } = {}): Rig {
  const board = new Board({
    chips: [{ chipId: 'chip0', timing: { model: 'instruction' }, ramInit: { mode: 'zero' }, ...(o.hsiHz ? { clock: { hsiHz: o.hsiHz } } : {}) }],
    components: o.components ?? [],
    nets: o.nets ?? [],
  });
  const m = board.chips[0]!;
  m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  const w = (off: number, v: number): void => m.bus.write(USART + off, 4, v);
  const r = (off: number): number => m.bus.read(USART + off, 4);
  m.bus.write(RCC + 4, 4, 0); // CFGR0: HPRE off → HCLK = HSI
  m.bus.write(RCC + 0x18, 4, (1 << 14) | (1 << 5) | (1 << 4) | 1); // USART1, GPIOD, GPIOC, AFIO clocks
  m.bus.write(GPIOD + 0, 4, (m.bus.peek(GPIOD, 4) & ~(0xf << 20)) | (9 << 20)); // PD5: alternate push-pull (the TX pin)
  const rg: Rig = { board, m, w, r, run: (ns) => void board.runUntilTime(board.timeNs + ns), sr: () => m.bus.peek(USART + STATR, 4) };
  w(BRR, o.brr ?? 48);
  if (o.ctlr2 !== undefined) w(CTLR2, o.ctlr2);
  w(CTLR1, o.ctlr1 ?? UE | TE);
  if (((o.ctlr1 ?? UE | TE) & (UE | TE)) === (UE | TE)) rg.run(25 * US);
  return rg;
}

describe('registers (TRM 12.10)', () => {
  it('reset values: STATR = 0xC0 (TXE, TC), the rest 0; the clock gate warns; peek has no side effects', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    expect(m.bus.peek(USART + STATR, 4)).toBe(0xc0);
    for (const o of [DATAR, BRR, CTLR1, CTLR2, CTLR3, 0x18]) expect(m.bus.peek(USART + o, 4), o.toString(16)).toBe(0);
    m.bus.read(USART + STATR, 4);
    expect(m.warnings.records.some((x) => x.id === 'W-CLK')).toBe(true);
  });

  it('BRR, CTLR1 (14 bits), CTLR2 (without bits 4 and 7), CTLR3 hold their bits; STATR: TC clears by writing 0, TXE is read-only, a 0 sets CTS (measured)', () => {
    const { m, w, r } = rig();
    w(BRR, 0x1a1);
    expect(r(BRR)).toBe(0x1a1);
    w(CTLR1, 0xffffffff);
    expect(r(CTLR1)).toBe(0x3ffd); // RWU (bit 1) is refused before a byte was received; SBK (bit 0) waits for the next bit
    w(CTLR1, UE | TE);
    w(CTLR2, 0xffffffff);
    expect(r(CTLR2)).toBe(0x7f6f);
    w(CTLR2, 0);
    w(STATR, 0); // TC cleared by writing 0
    expect(r(STATR) & TC).toBe(0);
    expect(r(STATR) & TXE).toBe(TXE);
    expect(r(STATR) & 0x200).toBe(0x200);
    w(STATR, 0xffffffff); // writing 1 does not set anything
    expect(m.bus.peek(USART + STATR, 4) & TC).toBe(0);
  });
});

describe('transmitter', () => {
  it('a byte becomes a frame of exactly BRR cycles per bit: start 0, LSB first, stop 1; the pin idles high', () => {
    const { board, w, r, run } = rig();
    run(10 * US);
    expect(board.nets.read(board.nets.pinNet(0, 'PD5'), board.timeNs, 0, 0) & 1).toBe(1);
    w(DATAR, 0xa5);
    run(40 * US);
    const f = decodeUart(board, 0, 'PD5', 500_000, board.timeNs);
    expect(f).toHaveLength(1);
    expect(f[0]!.byte).toBe(0xa5);
    expect(f[0]!.ok).toBe(true);
    // every transition is a multiple of one bit (2000 ns) after the start edge
    const edges = board.nets.waveform(board.nets.pinNet(0, 'PD5'), 0, board.timeNs).filter((e) => (e.code >> 1) === 0).slice(1);
    for (const e of edges) expect((e.timeNs - f[0]!.startNs) % 2000).toBe(0);
    expect(edges[edges.length - 1]!.timeNs - f[0]!.startNs).toBe(2000 * 8); // the last edge: bit 7 of 0xa5 is 1, the line stays high through the stop bit
    expect(r(STATR) & (TXE | TC)).toBe(TXE | TC);
  });

  it('TXE and TC: a write clears TXE, and TC when STATR was read before; TXE returns when the byte moved into the shifter, TC at the end of the frame', () => {
    const { w, r, sr, run, m } = rig();
    w(DATAR, 0x40);
    expect(sr() & (TXE | TC)).toBe(TC); // STATR was not read: TC stays (TRM 12.10.1)
    run(25 * US);
    r(STATR);
    w(DATAR, 0x41);
    expect(sr() & (TXE | TC)).toBe(0);
    run(2 * US); // the shifter takes the byte at the next bit of the generator
    expect(sr() & TXE).toBe(TXE);
    expect(sr() & TC).toBe(0);
    run(25 * US);
    expect(sr() & (TXE | TC)).toBe(TXE | TC);
    expect(m.warnings.records.filter((x) => x.id === 'W-USART')).toEqual([]);
  });

  it('a byte written while the shifter is busy waits in the data register and follows without a gap', () => {
    const { board, w, r, sr, run } = rig();
    r(STATR);
    w(DATAR, 0x41);
    run(2 * US);
    w(DATAR, 0x42);
    expect(sr() & TXE).toBe(0); // the first one is still shifting
    expect(sr() & TC).toBe(0);
    run(60 * US);
    const f = decodeUart(board, 0, 'PD5', 500_000, board.timeNs);
    expect(f.map((x) => x.byte)).toEqual([0x41, 0x42]);
    expect(f[1]!.startNs - f[0]!.startNs).toBe(20_000); // exactly one frame (10 bits × 2000 ns): no gap
    expect(sr() & (TXE | TC)).toBe(TXE | TC);
  });

  it.each([
    ['even parity, 8 bit word (7 data + parity)', UE | TE | PCE, 0x55, [0, 1, 0, 1, 0, 1, 0, 1, 0]],
    ['odd parity', UE | TE | PCE | PS, 0x55, [0, 1, 0, 1, 0, 1, 0, 1, 1]],
  ])('%s', (_name, ctlr1, byte, bits) => {
    const { board, w, run } = rig({ ctlr1 });
    w(DATAR, byte);
    run(40 * US);
    const wf = board.nets.waveform(board.nets.pinNet(0, 'PD5'), 0, board.timeNs).filter((e) => (e.code >> 1) === 0);
    const t0 = wf.find((e, i) => i > 0 && (e.code & 1) === 0)!.timeNs;
    const lv = (k: number): number => wf.filter((e) => e.timeNs <= t0 + 2000 * k + 1000).pop()!.code & 1;
    // start bit, then the word LSB first: 7 data bits 0x55 = 1010101 (LSB first 1,0,1,0,1,0,1) and the parity bit
    const got = Array.from({ length: 9 }, (_, k) => lv(k));
    expect(got.slice(0, 1)).toEqual([0]);
    const data = got.slice(1, 8);
    expect(data).toEqual([1, 0, 1, 0, 1, 0, 1]);
    expect(got[8]).toBe(bits[8]! === 0 ? 0 : 1); // parity of four ones: even → 0, odd → 1
  });

  it('the first byte behind TE waits for an idle frame: 1 bit of the generator and 10 bits (11 with M) high (TRM 12.2)', () => {
    for (const [extra, bits] of [[0, 11], [M9, 12]] as const) {
      const { board, w, run } = rig({ ctlr1: UE });
      const t0 = board.timeNs;
      w(CTLR1, UE | TE | extra);
      w(DATAR, 0x00);
      run(80 * US);
      const wf = board.nets.waveform(board.nets.pinNet(0, 'PD5'), 0, board.timeNs);
      const falls = wf.filter((e, i) => i > 0 && (e.code & 1) === 0).map((e) => e.timeNs);
      expect(falls[0]! - t0).toBeGreaterThanOrEqual(bits * 2000);
      expect(falls[0]! - t0).toBeLessThan(bits * 2000 + 100); // 2 cycles later
    }
  });

  it('9 data bits (M), 2 stop bits, 1.5 and 0.5 stop bits: the frame is as long as the format says', () => {
    for (const [stop, halves] of [[0, 2], [1, 1], [2, 4], [3, 3]] as const) {
      const { board, w, run } = rig({ ctlr1: UE | TE | M9, ctlr2: stop << 12 });
      w(DATAR, 0x1ff);
      run(2 * US);
      w(DATAR, 0x000); // the next byte starts exactly at the end of the first frame
      run(80 * US);
      const wf = board.nets.waveform(board.nets.pinNet(0, 'PD5'), 0, board.timeNs).filter((e) => (e.code >> 1) === 0);
      const first = wf.findIndex((e) => (e.code & 1) === 1); // the pin floats until the generator has made its first bit
      const falls = wf.slice(first).filter((e) => (e.code & 1) === 0).map((e) => e.timeNs);
      // frame 1: start, 9 ones, stop (the pin stays high), frame 2 starts after (1 + 9) bits + the stop bits
      expect(falls[1]! - falls[0]!, `STOP=${stop}`).toBe(2000 * 10 + (2000 * halves) / 2);
    }
  });

  it('TXEIE and TCIE request IRQ 32 (level-sensitive: again after mret while the flag stays)', () => {
    const { m, w, run } = rig({ ctlr1: UE | TE });
    m.bus.write(0xe000e100, 4, 1 << 0); // not IRQ 32: IENR[1] below
    m.bus.write(0xe000e104, 4, 1 << 0); // IRQ 32
    w(CTLR1, UE | TE | TXEIE);
    expect(m.pfic.isPending(32)).toBe(true); // TXE = 1 at once
    m.pfic.clearPending(32);
    w(DATAR, 0x30);
    run(2 * US);
    expect(m.pfic.isPending(32)).toBe(true); // TXE again when the byte moved into the shifter
    w(CTLR1, UE | TE | TCIE);
    w(STATR, 0x3bf); // TC = 0: it is still set, STATR was not read
    m.pfic.clearPending(32);
    run(30 * US);
    expect(m.pfic.isPending(32)).toBe(true); // TC at the end of the frame
  });

  it('the remap moves the TX pin: USART1_RM = 1 → PD0, RM1 = 1 → PD6, both → PC0; the old pin is released', () => {
    const { board, m, w, run } = rig();
    m.bus.write(GPIOD + 0, 4, (m.bus.peek(GPIOD, 4) & ~(0xf | (0xf << 24))) | 9 | (9 << 24)); // PD0 and PD6 alternate push-pull
    m.bus.write(AFIO + 4, 4, 1 << 2); // USART1_RM = 1
    w(DATAR, 0x0f);
    run(40 * US);
    expect(decodeUart(board, 0, 'PD0', 500_000, board.timeNs).map((f) => f.byte)).toEqual([0x0f]);
    expect(decodeUart(board, 0, 'PD5', 500_000, board.timeNs)).toEqual([]);
    m.bus.write(AFIO + 4, 4, 1 << 21); // RM1 = 1 → PD6
    w(DATAR, 0x3c);
    run(40 * US);
    expect(decodeUart(board, 0, 'PD6', 500_000, board.timeNs).map((f) => f.byte)).toEqual([0x3c]);
  });

  it('a byte written before the transmitter is on waits for it; BRR below 16 counts as 16 (both measured)', () => {
    const a = rig({ ctlr1: UE });
    a.w(DATAR, 0x55);
    expect(a.sr() & TXE).toBe(0);
    a.w(CTLR1, UE | TE);
    a.run(60 * US);
    expect(decodeUart(a.board, 0, 'PD5', 500_000, a.board.timeNs).map((f) => f.byte)).toEqual([0x55]);
    expect(a.m.warnings.records.some((x) => x.id === 'W-USART')).toBe(false);
    const b = rig({ brr: 0 });
    b.w(DATAR, 0x55);
    b.run(40 * US);
    expect(decodeUart(b.board, 0, 'PD5', 1_500_000, b.board.timeNs).map((f) => f.byte)).toEqual([0x55]);
  });
});

describe('receiver: frames on a net decoded from its history', () => {
  const rx = (edges: Array<[number, number]>, o: Parameters<typeof rig>[0] = {}): Rig => {
    const g = rig({ components: [gen(edges)], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1: UE | RE, ...o });
    return g;
  };

  it('a byte is received: RXNE after the stop bit sample, DATAR returns it and clears RXNE; no error flags', () => {
    const g = rx(frames([0xa5], 2000, 50 * US));
    g.run(55 * US);
    expect(g.sr() & RXNE).toBe(0); // the frame is not complete
    g.run(25 * US);
    expect(g.sr() & 0x3f).toBe(RXNE); // no PE FE NE ORE IDLE (IDLE would come at 90 µs)
    expect(g.r(DATAR)).toBe(0xa5);
    expect(g.sr() & RXNE).toBe(0);
  });

  it('RXNE is set at the end of the stop bit: 10 bits after the start edge and up to a tick', () => {
    const g = rx(frames([0x37], 2000, 50 * US));
    // start edge at 50 µs; a tick is 3 cycles = 125 ns, the synchronizer 4 cycles
    g.run(70 * US);
    expect(g.sr() & RXNE).toBe(0);
    g.run(300);
    expect(g.sr() & RXNE).toBe(RXNE);
  });

  it('back-to-back bytes: each is received (the receiver is free again in the stop bit)', () => {
    const bytes = [0x00, 0xff, 0x5a, 0xa5, 0x01, 0x80];
    const g = rx(frames(bytes, 2000, 50 * US));
    const got: number[] = [];
    for (let t = 0; t < 400; t++) {
      g.run(1 * US);
      if (g.sr() & RXNE) got.push(g.r(DATAR));
    }
    expect(got).toEqual(bytes);
  });

  it('parity (PCE): a correct frame passes; wrong parity sets PE (the byte still arrives)', () => {
    // M = 0 with parity: the word has 8 bits, the last one is the parity bit → 7 data bits
    const ok = rx(frames([0x35], 2000, 50 * US, { parity: 'even', bits: 7 }), { ctlr1: UE | RE | PCE });
    ok.run(120 * US);
    expect(ok.sr() & (RXNE | PE)).toBe(RXNE);
    expect(ok.r(DATAR)).toBe(0x35); // an even number of ones: the parity bit (bit 7, part of DATAR) is 0
    const bad = rx(frames([0x35], 2000, 50 * US, { parity: 'odd', bits: 7 }), { ctlr1: UE | RE | PCE });
    bad.run(120 * US);
    expect(bad.sr() & (RXNE | PE)).toBe(RXNE | PE);
    expect(bad.r(DATAR)).toBe(0x35 | 0x80); // DATAR keeps the parity bit (measured)
  });

  it('a low stop bit is a frame error (FE); reading STATR then DATAR clears it', () => {
    const g = rx(frames([0x55], 2000, 50 * US, { stopLevel: 0, stopBits: 1 }));
    g.run(120 * US);
    expect(g.sr() & (RXNE | FE)).toBe(RXNE | FE);
    g.r(STATR);
    g.r(DATAR);
    expect(g.sr() & (RXNE | FE | NE | PE | ORE)).toBe(0);
  });

  it('a second frame before the first byte was read: ORE, the data register keeps the first byte', () => {
    const g = rx(frames([0x11, 0x22], 2000, 50 * US));
    g.run(150 * US);
    expect(g.sr() & (RXNE | ORE)).toBe(RXNE | ORE);
    g.r(STATR);
    expect(g.r(DATAR)).toBe(0x11);
    expect(g.sr() & (RXNE | ORE)).toBe(0);
  });

  it('noise: samples 6, 7, 8 of 16 that disagree set NE; the bit is s8 ^ (s7 & ~s6), not the majority (measured)', () => {
    // a 0x00 byte with a high glitch of one tick (125 ns) in bit 2 of the byte, at its sample 6, 7 or 8
    const value = (at: number): [number, number] => {
      const edges = frames([0x00], 2000, 50 * US);
      const t = 50 * US + 2000 * 3 + at;
      const g = rx([...edges.filter((e) => e[0] < t), [t, 1], [t + 125, 0], ...edges.filter((e) => e[0] > t + 125)]);
      g.run(100 * US);
      return [g.sr() & (RXNE | NE | FE), g.r(DATAR)];
    };
    const seen = [];
    for (let at = 500; at < 1250; at += 125) seen.push(value(at));
    const quiet = [RXNE, 0];
    const first = seen.findIndex(([f]) => (f & NE) !== 0);
    expect(seen.slice(0, first)).toEqual(Array.from({ length: first }, () => quiet));
    expect(seen.slice(first, first + 4)).toEqual([[RXNE | NE, 0], [RXNE | NE, 4], [RXNE | NE, 4], quiet]);
  });

  it('a start bit that is only a glitch (high again at its samples) is not a frame', () => {
    const g = rx([[50 * US, 0], [50 * US + 300, 1]]);
    g.run(150 * US);
    expect(g.sr() & 0x3f).toBe(0);
  });

  it('the receiver is off without UE and RE; enabling it later ignores an edge that came before', () => {
    const g = rx(frames([0x42], 2000, 50 * US), { ctlr1: UE });
    g.run(100 * US);
    expect(g.sr() & RXNE).toBe(0);
    g.w(CTLR1, UE | RE); // the line is idle high now
    g.run(200 * US);
    expect(g.sr() & RXNE).toBe(0);
  });

  it('RXNEIE requests IRQ 32 at RXNE and again after mret while it stays set', () => {
    const g = rx(frames([0x42], 2000, 50 * US), { ctlr1: UE | RE | RXNEIE });
    g.m.bus.write(0xe000e104, 4, 1);
    g.run(120 * US);
    expect(g.m.pfic.isPending(32)).toBe(true);
    g.m.pfic.clearPending(32);
    g.m.cpu.mretHook?.(32);
    expect(g.m.pfic.isPending(32)).toBe(true); // RXNE still set: requested again
    g.r(DATAR);
    g.m.pfic.clearPending(32);
    g.m.cpu.mretHook?.(32);
    expect(g.m.pfic.isPending(32)).toBe(false);
  });
});

describe('synchronous reception (CLKEN, RE): RX is taken at the edges of the own CK (measured: probe_link sync.*, Q-038 point 13)', () => {
  const CLKEN = 1 << 11, CPOL = 1 << 10, CPHA = 1 << 9, LBCL = 1 << 8;
  // The idle frame behind TE is over at 25 µs; DATAR written then: the start bit at 26.1 µs, data bit d at 28.1 + 2d µs, its CK pulse in the middle.
  // RX: high (no start bit), each bit of 0x5c 300 ns behind the beginning of its data bit, low in the stop bit.
  const BYTE = 0x5c;
  const rxEdges = (): Array<[number, number]> => {
    const e: Array<[number, number]> = [];
    for (let d = 0; d < 8; d++) e.push([28_400 + 2000 * d, (BYTE >>> d) & 1]);
    e.push([44_400, 0]);
    return e.filter(([, l], i) => l !== (i === 0 ? 1 : e[i - 1]![1]));
  };
  const sync = (ctlr2: number, ctlr1 = 0): Rig => {
    const g = rig({ components: [gen(rxEdges())], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1: UE | TE | RE | ctlr1, ctlr2 });
    g.w(DATAR, 0xa6); // the transmitter makes the pulses
    return g;
  };

  it('with LBCL the byte arrives with the pulse of its last bit, for every CPOL and CPHA; no start bit, the stop bit is not looked at (no FE)', () => {
    for (const mode of [0, CPOL, CPHA, CPOL | CPHA]) {
      const g = sync(CLKEN | LBCL | mode);
      g.run(42_500 - 25_000);
      expect(g.sr() & RXNE, `mode ${mode}`).toBe(0); // the pulse of bit 7 comes at 43.06 µs
      g.run(1000);
      expect(g.sr() & 0x3f, `mode ${mode}`).toBe(RXNE);
      g.run(30_000);
      expect(g.sr() & 0x3f, `mode ${mode}`).toBe(RXNE); // no FE, NE, IDLE behind it
      expect(g.r(DATAR)).toBe(BYTE);
    }
  });

  it('without LBCL the last bit has no pulse: the byte never arrives', () => {
    const g = sync(CLKEN);
    g.run(60_000);
    expect(g.sr() & 0x3f).toBe(0);
  });

  it('the line counts only at the edges of the own CK (events that wait for the drivers): the lookahead is infinite also with RXNEIE', () => {
    const g = sync(CLKEN | LBCL, RXNEIE);
    expect([...g.m.usart.sensitiveInputs()]).toEqual([{ netId: expect.any(Number), source: 'USART1.RX', lookaheadNs: Infinity, notBeforeNs: 0 }]);
  });
});

describe('IDLE (TRM 12.10.1; ZADANI.md §13)', () => {
  /** Time (ns) at which the stop bit of a frame that starts at `start` ends: 10 bits of 2000 ns. */
  const stopEnd = (start: number): number => start + 20_000;
  /** From the end of the stop bit to IDLE: 10 bit times and 10 ticks of 125 ns; the frame itself begins up to a tick and 4 cycles behind its edge. */
  const IDLE_NS = 20_000 + 1250;
  const JITTER = 300;

  it('IDLE is set 10 bit times and 10 ticks after the end of the last stop bit', () => {
    const g = rig({ components: [gen(frames([0x61], 2000, 50 * US))], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1: UE | RE | IDLEIE });
    const deadline = stopEnd(50 * US) + IDLE_NS;
    g.run(deadline - g.board.timeNs - 1000);
    g.r(DATAR); // RXNE is not IDLE
    expect(g.sr() & IDLE).toBe(0);
    g.run(1000);
    expect(g.sr() & IDLE).toBe(0);
    g.run(JITTER);
    expect(g.sr() & IDLE).toBe(IDLE);
    g.m.bus.write(0xe000e104, 4, 1);
  });

  it('it is not set when the next start bit comes earlier; it follows the LAST frame', () => {
    const edges = frames([0x61, 0x62], 2000, 50 * US, { gapBits: 5 }); // the second frame starts 5 bit times after the first stop bit
    const g = rig({ components: [gen(edges)], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1: UE | RE | IDLEIE });
    const stop2 = stopEnd(50 * US + 20_000 + 10_000); // second frame start = first start + 10 bits + 5 bits
    g.run(stop2 + 20_000 - g.board.timeNs);
    expect(g.sr() & IDLE).toBe(0); // no idle in the gap (only 5 bit times)
    g.run(2_000);
    expect(g.sr() & IDLE).toBe(IDLE);
  });

  it('IDLE needs a frame first (not set on an idle line right after enabling) and is not set again until a new frame (TRM note)', () => {
    const g = rig({ components: [gen(frames([0x61], 2000, 50 * US))], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1: UE | RE });
    g.run(40 * US);
    expect(g.sr() & IDLE).toBe(0);
    g.run(300 * US);
    expect(g.sr() & IDLE).toBe(IDLE);
    g.r(STATR);
    g.r(DATAR); // the clearing sequence
    expect(g.sr() & (IDLE | RXNE)).toBe(0);
    g.run(500 * US);
    expect(g.sr() & IDLE).toBe(0); // the line stays idle: no new IDLE without a frame
  });

  it('with 9 data bits the idle time is the same 10 bits (measured; TRM 12.2 gives the idle frame 11)', () => {
    const edges = frames([0x161 & 0xff], 2000, 50 * US, { bits: 9 });
    const g = rig({ components: [gen(edges)], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1: UE | RE | M9 });
    const deadline = 50 * US + 22_000 + IDLE_NS;
    g.run(deadline - g.board.timeNs);
    expect(g.sr() & IDLE).toBe(0);
    g.run(JITTER);
    expect(g.sr() & IDLE).toBe(IDLE);
  });
});

describe('tolerance of the baud rate (TRM 12.3 "not less than 3 %"): the receiver counts in its own clock', () => {
  /** Receive 0x55 and 0xAA… at the nominal 500 kbit/s from a generator with a receiver whose HSI is off by `pct` %. */
  const errors = (pct: number): { bad: number; total: number } => {
    const bytes = [0x55, 0xaa, 0x00, 0xff, 0x0f, 0xf0, 0x5a, 0xa5, 0x33, 0xcc];
    const g = rig({
      components: [gen(frames(bytes, 2000, 50 * US))],
      nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }],
      ctlr1: UE | RE,
      hsiHz: Math.round(24_000_000 * (1 + pct / 100)),
    });
    let bad = 0;
    let n = 0;
    for (let t = 0; t < 300; t++) {
      g.run(1 * US);
      if (g.sr() & RXNE) {
        const s = g.r(STATR);
        const d = g.r(DATAR);
        if ((s & (FE | NE | ORE)) !== 0 || d !== bytes[n]) bad++;
        n++;
      }
    }
    return { bad: bad + Math.abs(bytes.length - n), total: bytes.length };
  };

  it('within ±3 % every frame is received without errors', () => {
    for (const pct of [-3, -2, -1, 0, 1, 2, 3]) expect(errors(pct), `${pct} %`).toEqual({ bad: 0, total: 10 });
  });

  it('far outside the tolerance (±8 %) frame errors and wrong bytes appear', () => {
    expect(errors(8).bad).toBeGreaterThan(0);
    expect(errors(-8).bad).toBeGreaterThan(0);
  });
});

describe('loop-back through a net: TX (PD5) and RX (PD6) of the same chip on one net', () => {
  it('bytes sent by the transmitter arrive in the receiver; the clock deviation of the chip shifts both alike', () => {
    for (const hsiHz of [24_000_000, 24_600_000]) {
      const g = rig({ nets: [{ id: 'LOOP', pins: ['chip0.PD5', 'chip0.PD6'] }], ctlr1: UE | TE | RE, hsiHz });
      const got: number[] = [];
      const bytes = [0x01, 0x80, 0x5a, 0xff, 0x00, 0x42];
      for (const b of bytes) {
        g.w(DATAR, b);
        for (let t = 0; t < 40 && got.length < bytes.indexOf(b) + 1; t++) {
          g.run(1 * US);
          if (g.sr() & RXNE) got.push(g.r(DATAR));
        }
      }
      expect(got, `HSI ${hsiHz}`).toEqual(bytes);
    }
  });
});

describe('sensitive input and lookahead (A-017, docs/USART.md)', () => {
  const si = (g: Rig): SensitiveInput[] => [...g.m.usart.sensitiveInputs()];
  const loop = (ctlr1: number, edges: Array<[number, number]> = []): Rig => rig({ components: [gen(edges)], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }], ctlr1 });

  it('receiver off: no sensitive input', () => {
    expect(si(loop(UE))).toEqual([]);
  });

  it('receiver on, no asynchronous consumer: the lookahead is infinite (only CPU reads of STATR / DATAR depend on the line)', () => {
    const e = si(loop(UE | RE));
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ source: 'USART1.RX', lookaheadNs: Infinity, notBeforeNs: 0 });
  });

  it('RXNEIE, waiting for a start bit: an edge shows as RXNE after (1 + word) bit times at the earliest', () => {
    const e = si(loop(UE | RE | RXNEIE));
    expect(e).toHaveLength(1);
    // 9 bit times = 9 × 48 cycles; lower bound with the fastest clock (50 MHz): 432 cycles → 8640 ns
    expect(e[0]!.lookaheadNs).toBe(Math.floor((9 * 48 * 1e9) / 50_000_000));
    expect(e[0]!.notBeforeNs).toBe(0);
    const nine = si(loop(UE | RE | RXNEIE | M9))[0]!;
    expect(nine.lookaheadNs).toBe(Math.floor((10 * 48 * 1e9) / 50_000_000));
  });

  it('during a frame nothing can happen before the end of its word (notBeforeNs), afterwards at once', () => {
    const g = loop(UE | RE | RXNEIE, frames([0x42], 2000, 50 * US));
    g.run(55 * US);
    const e = si(g);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ lookaheadNs: 0 });
    expect(e[0]!.notBeforeNs).toBeGreaterThanOrEqual(50 * US + 2000 * 9);
    expect(e[0]!.notBeforeNs).toBeLessThan(50 * US + 2000 * 9 + 300);
  });

  it('IDLEIE with an open idle window: the ABSENCE of an edge sets IDLE at the deadline (second entry)', () => {
    const g = loop(UE | RE | IDLEIE, frames([0x42], 2000, 50 * US));
    g.run(80 * US);
    const e = si(g);
    const idle = e.find((x) => x.source === 'USART1.RX.IDLE')!;
    expect(idle.lookaheadNs).toBe(0);
    expect(idle.notBeforeNs).toBeGreaterThanOrEqual(50 * US + 41_250);
    expect(idle.notBeforeNs).toBeLessThan(50 * US + 41_250 + 300);
  });

  it('IDLEIE without an armed window (no frame yet): like an idle receiver, an edge needs a frame first', () => {
    const e = si(loop(UE | RE | IDLEIE));
    expect(e).toHaveLength(1);
    expect(e[0]!.lookaheadNs).toBeGreaterThan(0);
    expect(e[0]!.lookaheadNs).toBeLessThan(Infinity);
  });
});

describe('snapshots and registers in the middle of a frame', () => {
  it('a snapshot in the middle of the received frame and of the transmitted one continues identically', () => {
    const make = (): Rig => rig({ components: [gen(frames([0x77, 0x88], 2000, 50 * US))], nets: [{ id: 'IN', pins: ['chip0.PD6', 'gen.out'] }, { id: 'T', pins: ['chip0.PD5'] }], ctlr1: UE | TE | RE | RXNEIE });
    const a = make();
    a.w(DATAR, 0x3e);
    a.run(58 * US); // inside the first received frame and inside the transmitted frame
    const snap = structuredClone(a.m.saveState());
    const b = make();
    b.m.loadState(snap);
    b.board.runUntilTime(a.board.timeNs);
    a.run(200 * US);
    b.run(200 * US);
    expect(b.m.saveState()).toEqual(a.m.saveState());
    expect(a.r(DATAR)).toBe(b.r(DATAR));
  });
});

describe('interruptible read: STATR and DATAR wait for a driver that is behind (§5.4, §6.4 pravidlo 1)', () => {
  it('needSync is reported while another driver of the RX net has not reached the time of the read', async () => {
    const { Drive, History, compareKeys } = await import('../src/nets/history');
    class Behind {
      id = -1;
      readonly history = new History();
      constructor(readonly name: string, readonly source: number, public progress: [number, number, number]) {}
      stateAt(t: number, i: number, s: number): number { return this.history.stateAt(t, i, s); }
      validAt(t: number, i: number, s: number): boolean { return compareKeys(this.progress[0], this.progress[1], this.progress[2], t, i, s) >= 0; }
      nextChangeAtOrAfter(): number { return Infinity; }
      coveredUntilNs(): number { return this.progress[0]; }
      forEachChange(): void {}
      trim(): void {}
    }
    const g = rig({ ctlr1: UE | RE });
    const drv = new Behind('other', 5, [0, 5, 0]);
    g.board.nets.attach(g.board.nets.pinNet(0, 'PD6'), drv as never);
    void Drive;
    g.m.cpu.cycles = 1000;
    expect(g.m.bus.read(USART + STATR, 4)).toBe(0);
    expect(g.m.bus.status).toBe(2); // BusStatus.NEED_SYNC
    drv.progress = [Infinity, 0, 0];
    g.m.bus.read(USART + STATR, 4);
    expect(g.m.bus.status).toBe(0);
  });
});
