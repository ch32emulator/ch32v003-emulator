// Helpers for tests that run real firmware on a chip or a board.
import { Board } from '../../src/board/board';
import type { BoardConfig } from '../../src/board/board';
import { Decoded, decode } from '../../src/cpu/decode';
import { Op } from '../../src/cpu/ops';
import type { Machine } from '../../src/machine';
import { utf8Decode } from '../../src/util/utf8';
import { firmware } from './machine';

/** Address of the instruction after the `jal ra, SystemInit` inside main. */
export function returnFromSystemInit(m: Machine): number {
  const main = m.elf!.symbols.find((s) => s.name === 'main')!;
  const sysinit = m.symbolAddress('SystemInit')!;
  const d = new Decoded();
  for (let a = main.addr; a < main.addr + main.size; ) {
    const lo = m.bus.peek(a, 2);
    const hi = (lo & 3) === 3 ? m.bus.peek(a + 2, 2) : 0;
    decode(lo, hi, d, true);
    if (d.op === Op.JAL && d.rd === 1 && ((a + d.imm) >>> 0) === sysinit) return a + d.len;
    a += d.len;
  }
  throw new Error('call to SystemInit not found in main');
}

export interface FirmwareBoard {
  readonly board: Board;
  /** Console output collected so far (confirmed part only), per chip. */
  text(chipId?: string): string;
  /** Collect confirmed output now. */
  collect(): void;
}

/** A board with one chip per ELF, collecting the confirmed console output. */
export function firmwareBoard(elfs: readonly string[], cfg: Partial<BoardConfig> & { chip?: Record<string, unknown> } = {}): FirmwareBoard {
  const board = new Board({ chips: elfs.map(() => ({ timing: { model: 'calibrated' as const }, ...(cfg.chip ?? {}) })), seed: cfg.seed, batchNs: cfg.batchNs });
  elfs.forEach((name, i) => board.chips[i]!.loadElf(firmware(name)));
  const out = new Map<string, number[]>();
  const collect = (): void => {
    for (const o of board.takeConfirmedOutput()) {
      let a = out.get(o.chipId);
      if (!a) out.set(o.chipId, (a = []));
      a.push(...o.bytes);
    }
  };
  return { board, collect, text: (id = 'chip0') => (collect(), utf8Decode(out.get(id) ?? [])) };
}
