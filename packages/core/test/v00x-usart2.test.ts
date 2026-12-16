// M22 (faze/F10): USART2 of the CH32V005/006/007 as the second instance of the USART class (own events, base 0x40004400, IRQ 39, clock APB2 bit 13, remapping PCFR1 [22:20]):
// examples_x00x/dual_usart (both ports transmit at once), a loopback between the two ports on one chip, and causal = lockstep with a second chip as the sender.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { diffBoards } from './helpers/compare';
import { utf8Decode } from '../src/util/utf8';
import { firmware } from './helpers/machine';
import { decodeUart } from './helpers/uart';

const MS = 1_000_000;
const PART = 'CH32V006F8P7';
const RCC = 0x40021000;
const AFIO = 0x40010000;
const USART1 = 0x40013800;
const USART2 = 0x40004400;
const GPIOD = 0x40011400;

describe('examples_x00x/dual_usart on the CH32V006 (USART1 PD5, USART2 PD2 with the remapping 3)', () => {
  it.each(['calibrated', 'instruction'] as const)('both ports print their banner and "tick N via USARTn" lines at 115200 Bd (%s model)', (model) => {
    const b = new Board({ chips: [{ chipId: 'chip0', part: PART, timing: { model } }] });
    b.chips[0]!.loadElf(firmware('x00x_dual_usart_ch32v006.elf'));
    b.runUntilTime(2300 * MS);
    const text = (pin: string): string => {
      const frames = decodeUart(b, 0, pin, 115200, 2300 * MS);
      expect(frames.every((f) => f.ok), pin).toBe(true);
      return utf8Decode(frames.map((f) => f.byte));
    };
    const one = text('PD5');
    const two = text('PD2');
    expect(one.startsWith('\r\nCH32V00x dual_usart example\r\nUSART1 ready\r\ntick 0 via USART1\r\n')).toBe(true);
    expect(two.startsWith('\r\nCH32V00x dual_usart example\r\nUSART2 ready\r\ntick 0 via USART2\r\n')).toBe(true);
    expect(one).toContain('tick 2 via USART1');
    expect(two).toContain('tick 2 via USART2');
    // the example enables both receivers and nothing is wired to PD6 and PD3: the rule check says so (M23), and nothing else
    expect(b.warnings().filter((w) => w.id !== 'A-016').map((w) => [w.id, w.message.split(' listens')[0]])).toEqual([['ERC-007', 'USART1 RX'], ['ERC-007', 'USART2 RX']]);
  }, 240_000);
});

/** One chip with the registers set by the test (no firmware): USART1 and USART2 in a loopback, TX1 → RX2 and TX2 → RX1. */
function loopback(cfg: Partial<BoardConfig> = {}) {
  const b = new Board({ ...cfg, chips: [{ chipId: 'chip0', part: PART, timing: { model: 'instruction' } }], nets: [{ id: 'a', pins: ['chip0.PD5', 'chip0.PD3'] }, { id: 'b', pins: ['chip0.PD2', 'chip0.PD6'] }] });
  const m = b.chips[0]!;
  const w = (a: number, v: number): void => m.bus.write(a, 4, v);
  const r = (a: number): number => m.bus.read(a, 4);
  m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  w(RCC + 0x18, (1 << 0) | (1 << 5) | (1 << 13) | (1 << 14)); // AFIO, GPIOD, USART2, USART1
  w(AFIO + 0x0c, 3 << 20); // USART2_RM = 3: TX PD2, RX PD3
  w(GPIOD + 0, 0x44444444);
  w(GPIOD + 0, (r(GPIOD) & ~((0xf << 20) | (0xf << 8))) | (0xb << 20) | (0xb << 8)); // PD5 and PD2: AF push-pull 50 MHz
  for (const u of [USART1, USART2]) {
    w(u + 8, 417);
    w(u + 0xc, (1 << 13) | (1 << 3) | (1 << 2) | (1 << 5) | (1 << 4)); // UE, TE, RE, RXNEIE, IDLEIE
  }
  return { b, m, w, r };
}

