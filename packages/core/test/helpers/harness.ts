// Test harness: builds a bus + scheduler + CPU, loads programs, runs them.
import { WarningLog } from '../../src/assumptions';
import { Bus } from '../../src/bus/bus';
import { partOf } from '../../src/chips';
import { Cpu, StopReason } from '../../src/cpu/cpu';
import type { RunFunctions } from '../../src/cpu/cpu';
import { DISPATCH } from '../../src/cpu/dispatch';
import { Scheduler } from '../../src/scheduler/scheduler';
import { CalibratedTimingModel, InstructionTimingModel } from '../../src/timing/model';
import type { TimingModel } from '../../src/timing/model';
import { defaultTimingTable } from '../../src/timing';
import { wordsToBytes } from './asm';

/** The chip of the CPU tests. */
export const CHIP = partOf('CH32V003F4P6').chip;
export const FLASH_BASE = CHIP.memory.flash.base;
export const FLASH_SIZE = CHIP.memory.flash.size;
export const RAM_BASE = CHIP.memory.sram.base;
export const RAM_SIZE = CHIP.memory.sram.size;

export interface Rig {
  cpu: Cpu;
  bus: Bus;
  sched: Scheduler;
  warnings: WarningLog;
}

export interface RigOptions {
  run?: RunFunctions;
  strict?: boolean;
  timing?: 'instruction' | 'calibrated' | TimingModel;
  haltOnEbreak?: boolean;
  xw?: boolean;
}

export function makeRig(opts: RigOptions = {}): Rig {
  const warnings = new WarningLog();
  const bus = new Bus(CHIP.memory, warnings);
  const sched = new Scheduler();
  const t = opts.timing ?? 'instruction';
  const timing: TimingModel =
    t === 'instruction' ? new InstructionTimingModel() : t === 'calibrated' ? new CalibratedTimingModel(defaultTimingTable(), CHIP.memory) : t;
  const cpu = new Cpu(bus, sched, timing, opts.run ?? DISPATCH[CHIP.core.name]!, {
    core: CHIP.core,
    strict: opts.strict ?? false,
    haltOnEbreak: opts.haltOnEbreak ?? false,
    xw: opts.xw ?? true,
  });
  return { cpu, bus, sched, warnings };
}

/** Write bytes at a flash (0x0 / 0x0800_0000) or SRAM address, invalidating the cache. */
export function loadBytes(bus: Bus, addr: number, bytes: Uint8Array): void {
  if (addr >= RAM_BASE) bus.writeRamDirect(addr - RAM_BASE, bytes);
  else bus.writeFlashDirect(addr & (FLASH_SIZE - 1), bytes);
}

export function loadWords(bus: Bus, addr: number, words: readonly number[]): void {
  loadBytes(bus, addr, wordsToBytes(words));
}

/** Run until the limit; returns the stop reason. */
export function run(rig: Rig, cycles: number): number {
  return rig.cpu.runUntil(rig.cpu.cycles + cycles);
}

/** Run a program (words at address 0) that ends with ebreak; returns registers after halt. */
export function runProgram(words: readonly number[], opts: RigOptions = {}, maxCycles = 100000): Rig {
  const rig = makeRig({ haltOnEbreak: true, ...opts });
  loadWords(rig.bus, 0, words);
  rig.cpu.reset();
  const r = rig.cpu.runUntil(maxCycles);
  if (r !== StopReason.HALTED) throw new Error(`program did not halt (stop reason ${r}, pc=0x${rig.cpu.pc.toString(16)})`);
  return rig;
}

export const reg = (rig: Rig, n: number): number => rig.cpu.regs[n]!;
export { StopReason };
