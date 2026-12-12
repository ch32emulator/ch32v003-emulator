// EXTI: external interrupt / event controller (TRM 6.4, 6.5.1; ZADANI.md §6.4, §8.1).
//
// Registers (APB2, 0x40010400): INTENR +0, EVENR +4, RTENR +8, FTENR +0xC, SWIEVR +0x10, INTFR +0x14; lines 0…9:
// 0…7 = pin x of the port chosen in AFIO_EXTICR (EXTI7_0, IRQ 20), 8 = PVD (IRQ 17), 9 = AWU (IRQ 21); both come with
// their peripherals (M14: `internalEdge`, `internalPulse` from PWR) or by software (SWIEVR).
//
// EXTI is a SENSITIVE INPUT (§6.4 pravidlo 2): it reacts to an edge on a net without a CPU read. It therefore derives
// its events itself from the HISTORY of the net (pravidlo 4), never from a call of the writer:
//  - `advance(toNs)` examines the changes of the watched nets with time < toNs; for every edge that matches RTENR / FTENR
//    it schedules the flag event at (cycle of the edge + `sync.exti`). It is called when the chip has executed everything
//    that starts before `toNs` (from an event, or from a pin change of the chip itself).
//  - `plan()` schedules a look (EXTI_PLAN) at the next known change of a watched net, or at the end of the range in which
//    the other drivers' histories are complete (`NetSet.coveredUntil`, §6.4), so that the CPU never runs past an edge.
//    Own pin changes (`onLocalChange`) re-plan, they are not covered in advance.
// The semantic lookahead of EXTI is ≈ 0 (the flag follows the edge within `sync.exti` cycles), `sensitiveInputs()`.
//
// Semantics (A-036; the TRM gives the block diagram only): an edge sets INTFR[x] only when INTENR[x] is set (interrupt
// request); with EVENR[x] it produces an event for WFE (no flag). INTFR is cleared by writing 1. SWIEVR 0→1 acts like an
// edge. The request to the PFIC is the level of INTFR ALONE: INTENR gates the setting of the flag, not the request. A flag
// that is not cleared requests the interrupt again after `mret` and after its pending bit is cleared in the PFIC, also when
// INTENR has been cleared meanwhile (measured: HWCHECK.EXTI_LEVEL, HWCHECK.EXTI_REQUEST; docs/MERENI-2026-12-12.md).
import { Peripheral32 } from '../bus/peripheral';
import { BusStatus } from '../bus/bus';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Afio } from './afio';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc, PortName } from '../chips/chip';

const LINES = 10;
const LINE_MASK = (1 << LINES) - 1;

