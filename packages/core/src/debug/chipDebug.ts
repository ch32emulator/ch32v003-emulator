// Debug API of one chip (ZADANI.md §10.1). One API for the UI and the GDB stub: registers, memory
// (reads through `peek`, no side effects), breakpoints (a flag in the decode cache), step, halt, resume
// and reset with optional halt. Every change a debugger makes is reported to `journal` so the board can
// record it in the input journal (ZADANI.md §7.1).
import { FLASH_BASE, FLASH_SIZE, RAM_BASE, RAM_SIZE } from '../bus/memmap';
import { CpuState, HaltReason } from '../cpu/cpu';
import { CSR } from '../cpu/csr';
import type { Machine, RunResult } from '../machine';

/** Debugger-visible registers: x0–x15 are 0…15, the program counter is 16 (GDB numbering, §10.3). */
export const REG_PC = 16;
export const REG_COUNT = 17;

/** ABI names of x0–x15 (RV32E) followed by `pc`. */
export const REG_NAMES: readonly string[] = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'pc'];

/** CSRs shown by the UI (all of them are readable without side effects or warnings). */
export const DEBUG_CSRS: ReadonlyArray<{ readonly name: string; readonly addr: number }> = [
  { name: 'mstatus', addr: CSR.MSTATUS },
  { name: 'mtvec', addr: CSR.MTVEC },
  { name: 'mscratch', addr: CSR.MSCRATCH },
  { name: 'mepc', addr: CSR.MEPC },
  { name: 'mcause', addr: CSR.MCAUSE },
  { name: 'mtval', addr: CSR.MTVAL },
  { name: 'intsyscr', addr: CSR.INTSYSCR },
  { name: 'dbgmcu_cr', addr: CSR.DBGMCU_CR },
];

export type JournalWrite =
  | { readonly kind: 'writeMemory'; readonly addr: number; readonly bytes: Uint8Array }
  | { readonly kind: 'writeRegister'; readonly index: number; readonly value: number }
  | { readonly kind: 'reset'; readonly halt: boolean }
  | { readonly kind: 'flashWrite'; readonly addr: number; readonly bytes: Uint8Array };

export class DebugError extends Error {}

export class ChipDebug {
  /** Set by the board: records debugger changes with the board time of the cut. */
  journal: ((entry: JournalWrite) => void) | null = null;
  private readonly bps = new Map<number, number>();

  constructor(private readonly m: Machine) {}

  // ------------------------------------------------------------ state

  get halted(): boolean {
    return this.m.cpu.state === CpuState.HALTED;
  }
  get haltReason(): number {
    return this.m.cpu.haltReason;
  }

  // -------------------------------------------------------- registers

  /** x0–x15 and the pc (17 values, unsigned). */
  readRegisters(): number[] {
    const out = new Array<number>(REG_COUNT);
    const r = this.m.cpu.regs;
    for (let i = 0; i < 16; i++) out[i] = r[i]! >>> 0;
    out[REG_PC] = this.m.cpu.pc >>> 0;
    return out;
  }

  readRegister(index: number): number {
    if (index < 0 || index >= REG_COUNT) throw new DebugError(`no register ${index}`);
    return index === REG_PC ? this.m.cpu.pc >>> 0 : this.m.cpu.regs[index]! >>> 0;
  }

  /** Write x1–x15 or the pc. A write to x0 is ignored. */
  writeRegister(index: number, value: number): void {
    if (index < 0 || index >= REG_COUNT) throw new DebugError(`no register ${index}`);
    if (index === REG_PC) this.m.cpu.pc = (value & ~1) >>> 0;
    else if (index !== 0) this.m.cpu.regs[index] = value | 0;
    this.journal?.({ kind: 'writeRegister', index, value: value >>> 0 });
  }

