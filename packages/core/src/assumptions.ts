// Registry of assumptions about undocumented / uncertain hardware behaviour,
// tolerant / strict mode and warning de-duplication (ZADANI.md §11).
// Every entry has a counterpart in docs/ASSUMPTIONS.md.

export interface AssumptionInfo {
  readonly id: string;
  readonly title: string;
  /** ID of the hwcheck / CAL case that verifies it on hardware (ZADANI.md §5.11.3). */
  readonly hwCase: string;
}

const defs: readonly AssumptionInfo[] = [
  { id: 'A-001', title: 'Misaligned load/store raises exception 4/6', hwCase: 'HWCHECK.MISALIGNED' },
  { id: 'A-002', title: 'mtval content (address / instruction bits)', hwCase: 'HWCHECK.MTVAL' },
  { id: 'A-003', title: 'Unknown CSR, fence.i, c.slli/srli/srai with shamt[5]=1', hwCase: 'HWCHECK.ILLEGAL' },
  { id: 'A-004', title: 'INTSYSCR bit 3 (reserved) is stored without effect', hwCase: 'HWCHECK.INTSYSCR' },
  { id: 'A-005', title: 'Timing model structure and values; SRAM writes visible to fetch at once', hwCase: 'CAL.*' },
  { id: 'A-006', title: 'Access fault is precise (manual: imprecise asynchronous)', hwCase: 'HWCHECK.ACCESSFAULT' },
  { id: 'A-007', title: 'Values of mimpid / mvendorid / mhartid', hwCase: 'HWCHECK.IDREGS' },
  { id: 'A-008', title: 'Read of an unmapped address returns 0, write is ignored', hwCase: 'HWCHECK.UNMAPPED' },
  { id: 'A-013', title: 'Board time resolution 1 ns, floor rounding, ordering key', hwCase: '—' },
  { id: 'A-021', title: 'mtvec: unaligned base and MODE1 interpretation', hwCase: 'HWCHECK.MTVEC' },
  { id: 'A-022', title: 'Debug CSRs (dcsr, dpc, dscratch0/1) accessed from M-mode', hwCase: 'HWCHECK.DEBUGCSR' },
  { id: 'A-023', title: 'XW encodings and semantics (LLVM, not the manual)', hwCase: 'HWCHECK.XW' },
  { id: 'A-029', title: 'mret sets MPIE to 1 (standard RISC-V; manual silent)', hwCase: 'HWCHECK.MRET' },
  { id: 'A-030', title: 'Fetch from a non-executable address raises instruction access fault (exception 1)', hwCase: 'HWCHECK.FETCHFAULT' },
];

export const ASSUMPTIONS: ReadonlyMap<string, AssumptionInfo> = new Map(defs.map((d) => [d.id, d]));

/** One de-duplicated warning (ZADANI.md §11): repeated occurrences only bump `count`. */
export interface WarningRecord {
  /** Assumption ID (A-nnn) or a plain warning identifier. */
  readonly id: string;
  readonly chipId: string | undefined;
  readonly pc: number | undefined;
  readonly message: string;
  count: number;
}

/**
 * Per-instance warning log with de-duplication by (id, chipId, pc).
 * `onNew` fires for the first occurrence only; counters keep growing silently.
 */
export class WarningLog {
  private readonly byKey = new Map<string, WarningRecord>();
  readonly records: WarningRecord[] = [];
  onNew: ((record: WarningRecord) => void) | null = null;

  warn(id: string, message: string, chipId?: string, pc?: number): void {
    const key = `${id}|${chipId ?? ''}|${pc ?? ''}`;
    const existing = this.byKey.get(key);
    if (existing) {
      existing.count++;
      return;
    }
    const rec: WarningRecord = { id, chipId, pc, message, count: 1 };
    this.byKey.set(key, rec);
    this.records.push(rec);
    this.onNew?.(rec);
  }

  clear(): void {
    this.byKey.clear();
    this.records.length = 0;
  }
}
