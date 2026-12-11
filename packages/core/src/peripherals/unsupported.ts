// A peripheral that the chip description lists (`supported: false`) but that this build does not emulate yet (ZADANI.md §8.8, M21: USART2, TIM3, OPA of
// CH32V005/006/007 come with M22): the registers read as 0 and ignore writes. An access is a warning (tolerant mode) or an access fault (strict mode).
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { ChipContext } from './context';
import type { PeriphDesc } from '../chips/chip';
import type { StateArchive } from '../snapshot/state';

export class Unsupported extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
  }

  private touch(access: string, off: number): void {
    this.ctx.warnings.warnAbout(this.name, 'W-UNSUPPORTED', `${access} of ${this.name} + 0x${off.toString(16)}: this build does not emulate ${this.name} of the chip yet`, this.ctx.chipId, this.ctx.cpu.pc);
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(_off?: number): number {
    return 0;
  }

  read32(off: number): number {
    this.touch('read', off);
    return 0;
  }

  write32(off: number, _value?: number): void {
    this.touch('write', off);
  }

  reset(): void {
    /* no state */
  }

  visitState(_a: StateArchive): void {
    /* no state */
  }
}