  /** The CSRs of `DEBUG_CSRS` by name. */
  readCsrs(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const c of DEBUG_CSRS) out[c.name] = this.m.cpu.csrRead(c.addr) >>> 0;
    return out;
  }

  // ----------------------------------------------------------- memory

  /** Read without side effects (peripherals answer through `peek`); unmapped bytes read as 0. */
  readMemory(addr: number, len: number): Uint8Array {
    return this.m.bus.peekBytes(addr >>> 0, len);
  }

  /**
   * Write memory like a debugger: SRAM directly, flash like a programmer (allowed only while the chip is
   * halted, A-025), everything else through the bus at the natural width so peripheral side effects happen.
   */
  writeMemory(addr: number, bytes: Uint8Array): void {
    addr >>>= 0;
    const end = addr + bytes.length;
    const bus = this.m.bus;
    const ro = (addr - RAM_BASE) >>> 0;
    const fo = addr < FLASH_SIZE ? addr : (addr - FLASH_BASE) >>> 0;
    if (ro < RAM_SIZE && ro + bytes.length <= RAM_SIZE) {
      bus.writeRamDirect(ro, bytes);
      this.journal?.({ kind: 'writeMemory', addr, bytes: bytes.slice() });
    } else if (fo < FLASH_SIZE && fo + bytes.length <= FLASH_SIZE) {
      if (!this.halted) throw new DebugError('flash can be written by the debugger only while the chip is halted');
      bus.writeFlashDirect(fo, bytes);
      this.journal?.({ kind: 'flashWrite', addr, bytes: bytes.slice() });
    } else {
      let a = addr;
      while (a < end) {
        const left = end - a;
        const w = (a & 3) === 0 && left >= 4 ? 4 : (a & 1) === 0 && left >= 2 ? 2 : 1;
        let v = 0;
        for (let i = w - 1; i >= 0; i--) v = ((v << 8) | bytes[a - addr + i]!) >>> 0;
        bus.write(a, w, v);
        a += w;
      }
      this.journal?.({ kind: 'writeMemory', addr, bytes: bytes.slice() });
    }
  }

  /**
   * Apply an entry of the input journal again (a replay, a session, §7.4): the same effect the debugger had, not recorded, and a flash
   * write is applied also while the chip runs (the journal says it was halted when the write happened).
   */
  applyJournal(e: JournalWrite): void {
    const journal = this.journal;
    this.journal = null;
    try {
      switch (e.kind) {
        case 'writeMemory':
          this.writeMemory(e.addr, e.bytes);
          break;
        case 'writeRegister':
          this.writeRegister(e.index, e.value);
          break;
        case 'reset':
          this.resetChip({ halt: e.halt });
          break;
        case 'flashWrite': {
          const addr = e.addr >>> 0;
          this.m.bus.writeFlashDirect(addr < FLASH_SIZE ? addr : (addr - FLASH_BASE) >>> 0, e.bytes);
          break;
        }
      }
    } finally {
      this.journal = journal;
    }
  }

  // ------------------------------------------------------ breakpoints

  addBreakpoint(addr: number): void {
    addr >>>= 0;
    this.m.cpu.addBreakpoint(addr);
    this.bps.set(this.m.cpu.cacheIndex(addr), addr);
  }

  removeBreakpoint(addr: number): void {
    addr >>>= 0;
    this.m.cpu.removeBreakpoint(addr);
    this.bps.delete(this.m.cpu.cacheIndex(addr));
  }

  hasBreakpoint(addr: number): boolean {
    return this.bps.has(this.m.cpu.cacheIndex(addr >>> 0));
  }

  breakpoints(): number[] {
    return [...this.bps.values()].sort((a, b) => a - b);
  }

  // -------------------------------------------------------------- run

  /** Stop the chip where it is (between instructions). */
  halt(reason: number = HaltReason.PAUSE): void {
    this.m.cpu.halt(reason);
  }

  resume(): void {
    this.m.cpu.resume();
  }

  /** Execute one instruction (including an interrupt entry) and stay halted with reason STEP. */
  step(): RunResult {
    return this.m.step();
  }

  /** Reset the chip like SYSRESET; with `halt` it stops before the first instruction (`monitor reset halt`). */
  resetChip(opts: { halt?: boolean } = {}): void {
    this.m.resetChip('software');
    if (opts.halt === true) this.m.cpu.halt(HaltReason.RESET);
    this.journal?.({ kind: 'reset', halt: opts.halt === true });
  }
}
