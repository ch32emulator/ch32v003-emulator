// Registry of assumptions about undocumented / uncertain hardware behaviour,
// tolerant / strict mode and warning de-duplication (ZADANI.md §11).
// Every entry has a counterpart in docs/ASSUMPTIONS.md.

import type { StateArchive } from './snapshot/state';

export interface AssumptionInfo {
  readonly id: string;
  readonly title: string;
  /** ID of the hwcheck / CAL case that verifies it on hardware (ZADANI.md §5.11.3). */
  readonly hwCase: string;
}

const defs: readonly AssumptionInfo[] = [
  { id: 'A-001', title: 'Misaligned load/store raises exception 4/6', hwCase: 'HWCHECK.MISALIGNED' },
  { id: 'A-002', title: 'mtval reads 0 (measured)', hwCase: 'HWCHECK.MTVAL' },
  { id: 'A-003', title: 'Unknown CSR read 0, fence.i is a no-op, c.slli/srli/srai with shamt[5]=1 are illegal (measured)', hwCase: 'HWCHECK.ILLEGAL' },
  { id: 'A-004', title: 'INTSYSCR holds bits 2:0 only (measured)', hwCase: 'HWCHECK.INTSYSCR' },
  { id: 'A-005', title: 'Timing model structure and values; SRAM writes visible to fetch at once', hwCase: 'CAL.*, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-006', title: 'Access fault is precise (manual: imprecise asynchronous)', hwCase: 'HWCHECK.ACCESSFAULT' },
  { id: 'A-007', title: 'Values of mimpid / mvendorid / mhartid', hwCase: 'HWCHECK.IDREGS' },
  { id: 'A-008', title: 'Read of an unmapped address returns 0, write is ignored; the CH32V003 raises the access fault 5 / 7 in the ranges core.measured.busFaults (docs/CORE.md)', hwCase: 'HWCHECK.UNMAPPED, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-011', title: 'The whole board stands while it is stopped, whatever DBGMCU_CR says (timers, watchdogs)', hwCase: '—' },
  { id: 'A-012', title: 'A stop of the board is a cut in the key of the stopping chip (§6.2, §7.2)', hwCase: '—' },
  { id: 'A-014', title: 'Stop reply signal of the sessions of chips that did not cause the stop (mode stop all sessions): SIGINT', hwCase: '—' },
  { id: 'A-013', title: 'Board time resolution 1 ns, floor rounding, ordering key', hwCase: '—' },
  { id: 'A-028', title: 'Variation ranges and nominal start-up times (HSI, HSE, LSI, PLL)', hwCase: 'RCCPROBE pll.*, val.lsi.*, val.hse.up* (measured)' },
  { id: 'A-021', title: 'mtvec: the core drops bits 9:2 of the base (measured); MODE1 interpretation', hwCase: 'HWCHECK.MTVEC' },
  { id: 'A-022', title: 'Debug CSRs (dcsr, dpc, dscratch0/1) accessed from M-mode', hwCase: 'HWCHECK.DEBUGCSR, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-023', title: 'XW encodings and semantics (LLVM, not the manual)', hwCase: 'HWCHECK.XW' },
  { id: 'A-031', title: 'RCC_CFGR0 reset value: 0x20 (HCLK 8 MHz) per ZADANI.md vs 0 (24 MHz) per TRM V1.3', hwCase: 'HWCHECK.RESET_STATE' },
  { id: 'A-032', title: 'SysTick: CNTIF set by the tick that finds CNT == CMP, STRE period CMP+1, free prescaler, interrupt as a level', hwCase: 'RCCPROBE stk.*, div8.*, irq.* (measured)' },
  { id: 'A-029', title: 'mret sets MPIE to 1 (standard RISC-V; manual silent)', hwCase: 'HWCHECK.MRET' },
  { id: 'A-018', title: 'Emulated debug host acknowledges printf data after tens of cycles (a real programmer polls in ms)', hwCase: 'HWCHECK.DEBUGHOST, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-019', title: 'DMSTATUS_SENTINEL reads 0 with a debugger attached; without one it and DMDATA0/1 read one random word and ignore writes', hwCase: 'HWCHECK.SENTINEL' },
  { id: 'A-020', title: 'DMDATA0/1 survive a chip reset', hwCase: 'HWCHECK.DMDATA_RESET, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-027', title: 'SRAM and registers after power-on and after chip reset', hwCase: 'HWCHECK.RESET_STATE, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-033', title: 'Debugger semantics: resume after ebreak skips it, halting a sleeping core keeps the sleep', hwCase: '—' },
  { id: 'A-010', title: 'Input synchronizer GPIO → INDR and → EXTI flag, 2 cycles each, SWIEVR too (measured; the share of the output of the timer that makes the edge is estimated)', hwCase: 'CAL.SYNC.*, GPIOPROBE (firmware/probe_gpio_b)' },
  { id: 'A-034', title: 'HPE stacks interrupts and exceptions, N-44 and N-48 untouched; one hidden copy of mepc and mcause for nesting (measured)', hwCase: 'HWCHECK.HPE_FRAME, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-035', title: 'Priorities, threshold and nesting: preemption bit 7 with INESTEN, two levels, NMI/EXC fixed', hwCase: 'HWCHECK.NEST, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-036', title: 'EXTI: INTFR only with INTENR, EVENR gives an event, SWIEVR is a level, a setting that changes the level of a line is an edge; INTFR alone requests the interrupt, whatever INTENR says (measured)', hwCase: 'HWCHECK.EXTI, GPIOPROBE (firmware/probe_gpio_a, probe_gpio_b)' },
  { id: 'A-037', title: 'Event register: SETEVENT / EXTI event / SEVONPEND; wfi as WFE consumes it; SLEEPONEXIT; nothing wakes a wfi with MIE = 0; the moments of the wake-up (wake.* parameters), from the standby a fixed time (wake.standby, A-046)', hwCase: 'HWCHECK.WFE, PWRPROBE wake.*, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-017', title: 'USART receiver: start bit, samples 6, 7, 8 of 16, flags and IDLE as measured (also between two chips), the synchronous reception at the edges of the own CK as well; estimated: parity, ORE and M = 1 in the synchronous mode, the format or the rate changed within a received frame, the CH32V00x', hwCase: 'USARTPROBE (firmware/probe_usart_b)' },
  { id: 'A-040', title: 'TIM1/TIM2: counter, delays, filter and outputs as measured; estimated: the share of the input synchronizer (2 cycles), the CH32V00x', hwCase: 'TIMPROBE (firmware/probe_tim_a, probe_tim_b)' },
  { id: 'A-041', title: 'TIM1/TIM2: encoder, slave modes, break, LOCK and idle levels as measured; estimated: the delay of BKIN; CAPLVL has no effect', hwCase: 'TIMPROBE (firmware/probe_tim_b)' },
  { id: 'A-024', title: 'ADC of the CH32V003 as measured (time, groups, triggers, calibration, watchdog); the converter itself is ideal: code = round(V / VDD · 1023)', hwCase: 'ADCPROBE (firmware/probe_adc_a, probe_adc_b)' },
  { id: 'A-026', title: 'DMA: transfer time, CPU stall, registers and pulse requests as measured', hwCase: 'CAL.DMA.* (stage 3)' },
  { id: 'A-025', title: 'FLASH: times, unlock sequences, the core stands while the flash works; CH32V003 measured (docs/FLASH.md), CH32V00x estimates', hwCase: 'FLASHPROBE (firmware/probe_flash_a)' },
  { id: 'A-039', title: 'USART transmitter, rate generator, CK, CTS, RTS, LIN, half duplex and mute mode as measured; not emulated: IrDA, smart card', hwCase: 'USARTPROBE (firmware/probe_usart_a, probe_usart_b)' },
  { id: 'A-038', title: 'Interrupt entry / return timing (irq.* parameters) fitted to the published pin-to-pin latency', hwCase: 'CAL.IRQ.*' },
  { id: 'A-030', title: 'Fetch outside the flash and the SRAM: the CH32V003 executes what a load reads there, only the ranges core.measured.busFaults raise exception 1 (docs/CORE.md)', hwCase: 'HWCHECK.FETCHFAULT, COREPROBE (firmware/probe_core_a, probe_core_b)' },
  { id: 'A-042', title: 'I2C1 as measured between two chips (CH32V003): SCL high period from the rise seen, START / STOP by T_low, data hold floor(FREQ/4) + 5, delayed release of a stretched SCL, BUSY always with PE, PE = 0 freezes, PEC, POS, LAST; no rise time of the lines', hwCase: 'I2CPROBE (firmware/probe_i2c, two boards)' },
  { id: 'A-045', title: 'Option bytes (blok s inverzními kódy, načtení při resetu), ochrana proti zápisu, boot režim a systémová flash; STANDBY_RST polarita podle SDK, tovární OBR a STATR', hwCase: 'FLASHPROBE (firmware/probe_flash_b)' },
  { id: 'A-046', title: 'PWR, standby, AWU, PVD, IWDG and WWDG as measured on the CH32V003 (docs/PWR.md); derived: I2C and receivers over a standby, MCO, the hang window for an interrupt of a pin and the AWU (an event of a pin does not hang, measured); the CH32V00x keeps the former model', hwCase: 'PWRPROBE (firmware/probe_pwr_a, probe_pwr_b), LINKPROBE e3.* (firmware/probe_link part 5)' },
  { id: 'A-047', title: 'MCO jako funkce času, CSS (selhání HSE z desky, NMI), HSERDY po 24 576 taktech HSI, zastavené hodiny čipu, LSI vynucené IWDG, variace HSE (frekvence, náběh)', hwCase: 'RCCPROBE hse.*, css.*, mco.*, pwrrst.* (measured; CSS with SYSCLK = HSE not)' },
  { id: 'A-048', title: 'Reverse debugging: input journal kept whole, a step back of a sleeping chip returns to the wfi it fell asleep with, later hit = larger chip index, silent replay delivers no output twice', hwCase: 'none (emulator function)' },
  { id: 'A-049', title: 'Packages: a GPIO that is not brought out is a pad of its own, GPIO bonded to one pin are one net, the debug interface is not disturbed by outputs on the SWIO pin', hwCase: 'HWCHECK.PACKAGE (M16, needs a CH32V003J4M6)' },
  { id: 'A-044', title: 'SPI1 as measured between two chips (CH32V003): word one cycle after the write, RXNE behind the last edge, SCK from MSTR, MOSI idle 1, MISO a cycle behind SCK, LSBFIRST, RXONLY and one-line receive clock on, slave CRC; not: the shift register of an unwritten slave, standby reception', hwCase: 'SPIPROBE (firmware/probe_spi, two boards)' },
  { id: 'A-050', title: 'Core V2C: misa 0x40801014 and marchid 0xDC68D843 derived, XW present, mul* legal and div* / rem* illegal', hwCase: 'HWCHECK.V2C (needs a CH32V00x)' },
  { id: 'A-051', title: 'Timing of the core V2C: the V2A table as estimates, mul = 1 cycle, flash latency 2 = 3 cycles per word', hwCase: 'CAL.MUL.C32, CAL.FETCH.L2 (M24)' },
  { id: 'A-052', title: 'ADC of the CH32V00x: round(V / VDD · 4095), (sampling + 12.5) ADC cycles, ADC_LP sampling times, channel 9 = OPA (0 V), ADON = 1 starts a conversion even when other bits change', hwCase: 'HWCHECK.ADC_V00X (needs a CH32V00x)' },
  { id: 'A-053', title: 'Other registers of the CH32V00x: RCC / PWR / EXTEN reset values, flash latency 2, 256 B pages, BER32, WPR = 2 KB, ATRLR reset 0xFFFF; peripherals not emulated yet warn', hwCase: 'HWCHECK.V00X_REGS (needs a CH32V00x)' },
  { id: 'A-054', title: 'A remapping to a pin the die does not have (CH32V002, CH32V004) and a reserved code keep the default mapping', hwCase: 'none (not on hardware)' },
  { id: 'A-055', title: 'Touch key unit: the pad is an RC element, V = VDD · tCHG / (tCHG + τ) with τ = 30 cycles untouched, 90 touched; TKEY_DISCHG starts the conversion', hwCase: 'HWCHECK.TKEY (needs a CH32V006)' },
  { id: 'A-056', title: 'TIM3 (streamlined timer): counts HCLK, matches of CH1/CH2 trigger the ADC, CH3/CH4 request the DMA, no slave modes', hwCase: 'HWCHECK.TIM3 (needs a CH32V006)' },
  { id: 'A-057', title: 'OPA, CMP1 and CMP2 as ideal elements (PGA gain, follower or open loop, VBCMP, hysteresis ±24 mV); OPA of the CH32V003 (EXTEN_CTR) as a comparator measured', hwCase: 'HWCHECK.OPA (needs a CH32V006 / V007); ADCPROBE opa.* (firmware/probe_adc_b)' },
  { id: 'A-058', title: 'Flash writes of the debugger go straight into the array, only while the chip is halted; contents of the system flash', hwCase: 'none (convention of the emulator)' },
  { id: 'A-043', title: 'I2C / SPI device models: hold time, reaction 1 ns, 24C02 write committed at STOP, SSD1306 subset (no scrolling)', hwCase: 'HWCHECK.I2C_DEVICES (M16)' },
];

