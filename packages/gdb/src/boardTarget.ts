// The GDB target of one chip of a `Board` (ZADANI.md §10.2–§10.4): halting, stepping and holds go through the
// board's debug API, which is also what the UI uses, so a stop from GDB shows in the UI and a pause from the UI
// shows in GDB. The board's loop is not ours (core has none, §6.6): `RunControl` is the owner of that loop
// (the board driver of the utility process, or a simple loop in tests).
import { HaltReason } from '@ch32v003/core';
import type { Board, BoardEvent } from '@ch32v003/core';
import { SIGABRT, SIGINT, SIGTRAP } from './target';
import type { GdbTarget, StopInfo } from './target';

export interface RunControl {
  /** Let the board run (batches until something stops it). */
  requestRun(): void;
  /** Stop the board at the nearest batch boundary and halt the chips (Ctrl-C from GDB). */
  requestPause(): void;
}

export function stopInfoOf(haltReason: number): StopInfo {
  switch (haltReason) {
    case HaltReason.PAUSE: return { signal: SIGINT, reason: 'interrupt' };
    case HaltReason.STEP: return { signal: SIGTRAP, reason: 'step' };
    case HaltReason.EBREAK: return { signal: SIGTRAP, reason: 'ebreak' };
    case HaltReason.RESET: return { signal: SIGTRAP, reason: 'reset' };
    case HaltReason.FAULT: return { signal: SIGABRT, reason: 'fault' };
    default: return { signal: SIGTRAP, reason: 'breakpoint' };
  }
}

export class BoardTarget implements GdbTarget {
  private onStop: ((info: StopInfo) => void) | null = null;
  private unsubscribe: (() => void) | null = null;
  /** After `resume()` until the chip stops. */
  private waiting = false;

  constructor(
    private readonly board: Board,
    readonly chipId: string,
    private readonly run: RunControl,
  ) {
    board.chip(chipId); // fails early for an unknown chip
  }

  private get chip() {
    return this.board.chip(this.chipId);
  }

  get halted(): boolean {
    return this.chip.debug.halted;
  }

  attach(onStop: (info: StopInfo) => void): StopInfo {
    const b = this.board;
    this.onStop = onStop;
    b.attachSession(this.chipId);
    b.halt(HaltReason.PAUSE, this.chipId); // the chip stops and the session holds it (§10.2)
    // a hold of the UI passes to the session: the session decides when the chip goes on
    if (b.holds().some((h) => h.chipId === this.chipId && h.owner === 'ui')) b.release(this.chipId, 'ui');
    this.unsubscribe = b.onEvent((e: BoardEvent) => {
      if (e.type === 'halted' && e.chipId === this.chipId && this.waiting) {
        this.waiting = false;
        this.onStop?.(stopInfoOf(e.reason));
      }
    });
    return { signal: SIGTRAP, reason: 'interrupt' };
  }

  detach(): void {
    this.waiting = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.onStop = null;
    this.board.detachSession(this.chipId); // releases the hold: the chip continues with the board (§10.4)
    this.run.requestRun();
  }

  readRegisters(): number[] {
    return this.chip.debug.readRegisters();
  }
  writeRegisters(values: readonly number[]): void {
    values.forEach((v, i) => this.chip.debug.writeRegister(i, v));
  }
  readRegister(index: number): number {
    return this.chip.debug.readRegister(index);
  }
  writeRegister(index: number, value: number): void {
    this.chip.debug.writeRegister(index, value);
  }
  readMemory(addr: number, len: number): Uint8Array {
    return this.chip.debug.readMemory(addr, len);
  }
  writeMemory(addr: number, bytes: Uint8Array): void {
    this.chip.debug.writeMemory(addr, bytes);
  }
  setBreakpoint(addr: number): void {
    this.chip.debug.addBreakpoint(addr);
  }
  clearBreakpoint(addr: number): void {
    this.chip.debug.removeBreakpoint(addr);
  }

  resume(): void {
    this.waiting = true;
    this.board.release(this.chipId, 'gdb'); // the chip resumes (a breakpoint at the pc is skipped once)
    this.run.requestRun();
  }

  step(): StopInfo {
    const r = this.board.step(this.chipId, 'gdb');
    if (r.reason === 'halted') return stopInfoOf(r.haltReason);
    return { signal: SIGABRT, reason: 'fault' };
  }

  interrupt(): void {
    this.run.requestPause();
  }

  resetChip(halt: boolean): void {
    this.board.resetChip(this.chipId, { halt });
    if (!halt) {
      this.board.release(this.chipId, 'gdb');
      this.run.requestRun();
    }
  }

  halt(): StopInfo {
    this.board.halt(HaltReason.PAUSE, this.chipId);
    return stopInfoOf(this.chip.cpu.haltReason);
  }
}


