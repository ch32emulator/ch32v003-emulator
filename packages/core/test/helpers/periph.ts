// Test peripheral: 64 x 32-bit registers with a side effect on read (counter).
import { Peripheral32 } from '../../src/bus/peripheral';

export class TestPeripheral extends Peripheral32 {
  readonly name = 'test';
  readonly size = 0x100;
  readonly regs = new Uint32Array(64);
  reads = 0;
  writes = 0;
  constructor(readonly base = 0x4000_9000) {
    super();
  }
  read32(offset: number): number {
    this.reads++;
    return this.regs[offset >> 2]!;
  }
  write32(offset: number, value: number): void {
    this.writes++;
    this.regs[offset >> 2] = value;
  }
  peek32(offset: number): number {
    return this.regs[offset >> 2]!;
  }
  reset(): void {
    this.regs.fill(0);
  }
  saveState(): unknown {
    return { regs: Array.from(this.regs), reads: this.reads, writes: this.writes };
  }
  loadState(s: unknown): void {
    const st = s as { regs: number[]; reads: number; writes: number };
    this.regs.set(st.regs);
    this.reads = st.reads;
    this.writes = st.writes;
  }
}
