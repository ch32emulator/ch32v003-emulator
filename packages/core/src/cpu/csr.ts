// CSR addresses and constants (ZADANI.md §5.8). Verified against the QingKe V2
// Processor Manual V1.1, chapter 7 (Table 7-1, 7-2, 7-5, 7-6) and chapter 3.2.

export const CSR = {
  MSTATUS: 0x300,
  MISA: 0x301,
  MTVEC: 0x305,
  MSCRATCH: 0x340,
  MEPC: 0x341,
  MCAUSE: 0x342,
  /** Not in the manual, read by ch32fun's crash handler: hard-wired to 0 on the chip (A-002). */
  MTVAL: 0x343,
  DCSR: 0x7b0,
  DPC: 0x7b1,
  DSCRATCH0: 0x7b2,
  DSCRATCH1: 0x7b3,
  /** ch32fun reads and writes it (ch32fun.h:819-827); storage only for now (A-011). */
  DBGMCU_CR: 0x7c0,
  INTSYSCR: 0x804,
  MVENDORID: 0xf11,
  MARCHID: 0xf12,
  MIMPID: 0xf13,
  MHARTID: 0xf14,
} as const;

/** mvendorid / mhartid: not in the manual, 0 on the chip (A-007). mimpid comes from the description of the chip. */
export const MVENDORID_VALUE = 0;
export const MHARTID_VALUE = 0;

// mstatus bits (manual Table 7-5)
export const MSTATUS_MIE = 1 << 3;
export const MSTATUS_MPIE = 1 << 7;
/** MPP[12:11] is fixed to 0b11: only Machine mode exists (manual chapter 1.3, Table 7-5). */
export const MSTATUS_MPP = 3 << 11;
export const MSTATUS_MPOP = 1 << 23;
export const MSTATUS_MPPOP = 1 << 24;

// intsyscr bits (manual chapter 3.2)
export const INTSYSCR_HWSTKEN = 1;
export const INTSYSCR_INESTEN = 2;
export const INTSYSCR_EABIEN = 4;
/** Only these bits exist: bit 3, which ch32fun writes too (ch32fun.c:1149-1150), reads back as 0 (A-004, HWCHECK.INTSYSCR). */
export const INTSYSCR_STORED_MASK = 0x7;
/** mtvec keeps the base in [31:10] and the mode in [1:0]; bits 9:2 read as 0 (A-021, HWCHECK.MTVEC_MASK). */
export const MTVEC_MASK = 0xfffffc03;

/** Exception codes (manual Table 2-1). */
export const Cause = {
  INSN_MISALIGNED: 0,
  INSN_ACCESS: 1,
  ILLEGAL: 2,
  BREAKPOINT: 3,
  LOAD_MISALIGNED: 4,
  LOAD_ACCESS: 5,
  STORE_MISALIGNED: 6,
  STORE_ACCESS: 7,
  ECALL_M: 11,
} as const;

/** All synchronous exceptions use vector table entry 3 (EXC), ZADANI.md §5.9 bod 6. */
export const EXC_VECTOR = 3;
