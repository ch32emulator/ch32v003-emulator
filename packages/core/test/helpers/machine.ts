import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Machine } from '../../src/machine';
import type { MachineConfig } from '../../src/machine';
import { wordsToBytes } from './asm';

const here = path.dirname(fileURLToPath(import.meta.url));

export const firmware = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(path.resolve(here, '../../../../firmware/prebuilt', name)));

/** A machine with the given program (32-bit words) at flash address 0. */
export function machineWith(words: readonly number[], cfg: MachineConfig = {}): Machine {
  const m = new Machine({ timing: { model: 'instruction' }, ...cfg });
  m.bus.writeFlashDirect(0, wordsToBytes(words));
  return m;
}

/** Advance chip time without executing instructions (peripheral tests). */
export function advance(m: Machine, cycles: number): void {
  const target = m.cpu.cycles + cycles;
  m.sched.runDue(target);
  m.cpu.cycles = target;
}

export const w32 = (m: Machine, addr: number, v: number): void => m.bus.write(addr, 4, v);
export const r32 = (m: Machine, addr: number): number => m.bus.read(addr, 4);