export class Exti extends Peripheral32 implements SensitiveSource {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private intenr = 0;
  private evenr = 0;
  private rtenr = 0;
  private ftenr = 0;
  private swievr = 0;
  private intfr = 0;
  private readonly level = new Int8Array(LINES).fill(-1);
  private readonly scanNs = new Float64Array(LINES);
  private readonly netId = new Int32Array(LINES).fill(-1);
  /** Was the request of the interrupt group asserted (EXTI7_0, PVD, AWU)? */
  private readonly high = new Uint8Array(3);
  /** Interrupt of each group of lines: 0…7, 8 (PVD), 9 (AWU), TRM table 6-1. */
  private readonly irqOfGroup: readonly number[];
  /** Port by its code in AFIO_EXTICR (a code without a port is reserved). */
  private readonly portOfCode: ReadonlyMap<number, PortName>;
  /** Net of every line for every port code, `8 * code + line` (the schedulers ask for it all the time). */
  private readonly netOfLine: ReadonlyArray<Net | null>;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly afio: Afio,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.irqOfGroup = [def.irq['LINES']!, def.irq['PVD']!, def.irq['AWU']!];
    this.portOfCode = new Map(ctx.chip.peripherals.filter((x) => x.type === 'gpio').map((x) => [x.params['exticr']!, x.name.slice(-1) as PortName]));
    this.netOfLine = Array.from({ length: 8 * 4 }, (_, k) => {
      const port = this.portOfCode.get(k >> 3);
      return port !== undefined && ctx.chip.ports.get(port)?.includes(k & 7) === true ? ctx.nets.pinNet(ctx.index, `P${port}${k & 7}`) : null;
    });
    ctx.sched.setHandler(EventKind.EXTI_PLAN, (cycle) => this.onPlan(cycle));
    ctx.sched.setHandler(EventKind.EXTI_FLAG, (_cycle, line) => this.onFlag(line));
    afio.beforeExticr = () => this.advanceToNow();
    afio.listeners.push(() => this.reconfigure());
  }

  // -------------------------------------------------------------- the lines

  /** The net of line `line` (the pin selected in AFIO_EXTICR), or null (no pin: line 8, 9, reserved mapping, pin absent). */
  private lineNet(line: number): Net | null {
    if (line > 7) return null;
    return this.netOfLine[8 * this.afio.exticrPort(line) + line]!;
  }

  /** A line is tracked when it can produce anything: enabled as interrupt or event, with an edge selected. */
  private active(line: number): boolean {
    const bit = 1 << line;
    return ((this.intenr | this.evenr) & bit) !== 0 && ((this.rtenr | this.ftenr) & bit) !== 0 && this.lineNet(line) !== null;
  }

  private anyActive(): boolean {
    for (let i = 0; i < 8; i++) if (this.level[i]! >= 0) return true;
    return false;
  }

  /** Examine the history of every tracked line up to `toNs` (exclusive): see the header. */
  advance(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    for (let line = 0; line < 8; line++) {
      if (this.level[line]! < 0 || toNs <= this.scanNs[line]!) continue;
      const net = this.lineNet(line);
      if (net === null) continue;
      // never look beyond the range in which the other drivers' histories are complete (§6.4 pravidlo 4)
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const upTo = clamp && covered < toNs ? covered : toNs;
      if (upTo <= this.scanNs[line]!) continue;
      const bit = 1 << line;
      const initial = this.level[line] as 0 | 1;
      const end = ctx.nets.levelChanges(net, this.scanNs[line]!, upTo, initial, (te, lv) => {
        if (lv === 1 ? (this.rtenr & bit) !== 0 : (this.ftenr & bit) !== 0) {
          // the edge reaches the flag after the input synchronizer (A-010, `sync.exti`)
          const cycle = ctx.time.firstCycleAtOrAfter(te) + ctx.cpu.getTimingModel().extiSyncCycles + ctx.vary.inputSyncExtraCycles(te, line);
          ctx.sched.schedule(cycle, EventKind.EXTI_FLAG, line);
        }
      });
      this.level[line] = end;
      this.scanNs[line] = upTo;
    }
  }

  /** Examine up to the key time of the current access: everything before it is final (§6.2, instructions access the bus at their start). */
  private advanceToNow(): void {
    if (this.anyActive()) this.advance(this.ctx.keyTimeNs());
  }

  /** Schedule the next look at the history (see the header). */
  plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.EXTI_PLAN);
    let want = Infinity;
    for (let line = 0; line < 8; line++) {
      if (this.level[line]! < 0) continue;
      const net = this.lineNet(line);
      if (net === null) continue;
      const known = ctx.nets.nextChange(net, this.scanNs[line]!);
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      // look at the first known change; when none is known before the covered range ends, look again where it ends
      const t = known < covered ? known : covered;
      if (t < want) want = t;
    }
    if (want === Infinity) return;
    // all instructions that start before time `want` have executed when the cycle after its first cycle is reached
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    // waiting for coverage that cannot arrive during this run (the chip has gone past it with its last instruction): the next
    // run starts with `onRunStart`, which looks again; scheduling it now would repeat the same event for ever
    if (cycle <= ctx.cpu.cycles && !this.knownBefore(want)) return;
    ctx.sched.schedule(cycle, EventKind.EXTI_PLAN);
  }

  /**
   * Time of the earliest change of a watched net that is already in its history but has not been examined yet (Infinity: none).
   * A chip that has run past it (idling within its horizon, §6.4) owes a look at it, so its key cannot be later (`Machine.progressNs`).
   */
  unscannedNs(): number {
    let m = Infinity;
    for (let line = 0; line < 8; line++) {
      if (this.level[line]! < 0) continue;
      const net = this.lineNet(line);
      if (net === null) continue;
      const c = this.ctx.nets.nextChange(net, this.scanNs[line]!);
      // the look at it is the event `EXTI_PLAN` one cycle after the change (see `plan`)
      if (c < Infinity) m = Math.min(m, this.ctx.time.timeOf(this.ctx.time.firstCycleAtOrAfter(c) + 1));
    }
    return m;
  }

  /** Is `want` the time of a known change (so that looking at it makes progress)? */
  private knownBefore(want: number): boolean {
    for (let line = 0; line < 8; line++) {
      if (this.level[line]! < 0) continue;
      const net = this.lineNet(line);
      if (net !== null && this.ctx.nets.nextChange(net, this.scanNs[line]!) === want) return true;
    }
    return false;
  }

  private onPlan(cycle: number): void {
    this.advance(this.ctx.time.timeOf(cycle));
    this.plan();
  }

  /**
   * At a cut of the board (end of a batch, a stop) every driver's history is final up to `toNs`: look at all of it and drop the planned
   * looks. The state of the receiver is then the same whichever scheduler ran the board and however it sliced the run (§13).
   */
  settle(toNs: number): void {
    this.ctx.sched.cancel(EventKind.EXTI_PLAN);
    if (this.anyActive()) this.advance(toNs, false);
  }

  /** The chip's own pins changed (GPIO write at the current access): edges before it are final, plan again. */
  onLocalChange(): void {
    if (!this.anyActive()) return;
    this.advance(this.ctx.keyTimeNs());
    this.plan();
  }

  /**
   * A run starts: drivers may have appeared or changed behind the chip's back (an input of the UI at the batch
   * boundary, a component), so the next look is planned again from the current histories (§6.4 pravidlo 4).
   */
  onRunStart(): void {
    if (this.anyActive()) this.plan();
  }

  /** HCLK changed: planned looks were computed with the old time base. */
  onClockChange(): void {
    if (this.anyActive()) this.plan();
  }

  /** (Re)build the tracked lines after a change of the configuration; baselines come from the level before the current time. */
  private reconfigure(): void {
    const ctx = this.ctx;
    const t = ctx.keyTimeNs();
    for (let line = 0; line < 8; line++) {
      const net = this.active(line) ? this.lineNet(line) : null;
      if (net === null) {
        this.level[line] = -1;
        this.netId[line] = -1;
      } else if (this.level[line]! < 0 || this.netId[line] !== net.id) {
        this.level[line] = ctx.nets.levelBefore(net, t);
        this.scanNs[line] = t;
        this.netId[line] = net.id;
        ctx.erc?.extiEnabled(this.portOfCode.get(this.afio.exticrPort(line))!, line);
      }
    }
    this.plan();
  }

  private onFlag(line: number): void {
    const bit = 1 << line;
    if ((this.intenr & bit) !== 0) {
      this.intfr |= bit;
      this.updateIrq();
    }
    if ((this.evenr & bit) !== 0) this.pfic.signalEvent();
    // an enabled interrupt or event line wakes the standby (TRM 2.3.3): pending interrupts of other peripherals do not
    if (((this.intenr | this.evenr) & bit) !== 0 && this.ctx.cpu.standby) this.ctx.cpu.standbyWake = true;
  }

  /**
   * An internal source makes an edge on its line: 8 = PVD, 9 = AWU (M14, PWR). It acts like an edge of a pin: it reaches the flag when the edge is enabled in RTENR (`rising`) or
   * FTENR (falling); `internalPulse` is a pulse (both edges, the AWU signal).
   */
  internalEdge(line: number, rising: boolean): void {
    const bit = 1 << line;
    if (((rising ? this.rtenr : this.ftenr) & bit) !== 0) this.onFlag(line);
  }

  internalPulse(line: number): void {
    const bit = 1 << line;
    if (((this.rtenr | this.ftenr) & bit) !== 0) this.onFlag(line);
  }

  /** Request of interrupt `group` = a flag of its lines is set (level), forwarded to the PFIC when it rises. */
  private updateIrq(): void {
    const pend = this.intfr;
    const lines = [pend & 0xff, pend & 0x100, pend & 0x200];
    for (let g = 0; g < 3; g++) {
      const h = lines[g]! !== 0 ? 1 : 0;
      if (h === 1 && this.high[g] === 0) this.pfic.setPending(this.irqOfGroup[g]!);
      this.high[g] = h;
    }
  }

  /** `mret` left interrupt `irq`, or its pending bit was cleared: a flag that is still set requests it again (level). */
  onInterruptReturn(irq: number): void {
    const g = this.irqOfGroup.indexOf(irq as (typeof this.irqOfGroup)[number]);
    if (g < 0) return;
    this.high[g] = 0;
    this.updateIrq();
  }

  sensitiveInputs(): readonly SensitiveInput[] {
    const out: SensitiveInput[] = [];
    for (let line = 0; line < 8; line++) {
      if (this.level[line]! < 0) continue;
      const net = this.lineNet(line);
      // semantic lookahead ≈ 0: the flag follows the edge by the synchronizer delay, and a wake-up can follow at once (§6.4 table)
      if (net !== null) out.push({ netId: net.id, source: `EXTI${line}`, lookaheadNs: 0, notBeforeNs: 0 });
    }
    return out;
  }

  // ----------------------------------------------------------------- bus

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return; // AFIOEN gates the AFIO and EXTI registers alike (TRM 3.4.7)
    this.ctx.warn('W-CLK', 'EXTI accessed while the AFIO clock is disabled (RCC_APB2PCENR.AFIOEN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.intenr;
      case 0x04: return this.evenr;
      case 0x08: return this.rtenr;
      case 0x0c: return this.ftenr;
      case 0x10: return this.swievr;
      case 0x14: return this.intfr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value & LINE_MASK;
    switch (off & ~3) {
      case 0x00:
      case 0x04:
      case 0x08:
      case 0x0c: {
        this.advanceToNow(); // what happened before this write is judged under the old configuration
        const r = off & ~3;
        if (r === 0x00) this.intenr = v;
        else if (r === 0x04) this.evenr = v;
        else if (r === 0x08) this.rtenr = v;
        else this.ftenr = v;
        this.reconfigure();
        break;
      }
      case 0x10: {
        // 0 → 1 acts like an edge (TRM 6.5.1.5); the bit follows INTFR (cleared with the flag)
        const rising = v & ~this.swievr;
        this.swievr = v;
        for (let line = 0; line < LINES; line++) if ((rising >>> line) & 1) this.onFlag(line);
        break;
      }
      case 0x14:
        this.intfr &= ~v; // write 1 clears
        this.swievr &= ~v;
        this.updateIrq();
        break;
      default:
        break;
    }
  }

  reset(): void {
    this.intenr = this.evenr = this.rtenr = this.ftenr = this.swievr = this.intfr = 0;
    this.level.fill(-1);
    this.netId.fill(-1);
    this.high.fill(0);
    this.ctx.sched.cancel(EventKind.EXTI_PLAN);
    this.ctx.sched.cancel(EventKind.EXTI_FLAG);
  }

  visitState(a: StateArchive): void {
    this.intenr = a.num('intenr', this.intenr);
    this.evenr = a.num('evenr', this.evenr);
    this.rtenr = a.num('rtenr', this.rtenr);
    this.ftenr = a.num('ftenr', this.ftenr);
    this.swievr = a.num('swievr', this.swievr);
    this.intfr = a.num('intfr', this.intfr);
    a.f64s('scanNs', this.scanNs);
    a.i32s('netId', this.netId);
    a.i8s('level', this.level);
    a.u8s('high', this.high);
    // scheduler events (plan, flags) come back with the scheduler state
  }
}
