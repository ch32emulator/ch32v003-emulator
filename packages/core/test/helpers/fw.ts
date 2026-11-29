// A one-chip board running a prebuilt firmware, with the console text of the chip (debug printf), for the firmware tests of the peripherals.
import { Board } from '../../src/board/board';
import type { BoardConfig } from '../../src/board/board';
import type { ComponentSpec } from '../../src/components/component';
import { utf8Decode } from '../../src/util/utf8';
import { firmware } from './machine';

export function fw(elf: string, o: { components?: ComponentSpec[]; nets?: BoardConfig['nets']; chip?: Record<string, unknown> } = {}): { board: Board; text(): string } {
  const board = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' }, ...(o.chip ?? {}) }], components: o.components ?? [], nets: o.nets ?? [] });
  board.chips[0]!.loadElf(firmware(elf));
  const out: number[] = [];
  return {
    board,
    text: () => {
      for (const c of board.takeConfirmedOutput()) out.push(...c.bytes);
      return utf8Decode(out);
    },
  };
}

export const MS = 1_000_000;

/** Edges of UART frames (8N1, LSB first): bit time in ns, start time in ns; idle level high. */
export function uartFrames(bytes: number[], bitNs: number, startNs: number, gapBits = 0): Array<{ tNs: number; level: number }> {
  const edges: Array<{ tNs: number; level: number }> = [];
  let t = startNs;
  const level = (l: number, at: number): void => {
    if (edges.length === 0 ? l === 1 : edges[edges.length - 1]!.level === l) return;
    edges.push({ tNs: Math.round(at), level: l });
  };
  for (const byte of bytes) {
    for (const b of [0, ...Array.from({ length: 8 }, (_, i) => (byte >>> i) & 1), 1]) {
      level(b, t);
      t += bitNs;
    }
    t += gapBits * bitNs;
  }
  level(1, t);
  return edges;
}
