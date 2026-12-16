// A one-chip board at 20 MHz (a cycle is exactly 50 ns, instruction model) with the register helpers of the peripheral tests.
import { Board } from '../../src/board/board';
import type { BoardConfig } from '../../src/board/board';
import type { ComponentSpec } from '../../src/components/component';
import type { Machine } from '../../src/machine';

export const RCC = 0x40021000;
export const NS = 50;

export interface Rig {
  board: Board;
  m: Machine;
  w(addr: number, v: number): void;
  r(addr: number): number;
  /** Peek (no side effects, no event processing). */
  pk(addr: number): number;
  /** Run the board for `cycles` cycles of the chip 0. */
  run(cycles: number): void;
  now(): number;
}

export function makeRig(o: { components?: ComponentSpec[]; nets?: BoardConfig['nets']; chips?: number; vdd?: number; seed?: number; part?: string } = {}): Rig {
  const board = new Board({
    chips: Array.from({ length: o.chips ?? 1 }, (_, i) => ({ chipId: `chip${i}`, timing: { model: 'instruction' as const }, ramInit: { mode: 'zero' as const }, clock: { hsiHz: 20_000_000 }, ...(o.vdd ? { vdd: o.vdd } : {}), ...(o.part !== undefined ? { part: o.part } : {}) })),
    components: o.components ?? [],
    nets: o.nets ?? [],
  });
  const m = board.chips[0]!;
  for (const c of board.chips) {
    c.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    c.bus.write(RCC + 4, 4, 0); // HCLK = HSI = 20 MHz
  }
  return {
    board, m,
    w: (a, v) => m.bus.write(a, 4, v),
    r: (a) => m.bus.read(a, 4),
    pk: (a) => m.bus.peek(a, 4),
    run: (cycles) => void board.runUntilTime(Math.round(m.timeNs + cycles * NS)),
    now: () => m.cpu.cycles,
  };
}
