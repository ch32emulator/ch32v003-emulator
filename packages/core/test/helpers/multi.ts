// Helpers for tests of boards with several chips (ZADANI.md §13, M8).
import { Board } from '../../src/board/board';
import type { BoardConfig } from '../../src/board/board';
import type { MachineConfig } from '../../src/machine';
import { utf8Decode } from '../../src/util/utf8';
import { firmware } from './machine';

export interface ChipDef {
  readonly id: string;
  readonly elf: string;
  readonly cfg?: MachineConfig;
}

export interface MultiBoard {
  readonly board: Board;
  /** Confirmed console output of a chip (cumulative). */
  text(chipId: string): string;
  /** Value of a 32-bit global variable of the firmware of `chipId`. */
  word(chipId: string, symbol: string): number;
}

export function multiBoard(chips: readonly ChipDef[], nets: BoardConfig['nets'], cfg: Partial<BoardConfig> = {}): MultiBoard {
  const board = new Board({
    ...cfg,
    chips: chips.map((c) => ({ chipId: c.id, timing: { model: 'calibrated' as const }, ...c.cfg })),
    nets,
  });
  chips.forEach((c, i) => board.chips[i]!.loadElf(firmware(c.elf)));
  const out = new Map<string, number[]>();
  const collect = (): void => {
    for (const o of board.takeConfirmedOutput()) {
      let a = out.get(o.chipId);
      if (!a) out.set(o.chipId, (a = []));
      a.push(...o.bytes);
    }
  };
  return {
    board,
    text: (id) => (collect(), utf8Decode(out.get(id) ?? [])),
    word: (id, symbol) => {
      const m = board.chip(id);
      const a = m.symbolAddress(symbol);
      if (a === undefined) throw new Error(`no symbol ${symbol} in the firmware of ${id}`);
      return m.bus.peek(a, 4) >>> 0;
    },
  };
}

/** Two chips talking over USART1: A.TX → B.RX and B.TX → A.RX (default mapping PD5 = TX, PD6 = RX). */
export const PING_NETS: BoardConfig['nets'] = [
  { id: 'AB', pins: ['A.PD5', 'B.PD6'] },
  { id: 'BA', pins: ['B.PD5', 'A.PD6'] },
];

/** N chips in a ring: chip k sends to chip k+1. */
export function ringNets(n: number): NonNullable<BoardConfig['nets']> {
  const out: Array<{ id: string; pins: string[] }> = [];
  for (let k = 0; k < n; k++) out.push({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % n}.PD6`] });
  return out;
}

export function ringChips(n: number): ChipDef[] {
  return Array.from({ length: n }, (_, k) => ({ id: `c${k}`, elf: k === 0 ? 'uart_ring_head.elf' : 'uart_ring_node.elf' }));
}

/** Everything a run leaves behind: the histories of all drivers of all nets, the console texts, the final states of the chips. */
export function fingerprint(b: Board): string {
  const nets = b.nets.nets.map((n) => n.drivers.map((d) => ('saveState' in d ? JSON.stringify((d as unknown as { saveState(): unknown }).saveState()) : d.name)).join('|'));
  const chips = b.chips.map((c) => JSON.stringify({ cycles: c.cpu.cycles, pc: c.cpu.pc, regs: Array.from(c.cpu.regs), ram: Array.from(c.bus.ram8) }));
  return JSON.stringify({ nets, chips });
}

