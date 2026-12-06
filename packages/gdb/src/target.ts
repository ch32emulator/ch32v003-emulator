// What the GDB session needs from one chip (ZADANI.md §10.1–§10.4). The implementation over the board is
// `BoardTarget`; tests use their own.

/** Signals of the stop replies (§10.3): SIGINT for a pause / Ctrl-C, SIGTRAP for breakpoints and steps, SIGABRT for a fault. */
export const SIGINT = 2;
export const SIGTRAP = 5;
export const SIGABRT = 6;

export interface StopInfo {
  readonly signal: number;
  readonly reason: 'breakpoint' | 'step' | 'interrupt' | 'ebreak' | 'reset' | 'fault' | 'replay-begin';
}

export interface GdbTarget {
  readonly chipId: string;
  /**
   * A client connected: the chip is halted and held by the session (§10.2); `onStop` is called whenever a running
   * chip stops (breakpoint, ebreak, pause, fault). Returns the state the client sees at the beginning.
   */
  attach(onStop: (info: StopInfo) => void): StopInfo;
  /** The client left (`D`, closed connection): the hold is released, the chip continues with the board. */
  detach(): void;
  readRegisters(): number[];
  writeRegisters(values: readonly number[]): void;
  readRegister(index: number): number;
  writeRegister(index: number, value: number): void;
  readMemory(addr: number, len: number): Uint8Array;
  /** Throws on a failure (flash while running, …); flash writes go to the journal (A-025). */
  writeMemory(addr: number, bytes: Uint8Array): void;
  setBreakpoint(addr: number): void;
  clearBreakpoint(addr: number): void;
  /** Continue: the chip runs until it stops (reported through `onStop`). */
  resume(): void;
  /**
   * Execute one instruction; the stop is returned. `null`: the step cannot complete now (another chip stopped the board first, or a session
   * of another chip holds it): it is reported through `onStop` when it is done (ZADANI.md §10.4).
   */
  step(): StopInfo | null;
  /** Ctrl-C: stop at the nearest batch boundary; reported through `onStop` with SIGINT. */
  interrupt(): void;
  /** `monitor reset`: reset the chip like SYSRESET; with `halt` it stays stopped before the first instruction. */
  resetChip(halt: boolean): void;
  /** `monitor halt`. */
  halt(): StopInfo;
  /** Is the chip stopped right now? */
  readonly halted: boolean;
  /**
   * Reverse debugging (M15, ZADANI.md §7.4, packets `bs` / `bc`): present only on a target whose board records the run. `reverseStep` goes
   * into the cut before the last step of this chip, `reverseContinue` to the last breakpoint hit of ANY chip; both answer at once (the
   * board replays inside the call). A stop at the beginning of the recording is `reason: 'replay-begin'`. Throws `Error` with the reason
   * when reverse debugging is not available (switched off, nothing recorded yet).
   */
  readonly canReverse?: boolean;
  reverseStep?(): StopInfo;
  reverseContinue?(): StopInfo;
  /** One line about the recording for `monitor recording`. */
  recording?(): string;
  /**
   * `monitor elf <path>`: load the ELF (or Intel HEX / BIN by extension) from an absolute path on this computer into the chip, like
   * Open ELF… in the app (flash, symbols, source lines, a cold start of the chip), and leave the chip halted before the first instruction,
   * held by the session. Returns a line for the client; throws `Error` with a readable reason (no such file, not absolute, not an ELF).
   */
  loadFile?(file: string): string;
}
