// TimingModel interface (ZADANI.md §5.11.1): pure function of the decoded
// instruction and chip state; own state (M2: prefetch buffer) belongs to the
// chip state and the snapshot.
import { OpClass } from '../cpu/ops';
import { TimingValues, timingTableHash } from './table';
import type { TimingTable } from './table';

export type TimingKind = 'instruction' | 'calibrated';

export interface TimingModelState {
  readonly kind: TimingKind;
}

export interface TimingModel {
  readonly kind: TimingKind;
  /** Fingerprint of the timing table; empty for the instruction model. */
  readonly tableHash: string;
  /** Cycles of the instruction itself for `cls` (an `OpClass`) and form `len` (2 or 4 bytes). */
  execCycles(cls: number, len: number): number;
  /** Extra cycles of every taken branch / jal / jalr / mret (pipeline refill). */
  readonly takenPenalty: number;
  /** Cycles charged for entering a synchronous exception (interrupt latency: M6). */
  readonly trapCycles: number;
  saveState(): TimingModelState;
  loadState(state: TimingModelState): void;
}

/** Instruction model: one cycle per instruction, the fastest reference (ZADANI.md §5.11.1). */
export class InstructionTimingModel implements TimingModel {
  readonly kind = 'instruction' as const;
  readonly tableHash = '';
  readonly takenPenalty = 0;
  readonly trapCycles = 1;
  execCycles(_cls: number, _len: number): number {
    return 1;
  }
  saveState(): TimingModelState {
    return { kind: this.kind };
  }
  loadState(state: TimingModelState): void {
    if (state.kind !== this.kind) throw new Error(`timing model mismatch: ${state.kind} vs ${this.kind}`);
  }
}

// Parameter IDs by operation class: [16-bit form, 32-bit form]. Strings only.
const NONE = null;
const PARAM_BY_CLASS: ReadonlyArray<readonly [string | null, string | null]> = (() => {
  const t: Array<readonly [string | null, string | null]> = [];
  t[OpClass.ALU] = ['exec.alu.c16', 'exec.alu.c32'];
  t[OpClass.SHIFT] = ['exec.shift.c16', 'exec.shift.c32'];
  t[OpClass.UPPER] = ['exec.upper.c16', 'exec.upper.c32'];
  t[OpClass.BRANCH_NT] = ['exec.branch.nt.c16', 'exec.branch.nt.c32'];
  t[OpClass.BRANCH_T] = ['exec.branch.t.c16', 'exec.branch.t.c32'];
  t[OpClass.JAL] = ['exec.jal.c16', 'exec.jal.c32'];
  t[OpClass.JALR] = ['exec.jalr.c16', 'exec.jalr.c32'];
  t[OpClass.LOAD] = ['exec.load.c16', 'exec.load.c32'];
  t[OpClass.STORE] = ['exec.store.c16', 'exec.store.c32'];
  t[OpClass.CSR] = [NONE, 'exec.csr.c32'];
  t[OpClass.MRET] = [NONE, 'exec.mret.c32'];
  t[OpClass.ECALL_EBREAK] = ['exec.ecall.c16', 'exec.ecall.c32'];
  t[OpClass.FENCE] = [NONE, 'exec.fence.c32'];
  t[OpClass.WFI] = [NONE, 'exec.wfi.c32'];
  return t;
})();

/**
 * Calibrated model: structure in code, all numbers in the table
 * (ZADANI.md §5.11.1, §5.11.2). M1 covers execution by class and taken
 * control transfers; fetch and data accesses join in M2.
 */
export class CalibratedTimingModel implements TimingModel {
  readonly kind = 'calibrated' as const;
  readonly tableHash: string;
  readonly takenPenalty: number;
  readonly trapCycles: number;
  private readonly values: TimingValues;

  constructor(readonly table: TimingTable) {
    this.values = new TimingValues(table);
    this.tableHash = timingTableHash(table);
    this.takenPenalty = this.values.value('ctrl.flush');
    this.trapCycles = this.values.value('ctrl.trap');
  }

  execCycles(cls: number, len: number): number {
    const ids = PARAM_BY_CLASS[cls];
    if (!ids) throw new Error(`no timing parameter for operation class ${cls}`);
    // A 16-bit form of a class that only exists as 32-bit (e.g. csr) cannot occur;
    // fall back to the 32-bit parameter defensively.
    const id = (len === 2 ? ids[0] : ids[1]) ?? ids[1] ?? ids[0];
    if (id == null) throw new Error(`no timing parameter for class ${cls} len ${len}`);
    return this.values.value(id);
  }

  saveState(): TimingModelState {
    return { kind: this.kind };
  }
  loadState(state: TimingModelState): void {
    if (state.kind !== this.kind) throw new Error(`timing model mismatch: ${state.kind} vs ${this.kind}`);
  }
}
