// Target description of the CH32V003 for GDB (ZADANI.md §10.3, A-009): RV32E with 16 integer registers and the pc,
// the feature `org.gnu.gdb.riscv.cpu` of GDB's RISC-V port (gdb/features/riscv/32bit-cpu.xml reduced to x0–x15;
// GDB ≥ 12 accepts the RV32E set, see gdb/riscv-tdep.c `riscv_gdbarch_init`). Register numbers are the order of the `g` packet.
const NAMES = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5'];
// ABI names x8/x9 are s0/s1; `fp` is the usual alias of s0 (GDB shows it as "fp" through the register group `general`)
const TYPES: Record<string, string> = { ra: 'code_ptr', sp: 'data_ptr', gp: 'data_ptr', tp: 'data_ptr', s0: 'data_ptr' };

export const TARGET_XML = [
  '<?xml version="1.0"?>',
  '<!DOCTYPE target SYSTEM "gdb-target.dtd">',
  '<target version="1.0">',
  '  <architecture>riscv:rv32e</architecture>',
  '  <feature name="org.gnu.gdb.riscv.cpu">',
  ...NAMES.map((n, i) => `    <reg name="${n}" bitsize="32" type="${TYPES[n] ?? 'int'}" regnum="${i}"/>`),
  '    <reg name="pc" bitsize="32" type="code_ptr" regnum="16"/>',
  '  </feature>',
  '</target>',
  '',
].join('\n');
