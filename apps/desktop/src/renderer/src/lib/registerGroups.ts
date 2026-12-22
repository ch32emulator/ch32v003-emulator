// The registers of the Registers panel, grouped by what they are for. The roles are those of the RISC-V calling convention for RV32E
// (riscv-elf-psabi-doc, "Integer Register Convention"; RV32E has x0-x15 only). Texts: `registerText` in strings.ts.

/** Index of the pc in `ChipStateEvent.regs` (x0-x15 come before it). */
export const PC_INDEX = 16;

export type RegisterGroupId = 'flow' | 'saved' | 'fixed' | 'arguments' | 'temporaries';

export interface RegisterGroup {
  readonly id: RegisterGroupId;
  /** Indices into `ChipStateEvent.regs`, in the order they are shown. */
  readonly regs: readonly number[];
}

/** Two columns of whole groups: a group reads from top to bottom and is never split between the columns. */
export const REGISTER_COLUMNS: readonly (readonly RegisterGroup[])[] = [
  [
    { id: 'flow', regs: [PC_INDEX, 1, 2] },
    { id: 'saved', regs: [8, 9] },
    { id: 'fixed', regs: [3, 4, 0] },
  ],
  [
    { id: 'arguments', regs: [10, 11, 12, 13, 14, 15] },
    { id: 'temporaries', regs: [5, 6, 7] },
  ],
];

/** `x10` for a0; the pc has no number. */
export const registerNumber = (index: number): string => (index === PC_INDEX ? '' : `x${index}`);
