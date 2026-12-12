// The GDB target of one chip of a `Board` (ZADANI.md §10.2–§10.4): halting, stepping and holds go through the
// board's debug API, which is also what the UI uses, so a stop from GDB shows in the UI and a pause from the UI
// shows in GDB. The board's loop is not ours (core has none, §6.6): `RunControl` is the owner of that loop
// (the board driver of the utility process, or a simple loop in tests).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { HaltReason } from '@ch32v003/core';
import type { Board, BoardEvent, ReverseOutcome } from '@ch32v003/core';
import { SIGABRT, SIGINT, SIGTRAP } from './target';
import type { GdbTarget, StopInfo } from './target';

export interface RunControl {
  /** Let the board run (batches until something stops it). */
  requestRun(): void;
  /** Stop the board at the nearest batch boundary and halt the chips (Ctrl-C from GDB). */
  requestPause(): void;
  /**
   * `monitor elf`: load a firmware file into a chip the way the owner of the board does it for Open ELF… (the utility process also tells
   * the UI about the new symbols). Without it the target loads into the board itself.
   */
  loadFirmware?(chipId: string, bytes: Uint8Array, name: string, file?: string): void;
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
  /** After `resume()` (or a step that has not completed) until the chip stops. */
  private waiting = false;
  /** Inside `step()`: the stop of this chip is the result of the call, not a message. */
  private stepping = false;
  private stepResult: StopInfo | null = null;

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
      if (e.type !== 'halted') return;
      if (e.chipId === this.chipId) {
        if (!this.waiting) return;
        const info = stopInfoOf(e.reason);
        if (this.stepping) {
          this.stepResult = info;
          return;
        }
        this.waiting = false;
        this.onStop?.(info);
      } else if (this.waiting && !this.stepping && this.board.stopAllSessions && this.board.hasSession(this.chipId)) {
        // mode "stop all sessions" (§10.4, A-014): the stop of another chip stops this one too (SIGINT), the session holds it
        this.board.halt(HaltReason.PAUSE, this.chipId);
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

  step(): StopInfo | null {
    this.waiting = true;
    this.stepping = true;
    this.stepResult = null;
    let r;
    try {
      r = this.board.step(this.chipId, 'gdb');
    } finally {
      this.stepping = false;
    }
    if (this.stepResult !== null) {
      this.waiting = false;
      return this.stepResult;
    }
    if (r.reason === 'timeRange') {
      this.waiting = false;
      return { signal: SIGABRT, reason: 'fault' };
    }
    // another chip stopped the board first, or a session holds another chip: the step goes on when the board runs (§10.4)
    this.run.requestRun();
    return null;
  }

  interrupt(): void {
    if (!this.board.running) {
      // the board stands (some chip is held): Pause of this chip stops IT in the cut where the board stands; the board does not go on (§10.4)
      this.board.halt(HaltReason.PAUSE, this.chipId);
      return;
    }
    this.run.requestPause();
  }

  resetChip(halt: boolean): void {
    this.board.resetChip(this.chipId, { halt });
    if (!halt) {
      this.board.release(this.chipId, 'gdb');
      this.run.requestRun();
    }
  }

  get canReverse(): boolean {
    return this.board.reverseEnabled;
  }

  reverseStep(): StopInfo {
    return this.reverseStop(this.board.reverseStep(this.chipId));
  }

  reverseContinue(): StopInfo {
    return this.reverseStop(this.board.reverseContinue());
  }

  private reverseStop(r: ReverseOutcome): StopInfo {
    if (r.kind === 'unavailable') throw new Error(r.message);
    // the board stands in a cut of the past now; this session sees the chip stopped (a stop of another chip is the stop of the cut: SIGTRAP)
    if (r.kind === 'begin') return { signal: SIGTRAP, reason: 'replay-begin' };
    return r.chipId === this.chipId ? stopInfoOf(r.haltReason) : { signal: SIGTRAP, reason: 'breakpoint' };
  }

  recording(): string {
    const t = this.board.timeline();
    if (!t.enabled) return 'reverse debugging is off for this board';
    const ms = (ns: number): string => `${(ns / 1e6).toFixed(3)} ms`;
    return `recording ${ms(t.startNs)} … ${ms(t.endNs)}, the board stands at ${ms(t.nowNs)}${t.inPast ? ' (in the past)' : ''}, ${t.checkpoints} checkpoints, ${(t.bytes / 1048576).toFixed(1)} MiB`;
  }

  loadFile(file: string): string {
    if (!path.isAbsolute(file)) throw new Error(`'${file}' is not an absolute path (the emulator does not know the working directory of GDB)`);
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(readFileSync(file));
    } catch (e) {
      throw new Error(`cannot read '${file}': ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    const name = path.basename(file);
    // a load is a cold start of the chip (like Open ELF…, ZADANI.md §6.8) and drops its holds; the session keeps the chip: halted before the first instruction (like `monitor reset halt`)
    if (this.run.loadFirmware) this.run.loadFirmware(this.chipId, bytes, name, file);
    else this.board.loadFirmware(this.chipId, bytes, name);
    this.waiting = false;
    this.board.resetChip(this.chipId, { halt: true });
    const elf = this.chip.elf;
    return elf ? `loaded ${name}: ${elf.symbols.length} symbols${elf.lines ? ', source lines' : ''}; chip halted before the first instruction` : `loaded ${name} (no symbols); chip halted before the first instruction`;
  }

  halt(): StopInfo {
    this.board.halt(HaltReason.PAUSE, this.chipId);
    return stopInfoOf(this.chip.cpu.haltReason);
  }
}