export const ASSUMPTIONS: ReadonlyMap<string, AssumptionInfo> = new Map(defs.map((d) => [d.id, d]));

/** One de-duplicated warning (ZADANI.md §11): repeated occurrences only bump `count`. */
export interface WarningRecord {
  /** Assumption ID (A-nnn) or a plain warning identifier. */
  readonly id: string;
  readonly chipId: string | undefined;
  readonly pc: number | undefined;
  /** What the warning is about when the place in the program does not tell it apart (a pin, a net: the rules of the board, §6.10). */
  readonly subject?: string;
  readonly message: string;
  /** Board time (ns) of the first occurrence, or −1 when the log has no clock. */
  readonly timeNs: number;
  /** About what was loaded or configured, not about something the board did at a time: shown at once (`warnLoad`). */
  readonly atLoad?: true;
  count: number;
}

function keyOf(r: { readonly id: string; readonly chipId: string | undefined; readonly pc: number | undefined; readonly subject?: string }): string {
  return `${r.id}|${r.chipId ?? ''}|${r.subject !== undefined ? `#${r.subject}` : (r.pc ?? '')}`;
}

/**
 * Per-instance warning log with de-duplication by (id, chipId, pc).
 * `onNew` fires for the first occurrence only; counters keep growing silently.
 */
