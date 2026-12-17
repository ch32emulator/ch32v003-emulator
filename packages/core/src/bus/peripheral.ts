// Peripheral interface on the bus (ZADANI.md §5.4).

import type { StateArchive, Stateful } from '../snapshot/state';
import type { Bus } from './bus';

export interface Peripheral extends Stateful {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  read8(offset: number): number;
  read16(offset: number): number;
  read32(offset: number): number;
  write8(offset: number, value: number): void;
  write16(offset: number, value: number): void;
  write32(offset: number, value: number): void;
  /** Debugger read without side effects (ZADANI.md §10.1). */
  peek8(offset: number): number;
  peek16(offset: number): number;
  peek32(offset: number): number;
  /** The block lies in the flash array (option bytes, system flash, chip information): a read waits while the controller works (CH32V003, `read.option`). */
  readonly inFlash?: true;
  /**
   * Optional interruptible-read hook (ZADANI.md §5.4, §6.4): called before `read*`. Return true,
   * after setting `bus.syncNetId` / `bus.syncTimeNs`, when the value depends on a net whose
   * history is not yet valid at the time of this access. It MUST NOT change any state.
   */
  syncCheck?(offset: number, width: number, bus: Bus): boolean;
  /**
   * Optional (ZADANI.md §6.4, docs/CAUSAL.md rule 5): does the effect of this write depend on the input nets of the chip up to now? It does when it switches on, moves or changes something that
   * reacts to a net without a read (EXTI, a timer input, a serial receiver, a trigger pin): the level it starts with and the edges before the write must be known. Such a write of the CPU or of
   * the DMA waits until the other drivers have come so far, and the slice ends behind it. Too often `true` is only slow. It MUST NOT change any state.
   */
  touchesInputs?(offset: number, width: number, value: number): boolean;
  reset(): void;
  // `visitState` (Stateful): the state as named, typed fields for snapshots (ZADANI.md §5.2 bod 7, §7.1, snapshot/state.ts)
}

/**
 * Convenience base class for 32-bit register blocks: 8/16-bit accesses are
 * composed from `read32` / `write32` (read-modify-write through `peek32`).
 * Registers with side effects on read or write must override the narrow
 * accessors (ZADANI.md §5.4).
 */
export abstract class Peripheral32 implements Peripheral {
  abstract readonly name: string;
  abstract readonly base: number;
  abstract readonly size: number;
  abstract read32(offset: number): number;
  abstract write32(offset: number, value: number): void;
  abstract peek32(offset: number): number;
  abstract reset(): void;
  abstract visitState(a: StateArchive): void;

  read8(offset: number): number {
    return (this.read32(offset & ~3) >>> ((offset & 3) << 3)) & 0xff;
  }
  read16(offset: number): number {
    return (this.read32(offset & ~3) >>> ((offset & 2) << 3)) & 0xffff;
  }
  write8(offset: number, value: number): void {
    const sh = (offset & 3) << 3;
    const w = offset & ~3;
    this.write32(w, ((this.peek32(w) & ~(0xff << sh)) | ((value & 0xff) << sh)) | 0);
  }
  write16(offset: number, value: number): void {
    const sh = (offset & 2) << 3;
    const w = offset & ~3;
    this.write32(w, ((this.peek32(w) & ~(0xffff << sh)) | ((value & 0xffff) << sh)) | 0);
  }
  peek8(offset: number): number {
    return (this.peek32(offset & ~3) >>> ((offset & 3) << 3)) & 0xff;
  }
  peek16(offset: number): number {
    return (this.peek32(offset & ~3) >>> ((offset & 2) << 3)) & 0xffff;
  }
}
