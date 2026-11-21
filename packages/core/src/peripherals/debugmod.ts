// Debug module data registers (ZADANI.md §8.1 "Debug schránka"): DMDATA0/1 and the
// sentinel. In M2 only the storage exists (ch32fun's SetupDebugPrintf, ch32fun.c:1821-1826,
// writes them during SystemInit); the emulated host that acknowledges printf is M3.
// The registers survive a chip reset (A-020).
import { Peripheral32 } from '../bus/peripheral';

export interface DebugModuleState {
  dmdata0: number;
  dmdata1: number;
}

export class DebugModule extends Peripheral32 {
  readonly name = 'DebugModule';
  readonly base = 0xe00000f0;
  readonly size = 0x10;
  dmdata0 = 0;
  dmdata1 = 0;
  /** DMSTATUS_SENTINEL reads 0 when a debugger is attached (ch32fun.h:1104, A-019). */
  debuggerAttached = true;

  peek32(off: number): number {
    if (off === 0x4) return this.dmdata0 >>> 0;
    if (off === 0x8) return this.dmdata1 >>> 0;
    if (off === 0xc) return this.debuggerAttached ? 0 : 1;
    return 0;
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  write32(off: number, value: number): void {
    if (off === 0x4) this.dmdata0 = value | 0;
    else if (off === 0x8) this.dmdata1 = value | 0;
  }
  /** A chip reset does not clear DMDATA0/1 (A-020). */
  reset(): void {}
  /** Power-on clears them. */
  powerOn(): void {
    this.dmdata0 = 0;
    this.dmdata1 = 0;
  }
  saveState(): DebugModuleState {
    return { dmdata0: this.dmdata0, dmdata1: this.dmdata1 };
  }
  loadState(state: unknown): void {
    const s = state as DebugModuleState;
    this.dmdata0 = s.dmdata0;
    this.dmdata1 = s.dmdata1;
  }
}