describe('USART2 as a second instance', () => {
  it('the registers are at 0x40004400, reset like USART1 (STATR 0xC0), gated by the clock APB2PCENR bit 13 and held in reset by APB2PRSTR bit 13', () => {
    const b = new Board({ chips: [{ chipId: 'chip0', part: PART, timing: { model: 'instruction' } }] });
    const m = b.chips[0]!;
    expect(m.bus.peek(USART2, 4)).toBe(0xc0);
    m.bus.write(RCC + 0x18, 4, 1 << 13);
    m.bus.write(USART2 + 8, 4, 0x1234);
    expect(m.bus.peek(USART2 + 8, 4)).toBe(0x1234);
    expect(m.bus.peek(USART1 + 8, 4)).toBe(0); // the other instance is not touched
    m.bus.write(RCC + 0x0c, 4, 1 << 13);
    expect(m.bus.peek(USART2 + 8, 4)).toBe(0);
    expect(b.warnings().some((x) => x.id === 'W-UNSUPPORTED')).toBe(false);
  });

  it('a byte sent by USART1 arrives in USART2 (RXNE, DATAR) and the answer of USART2 arrives in USART1, both at once; the IRQ of USART2 is 39', () => {
    const { b, m, w, r } = loopback();
    m.bus.write(0xe000e100 + 4, 4, 1 << (39 - 32)); // PFIC enable of IRQ 39
    w(USART1 + 4, 0x55);
    w(USART2 + 4, 0xa3);
    b.runUntilTime(3 * MS); // HCLK after the reset = 8 MHz: a frame at BRR = 417 lasts 520 µs
    expect(r(USART2) & (1 << 5)).not.toBe(0); // RXNE
    expect(r(USART1) & (1 << 5)).not.toBe(0);
    expect(m.bus.peek(0xe000e000 + 0x24, 4) & (1 << (39 - 32))).not.toBe(0); // pending IRQ 39 (PFIC IPR2 bit 7)
    expect(r(USART2 + 4)).toBe(0x55);
    expect(r(USART1 + 4)).toBe(0xa3);
    expect(r(USART2) & (1 << 5)).toBe(0); // reading DATAR cleared RXNE
  });

  it('causal = lockstep: USART2 of a CH32V006 talks to USART1 of a CH32V003 (both directions), for several lengths of the batch', () => {
    // no firmware: the registers are written by the test, the chips only loop; PD2 (TX of USART2, remapping 3) → PD6 (RX of USART1) and PD5 (TX of USART1) → PD3 (RX of USART2)
    const mk = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const b = new Board({ scheduler, batchNs, chips: [{ chipId: 'a', part: PART, timing: { model: 'instruction' } }, { chipId: 'b', part: 'CH32V003F4P6', timing: { model: 'instruction' } }], nets: [{ id: 'ab', pins: ['a.PD2', 'b.PD6'] }, { id: 'ba', pins: ['b.PD5', 'a.PD3'] }] });
      for (const c of b.chips) c.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0));
      const [a, c] = b.chips;
      const w = (m: typeof a, addr: number, v: number): void => m!.bus.write(addr, 4, v);
      w(a, RCC + 0x18, (1 << 0) | (1 << 5) | (1 << 13));
      w(a, AFIO + 0x0c, 3 << 20);
      w(a, GPIOD, 0x44444444);
      w(a, GPIOD, (0x44444444 & ~(0xf << 8)) | (0xb << 8));
      w(a, USART2 + 8, 417);
      w(a, USART2 + 0xc, (1 << 13) | (1 << 3) | (1 << 2));
      w(c, RCC + 0x18, (1 << 0) | (1 << 5) | (1 << 14));
      w(c, GPIOD, 0x44444444);
      w(c, GPIOD, (0x44444444 & ~(0xf << 20)) | (0xb << 20));
      w(c, USART1 + 8, 417);
      w(c, USART1 + 0xc, (1 << 13) | (1 << 3) | (1 << 2));
      return b;
    };
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): { board: Board; got: number[] } => {
      const board = mk(scheduler, batchNs);
      const [a, c] = board.chips;
      a!.bus.write(USART2 + 4, 4, 0x4b);
      board.runUntilTime(2 * MS); // the idle frame behind TE, then the byte: 22 bits of 52 µs
      c!.bus.write(USART1 + 4, 4, c!.bus.peek(USART1 + 4, 4) + 1); // answer: the received byte + 1
      board.runUntilTime(4 * MS);
      return { board, got: [c!.bus.peek(USART1 + 4, 4), a!.bus.peek(USART2 + 4, 4), a!.bus.peek(USART2, 4) & 0x20] };
    };
    const ref = run('lockstep', 1000);
    expect(ref.got).toEqual([0x4b, 0x4c, 0x20]);
    for (const batch of [1000, 7919, 50_000]) {
      const x = run('causal', batch);
      expect(x.got).toEqual(ref.got);
      expect(diffBoards(x.board, run('lockstep', batch).board)).toBeNull();
    }
  }, 60_000);
});