export class WarningLog {
  private readonly byKey = new Map<string, WarningRecord>();
  readonly records: WarningRecord[] = [];
  onNew: ((record: WarningRecord) => void) | null = null;
  /** Board time of the owning chip (ns); set by the Machine, used for the time stamp of new records. */
  clock: (() => number) | null = null;

  private lastId = '';
  private lastChip: string | undefined;
  private lastPc: number | undefined;
  private last: WarningRecord | null = null;

  warn(id: string, message: string, chipId?: string, pc?: number): void {
    // Repeated warnings of one instruction (a polling loop) take this cheap path: no key string is built.
    const last = this.last;
    if (last !== null && id === this.lastId && chipId === this.lastChip && pc === this.lastPc) {
      last.count++;
      return;
    }
    const key = keyOf({ id, chipId, pc });
    const existing = this.byKey.get(key);
    if (existing) {
      existing.count++;
      this.last = existing;
      this.lastId = id;
      this.lastChip = chipId;
      this.lastPc = pc;
      return;
    }
    const rec: WarningRecord = { id, chipId, pc, message, timeNs: this.clock ? this.clock() : -1, count: 1 };
    this.last = rec;
    this.lastId = id;
    this.lastChip = chipId;
    this.lastPc = pc;
    this.byKey.set(key, rec);
    this.records.push(rec);
    this.shapeCache = null;
    this.onNew?.(rec);
  }

