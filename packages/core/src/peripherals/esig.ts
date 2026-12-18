// Electronic signature (ch32v003hw.h:197–211, ESIG_BASE 0x1FFFF7E0): flash capacity and UID.
// Read only. The UID of every chip is configurable; the default is derived from the chip
// index (ZADANI.md §5.3).
import { Peripheral32 } from '../bus/peripheral';
import type { PeriphDesc } from '../chips/chip';

export class Esig extends Peripheral32 {
  readonly inFlash = true;
  readonly name: string;
  readonly base: number;
  readonly size: number;

  constructor(
    def: PeriphDesc,
    /** Flash capacity in KB (reads back in FLACAP). */
    private readonly flashKb: number,
    private readonly uid: readonly [number, number, number],
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
  }

  peek32(off: number): number {
    switch (off) {
      case 0x00: return (0xffff0000 | (this.flashKb & 0xffff)) >>> 0; // FLACAP; the half word above it reads 0xffff on the chip (probe_core_a b4.sysend)
      case 0x08: return this.uid[0] >>> 0;
      case 0x0c: return this.uid[1] >>> 0;
      case 0x10: return this.uid[2] >>> 0;
      default: return 0xffffffff; // erased words of the information block (probe_core_a b4.sysend)
    }
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  write32(): void {
    // read-only: ignored
  }
  reset(): void {}
  visitState(): void {} // constants
}