  private shapeCache: readonly WarningRecord[] | null = null;

  /**
   * The log for a snapshot of a board (a rollback must not leave the counts of the undone run, §7.2): the records, shared by the
   * snapshots between which no new one came; their counts are part of the packed state (`visitCounts`).
   */
  shape(): readonly WarningRecord[] {
    return (this.shapeCache ??= this.saveState());
  }

  /** Counts of the records. A load needs the records of the snapshot: `restoreShape` first. */
  visitCounts(a: StateArchive): void {
    const counts = a.list('warningCounts', a.loading ? [] : this.records.map((r) => r.count));
    if (a.loading) counts.forEach((n, i) => (this.records[i]!.count = n));
  }

  restoreShape(shape: readonly WarningRecord[]): void {
    if (shape === this.shapeCache) return;
    this.loadState(shape);
    this.shapeCache = shape;
  }

  /** Readable copy of the log. */
  saveState(): WarningRecord[] {
    return this.records.map((r) => ({ ...r }));
  }

  loadState(records: readonly WarningRecord[]): void {
    this.clear();
    for (const r of records) {
      const rec = { ...r };
      this.records.push(rec);
      this.byKey.set(keyOf(rec), rec);
    }
  }

  /**
   * A warning about what was loaded or configured (a firmware image, a timing table): it is true before the board has run, so the
   * board shows it at once instead of waiting for the confirmed time to pass it (§6.5 holds back outputs of the run, this is none).
   * Every distinct message is an entry of its own (a later image does not hide behind the message of an earlier one).
   */
  warnLoad(id: string, message: string, chipId?: string): void {
    this.warnAbout(message, id, message, chipId, undefined, true);
  }

  /** A warning about `subject`: de-duplicated by (id, chipId, subject), whatever instruction caused it; `pc` is the first one. */
  warnAbout(subject: string, id: string, message: string, chipId?: string, pc?: number, atLoad?: true): void {
    const existing = this.byKey.get(keyOf({ id, chipId, pc, subject }));
    if (existing) {
      existing.count++;
      return;
    }
    const rec: WarningRecord = { id, chipId, pc, subject, message, timeNs: this.clock ? this.clock() : -1, count: 1, ...(atLoad ? { atLoad } : {}) };
    this.byKey.set(keyOf(rec), rec);
    this.records.push(rec);
    this.shapeCache = null;
    this.onNew?.(rec);
  }

  clear(): void {
    this.last = null;
    this.byKey.clear();
    this.records.length = 0;
    this.shapeCache = null;
  }
}
