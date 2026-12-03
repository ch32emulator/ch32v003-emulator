// Board: N chips on one time axis (ZADANI.md §6.1, §6.2, §6.6, §10.2). M2 contains the board with one or
// more chips WITHOUT connections (nets, components and the lockstep scheduler arrive in M4/M8);
// the API is already the final one: `runBatch()` advances the whole board by one batch of board
// time and ends on a cut at the batch boundary.
//
// M3 adds the debug API of the board (§10.2): holds, halt / resume / step / reset, the confirmed time
// (§6.5) with the console output and warnings released only up to it, and the input journal (§7.1).
import type { WarningRecord } from '../assumptions';
import { createComponent } from '../components/parts';
import { Button } from '../components/parts';
import { AnalogSource } from '../components/analog';
import type { Component, ComponentSpec, ComponentView } from '../components/component';
import { buildClusters } from '../components/cluster';
import type { NetDriver } from '../nets/driver';
import type { Cluster, ClusterState } from '../components/cluster';
import { WarningLog } from '../assumptions';
import { CpuState, HaltReason } from '../cpu/cpu';
import type { JournalWrite } from '../debug/chipDebug';
import type { LoadedElf } from '../loader/elf';
import { Machine } from '../machine';
import type { MachineConfig, MachineSnapshot } from '../machine';
import { BoundaryDriver } from '../nets/drivers';
import { Drive } from '../nets/history';
import { NetSet } from '../nets/netset';
import type { Net } from '../nets/netset';
import { PORT_PINS } from '../peripherals/gpio';
import type { PinMode, PortName } from '../peripherals/gpio';
import { runCausal } from './causal';
import { cutLimitNs } from './lockstep';
import type { CausalOptions, CausalStats } from './causal';
import { runLockstep } from './lockstep';
import type { Cut, LockstepOutcome } from './lockstep';
import { applyProfile, PROFILES } from './profiles';
import { HSE_TOLERANCE_PPM, drawHseHz, drawHsiHz, resolveVariations } from './variations';
import type { ResolvedVariations, VariationsSpec } from './variations';
import type { ProfileName } from './profiles';
import { utf8Encode } from '../util/utf8';

/** Default batch length: 1 ms of board time (ZADANI.md §6.6). */
export const DEFAULT_BATCH_NS = 1_000_000;

export interface BoardConfig {
  /** One entry per chip, in board order (the position is the chip index). */
  readonly chips: readonly MachineConfig[];
  /** Board seed for the stateless draws (ZADANI.md §6.8); passed to every chip. */
  readonly seed?: number;
  /** Batch length in nanoseconds (default 1 ms). The result must not depend on it. */
  readonly batchNs?: number;
  /** Profile (ZADANI.md §6.8), default `dev`: its settings are the defaults of every chip. */
  readonly profile?: ProfileName;
  /** Components (`board.json`, §6.1); their key indices follow the chips (§6.2). */
  readonly components?: readonly ComponentSpec[];
  /** Nets joining chip pins (`chipId.PXn`) and component terminals (`componentId.terminal`); every other pin has a net of its own. */
  readonly nets?: ReadonlyArray<{ readonly id: string; readonly pins: readonly string[] }>;
  /** Memory limit of the net histories: changes kept per driver (§6.3, default 100 000). */
  readonly netHistoryMaxEntries?: number;
  /** GDB settings of the board (`board.json` `gdb`). */
  readonly gdb?: { readonly stopAll?: boolean };
  /** Scheduler of the board (§6.4, §6.7): `causal` (default) or `lockstep` (the reference, slower). The result is the same. */
  readonly scheduler?: SchedulerKind;
  /** Variation mode (§6.8): on / off, or a selection of items; the profile gives the default. */
  readonly variations?: VariationsSpec;
}

export type SchedulerKind = 'causal' | 'lockstep';

/** Snapshot of a board between batches (`Board.saveState`). */
export interface BoardSnapshot {
  readonly timeNs: number;
  readonly chips: MachineSnapshot[];
  readonly components: unknown[];
  readonly clusters: ClusterState[];
  readonly stimuli: Record<string, unknown>;
}

/** The values the variation mode drew at power-on, for the log of the UI and of `apps/cli` (§6.8). */
export interface DrawnValues {
  readonly chipId: string;
  readonly hsiHz: number;
  readonly hsiDeviationPpm: number;
  /** HSE of the chip in Hz when the variation of the crystal is on (§6.8, M14); absent otherwise. */
  readonly hseHz?: number;
  readonly hseDeviationPpm?: number;
  readonly ramSeed: number;
}

export type BatchResult =
  /** The batch ended at its boundary: every running chip executed all instructions that start before it. */
  | { readonly reason: 'batch'; readonly timeNs: number }
  /** A chip halted (breakpoint, ebreak, step): the board stands at that chip's current instruction. */
  | { readonly reason: 'halted'; readonly chipId: string; readonly chipIndex: number; readonly timeNs: number; readonly haltReason: number }
  /** A chip is held (halted by the UI or a GDB session): the board does not run (ZADANI.md §10.2). */
  | { readonly reason: 'held'; readonly holds: readonly Hold[]; readonly timeNs: number }
  /** Board time exceeded 2^53 ns. */
  | { readonly reason: 'timeRange'; readonly message: string; readonly timeNs: number };

/** Who keeps a chip stopped: the UI, or the GDB session attached to the chip (ZADANI.md §10.2, §10.4). */
export type HoldOwner = 'ui' | 'gdb';
export interface Hold {
  readonly chipId: string;
  readonly owner: HoldOwner;
}

/** Console output of one chip (debug printf), stamped with board time. */
export interface BoardOutput {
  readonly chipId: string;
  readonly timeNs: number;
  readonly bytes: Uint8Array;
}

/** One entry of the input journal (ZADANI.md §7.1): everything from outside the board with its board time. */
export type JournalEntry = { readonly timeNs: number } & (
  | ({ readonly chipId: string } & (
      | { readonly kind: 'console'; readonly bytes: Uint8Array }
      | { readonly kind: 'debugger'; readonly attached: boolean }
      | { readonly kind: 'coldReset' }
      | { readonly kind: 'loadElf'; readonly size: number }
      /** A pin forced from the UI (`z` releases it). */
      | { readonly kind: 'pin'; readonly pin: string; readonly drive: PinDrive }
      | JournalWrite
    ))
  /** A button / switch pressed or released in the UI. */
  | { readonly kind: 'button'; readonly componentId: string; readonly pressed: boolean }
  /** The voltage of an analog source set in the UI (slider). */
  | { readonly kind: 'analog'; readonly componentId: string; readonly volts: number }
  /** A value source of a generic device (I2C / SPI, M13) set in the UI. */
  | { readonly kind: 'deviceValue'; readonly componentId: string; readonly name: string; readonly value: number }
  /** VDD of a chip changed (a board input, M14: ADC reference, PVD) and the HSE oscillator of a chip fails (clock security system). */
  | { readonly kind: 'vdd'; readonly chipId: string; readonly volts: number }
  | { readonly kind: 'hseFail'; readonly chipId: string }
);

/** What the UI forces on a pin: nothing (high impedance), a strong low or a strong high level. */
export type PinDrive = 'z' | '0' | '1';

/** State of one pin for the UI (pin panel, board view). */
export interface PinView {
  readonly name: string;
  readonly mode: PinMode;
  /** Level of the pin's net (0 / 1); `floating` when nothing drives it, `short` on a short circuit. */
  readonly level: 0 | 1;
  readonly floating: boolean;
  readonly short: boolean;
  readonly net: string;
  /** What the UI forces on the pin. */
  readonly forced: PinDrive;
}

/** State of the nets and components for the UI at the confirmed time. */
export interface BoardPinsView {
  readonly chips: ReadonlyArray<{ readonly chipId: string; readonly pins: readonly PinView[] }>;
  readonly components: ReadonlyArray<ComponentView & { readonly net: string | null; readonly level: number; readonly duty: number }>;
}

export type BoardEvent =
  | { readonly type: 'halted'; readonly chipId: string; readonly timeNs: number; readonly reason: number }
  | { readonly type: 'resumed'; readonly chipId: string }
  | { readonly type: 'waitingFor'; readonly holds: readonly Hold[] };

export function haltReasonName(reason: number): string {
  switch (reason) {
    case HaltReason.BREAKPOINT: return 'breakpoint';
    case HaltReason.EBREAK: return 'ebreak';
    case HaltReason.STEP: return 'step';
    case HaltReason.PAUSE: return 'pause';
    case HaltReason.RESET: return 'reset';
    case HaltReason.FAULT: return 'fault';
    default: return 'none';
  }
}

export class Board {
  readonly chips: Machine[];
  readonly seed: number;
  readonly profile: ProfileName;
  batchNs: number;
  /** The input journal: console input, debugger writes and resets with their board time (ZADANI.md §7.1). */
  readonly journal: JournalEntry[] = [];
  private time = 0;
  private readonly holdSet = new Map<string, Set<HoldOwner>>();
  private readonly sessions = new Set<string>();
  private outputs: BoardOutput[] = [];
  private readonly listeners = new Set<(e: BoardEvent) => void>();
  /** The nets of the board (§6.3): chip pins, component terminals. */
  readonly nets = new NetSet();
  readonly components: Component[] = [];
  /** Components with behaviour, grouped by the nets that join them; advanced on demand by the nets (Q-013, docs/CAUSAL.md). */
  readonly clusters: Cluster[];
  /** Warnings of the components with behaviour (the chip id of a record is the component id). */
  private readonly componentWarnings = new WarningLog();
  private readonly stimuli = new Map<string, BoundaryDriver>();
  private readonly historyMax: number;
  private readonly terminalNets = new Map<string, Net>();
  /** The variation mode as resolved from the profile and the configuration (§6.8). */
  readonly variations: ResolvedVariations;
  /** What the variation mode drew for every chip at power-on. */
  readonly drawn: DrawnValues[] = [];

  constructor(config: BoardConfig) {
    if (config.chips.length < 1) throw new Error('a board needs at least one chip');
    this.seed = config.seed ?? 0;
    this.batchNs = config.batchNs ?? DEFAULT_BATCH_NS;
    this.profile = config.profile ?? 'dev';
    this.historyMax = config.netHistoryMaxEntries ?? 100_000;
    this.scheduler = config.scheduler ?? 'causal';
    this.stopAllSessions = config.gdb?.stopAll === true;
    const chipIds = config.chips.map((c, index) => c.chipId ?? `chip${index}`);
    const specs = config.components ?? [];
    // 1. nets of the configuration; every member pin is assigned before the chips create their drivers
    const memberOfComponent = new Map<string, Net>();
    for (const n of config.nets ?? []) {
      const net = this.nets.addNet(n.id);
      for (const ref of n.pins) {
        const dot = ref.indexOf('.');
        const owner = ref.slice(0, dot);
        const pin = ref.slice(dot + 1);
        const ci = chipIds.indexOf(owner);
        if (ci >= 0) this.nets.assignPin(ci, pin, net);
        else memberOfComponent.set(ref, net);
      }
    }
    // 2. chips (they attach their pin drivers to the nets)
    this.variations = resolveVariations(PROFILES[this.profile].variations, config.variations);
    this.chips = config.chips.map((c, index) => {
      // HSI of the chip: drawn once at power-on unless the configuration fixes it (explicit settings win)
      let chip = c;
      const nominal = (c.clock?.hsiHz ?? 24_000_000);
      if (this.variations.items.hsi && c.clock?.hsiHz === undefined) chip = { ...c, clock: { ...c.clock, hsiHz: drawHsiHz(this.seed, index, this.variations.hsiRange) } };
      // HSE of the chip: `clock.hseHz` is the NOMINAL frequency of the crystal; the actual one is drawn once at power-on within `clock.hseTolerancePpm` (§6.8, M14).
      // The tolerance 0 or the item off gives the nominal frequency exactly. Only a chip WITH an oscillator (`hseAvailable`) has a crystal to draw (and to log).
      const hseNominal = c.clock?.hseHz ?? 24_000_000;
      const hseTol = c.clock?.hseTolerancePpm ?? HSE_TOLERANCE_PPM;
      const hseDrawn = this.variations.items.hse && c.clock?.hseAvailable === true;
      if (hseDrawn) chip = { ...chip, clock: { ...chip.clock, hseHz: drawHseHz(this.seed, index, hseTol, hseNominal) } };
      const machine = new Machine({ ...applyProfile(this.profile, chip, this.seed, this.variations), index, seed: this.seed, chipId: chipIds[index]! }, { nets: this.nets });
      const hsiHz = machine.rcc.clock.hsiHz;
      const hseHz = machine.rcc.clock.hseHz;
      this.drawn.push({
        chipId: chipIds[index]!,
        hsiHz,
        hsiDeviationPpm: Math.round(((hsiHz - nominal) * 1e6) / nominal),
        ...(hseDrawn ? { hseHz, hseDeviationPpm: Math.round(((hseHz - hseNominal) * 1e6) / hseNominal) } : {}),
        ramSeed: machine.config.ramSeed ?? 0,
      });
      return machine;
    });
    // 3. components: key index N + order (§6.2); their drivers join the nets of their terminals
    specs.forEach((spec, k) => {
      const comp = createComponent(spec, { index: this.chips.length + k, batchEnd: () => this.nets.batchEndNs });
      this.components.push(comp);
      for (const term of comp.terminals) {
        const ref = `${comp.id}.${term}`;
        const net = memberOfComponent.get(ref) ?? this.nets.addNet(ref);
        this.terminalNets.set(ref, net);
        const drv = comp.driver(term);
        if (drv) this.nets.attach(net, drv);
      }
    });
    for (const ref of memberOfComponent.keys()) {
      if (!this.terminalNets.has(ref)) throw new Error(`net member "${ref}": no such component terminal`);
    }
    let warnTime = 0;
    this.componentWarnings.clock = () => warnTime;
    this.clusters = buildClusters(
      this.components,
      (c) => this.chips.length + this.components.indexOf(c),
      (c, t) => this.terminalNets.get(`${c.id}.${t}`)!,
      this.nets,
      (id, message) => {
        warnTime = this.nets.batchEndNs === Infinity ? this.time : Math.min(this.nets.batchEndNs, this.time);
        this.componentWarnings.warn(id, message);
      },
      (d) => this.inputCoveredNs(d),
    );
    for (const chip of this.chips) {
      const chipId = chip.config.chipId!;
      chip.onDebugOutput = (timeNs, bytes) => this.outputs.push({ chipId, timeNs, bytes });
      chip.debug.journal = (entry) => this.journal.push({ timeNs: this.time, chipId, ...entry });
    }
  }

  /**
   * Time up to which (exclusive) the history of `d`, an input of a cluster, is final (Q-013). A running chip has executed everything
   * before its key. A sleeping chip changes nothing before its next own event, unless something wakes it: every change still to come on
   * the board is at or after the smallest key of the running chips, the next own event of a sleeping chip and the next event of a
   * cluster, and a chip reacts to a change at least a cycle later.
   */
  private inputCoveredNs(d: NetDriver): number {
    const p = d.coveredUntilNs();
    const src = d.source;
    if (src >= this.chips.length) return p;
    const c = this.chips[src]!;
    if (c.cpu.state !== CpuState.SLEEP || c.cpu.wakeCondition()) return p;
    let g = Infinity;
    for (const x of this.chips) {
      const v = x.progressNs();
      if (v < g) g = v;
    }
    for (const k of this.clusters) {
      const v = k.nextEventNs();
      if (v < g) g = v;
    }
    return p < g + 1 ? p : g + 1;
  }

  /** Current board time in nanoseconds (the end of the last completed batch). */
  get timeNs(): number {
    return this.time;
  }

  /**
   * Confirmed time (ZADANI.md §6.5): nothing before it can still change. With one lockstep board it is
   * the cut of the last batch; outputs and warnings are shown only up to it.
   */
  get confirmedTimeNs(): number {
    return this.time;
  }

  chip(id: string): Machine {
    const m = this.chips.find((c) => c.config.chipId === id);
    if (!m) throw new Error(`unknown chip "${id}"`);
    return m;
  }

  chipIdOf(index: number): string {
    return this.chips[index]!.config.chipId!;
  }

  // ------------------------------------------------------------------ run

  /**
   * Advance the board by one batch (or until `untilNs` if that is earlier). Chips that are halted
   * stay where they are; the batch ends early as soon as any chip halts. A board with a held chip
   * does not run at all (ZADANI.md §10.2).
   */
  runBatch(untilNs?: number): BatchResult {
    const held = this.holds().filter((h) => this.pendingStep === null || h.chipId !== this.pendingStep.chipId);
    if (held.length > 0) return { reason: 'held', holds: held, timeNs: this.time };
    let end = this.time + this.batchNs;
    if (untilNs !== undefined && untilNs < end) end = untilNs;
    if (end <= this.time) return { reason: 'batch', timeNs: this.time };
    // inputs from the UI change only at batch boundaries: components that depend on them are valid until `end` (§6.6)
    this.nets.batchEndNs = end;
    if (this.pendingStep !== null) return this.continueStep(end);
    this.snapshotPhase();
    const out = this.schedule(end, {});
    return this.finishBatch(out, end);
  }

  /** The scheduler of the board (lockstep; the causal scheduler of M9 plugs in here). */
  private schedule(cut: number | Cut, opts: { stepChip?: number; frozenChip?: number }): LockstepOutcome {
    if (this.scheduler === 'lockstep') return runLockstep(this.chips, cut, this.maxSliceNs !== undefined ? { ...opts, maxSliceNs: this.maxSliceNs } : opts, this.onSlice);
    const o: CausalOptions = { ...opts, beforeRun: this.beforeRun, clusters: this.clusters.length > 0, ...(this.maxSliceNs !== undefined ? { maxSliceNs: this.maxSliceNs } : {}), ...this.schedulerHooks };
    return runCausal(this.chips, cut, o, this.onSlice, this.stats);
  }

  /** Which scheduler runs the board. */
  scheduler: SchedulerKind;
  /** GDB (§10.4): when a chip stops, ALL sessions that wait for a stop get a stop reply (mode "stop all sessions", A-014); default: only the session that caused it. */
  stopAllSessions: boolean;
  /** Slices (switches between chips) and interrupted reads of the causal scheduler (benchmarks). */
  readonly stats: CausalStats & { rollbacks: number } = { slices: 0, needSync: 0, rollbacks: 0 };
  /** Test hooks of the causal scheduler: seeded permissible choices and slice lengths (§13, never used by the application). */
  schedulerHooks: Pick<CausalOptions, 'pick' | 'sliceCap'> = {};

  /** Test hook: cap the length of every slice of a chip (ns); the result must not depend on it (§13). */
  maxSliceNs: number | undefined;

  /** The canonical state of the chips at a cut (sleeping chips idle up to it, receivers look at all of the history): independent of the scheduler. */
  private normalizeAtCut(cut: Cut): void {
    for (let i = 0; i < this.chips.length; i++) {
      const c = this.chips[i]!;
      if (c.cpu.state === CpuState.SLEEP) c.runUntilNs(cutLimitNs(cut, i), { cutEvents: true });
    }
    for (let i = 0; i < this.chips.length; i++) this.chips[i]!.settle(cutLimitNs(cut, i));
    // the members of the clusters have indices above every chip: the cut excludes what they do at its time
    for (const k of this.clusters) k.advanceTo(cut.timeNs);
  }

  // ------------------------------------------------------------ alignment (§7.2)

  /**
   * Snapshots of the chips at the start of a phase of the run (a batch, a step): the state to which the chips that ran ahead are
   * restored. A chip is saved the first time it RUNS in the phase (`beforeRun`); a sleeping chip that only idles to the limit (nothing of
   * its own before it) needs just its cycle counter. Chips that did not run in the phase stand where they stood.
   */
  private phase: { timeNs: number; snaps: Array<MachineSnapshot | 'idle' | undefined>; idleCycles: number[]; clusters: ClusterState[] } | null = null;

  private snapshotPhase(): void {
    if (this.scheduler !== 'causal' || this.chips.length < 2) {
      this.phase = null;
      return;
    }
    // the clusters stand at the start of the phase (they are advanced to every cut and batch end); their outputs are not copied, a restore truncates them
    this.phase = {
      timeNs: this.time,
      snaps: new Array<MachineSnapshot | 'idle' | undefined>(this.chips.length).fill(undefined),
      idleCycles: new Array<number>(this.chips.length).fill(0),
      clusters: this.clusters.map((k) => k.saveState()),
    };
  }

  private readonly beforeRun = (i: number, limitNs: number): void => {
    const ph = this.phase;
    if (ph === null) return;
    const chip = this.chips[i]!;
    const prev = ph.snaps[i];
    if (prev !== undefined && prev !== 'idle') return; // already saved
    const idleOnly = limitNs !== Infinity && chip.cpu.state === CpuState.SLEEP && !chip.cpu.wakeCondition() && chip.progressNs() >= limitNs;
    if (idleOnly) {
      if (prev === undefined) {
        ph.snaps[i] = 'idle';
        ph.idleCycles[i] = chip.cpu.cycles;
      }
      return;
    }
    // histories of the pin drivers are not copied: a restored chip truncates them (they only grow); the flash is not copied (unchanged)
    const full = chip.saveState(chip.bus.flashGeneration, { histories: false, warnings: true });
    // (a chip that has idled since the phase began is saved at the cycle where it stood then)
    ph.snaps[i] = prev === 'idle' ? { ...full, cpu: { ...full.cpu, cycles: ph.idleCycles[i]! } } : full;
  };

  /** Put chip `i` back into the state at the start of the phase and forget what it produced since. */
  private restoreChip(i: number): void {
    const ph = this.phase!;
    const chip = this.chips[i]!;
    const chipId = this.chipIdOf(i);
    const snap = ph.snaps[i];
    if (snap === undefined) return; // it did not run in the phase
    if (snap === 'idle') chip.cpu.cycles = ph.idleCycles[i]!;
    else chip.loadState(snap);
    ph.snaps[i] = undefined; // it is in the state of the phase start again
    this.nets.truncateSource(i, ph.timeNs);
    // a cluster that derived its outputs from what the chip produced since goes back too, it derives them again on demand
    this.clusters.forEach((k, n) => {
      if (k.dependsOn(i) && k.doneNs > ph.timeNs) k.restore(ph.clusters[n]!, ph.timeNs);
    });
    this.outputs = this.outputs.filter((o) => !(o.chipId === chipId && o.timeNs >= ph.timeNs));
    this.stats.rollbacks++;
  }

  /**
   * Alignment at a stop (§7.2, causal scheduler): chip `winner` stands at its stop, the key `kA`. Chips that are BEHIND the cut run up
   * to it; chips that are AHEAD (they executed something with a key ≥ kA) are restored from the snapshot of the phase, their own
   * histories are cut back to its time and they are replayed together to the cut. The earliest stop wins: a chip that halts on the way
   * to the cut (a breakpoint with a smaller key, found only during the replay) becomes the winner and everybody is aligned to it.
   * `exempt` is a chip that has just executed a step and stands behind its instruction (it stays where it is).
   */
  private align(winner: number, haltReason: number, exempt: number): { chip: number; haltReason: number } {
    if (this.phase === null) return { chip: winner, haltReason };
    const n = this.chips.length;
    for (let guard = 0; guard < 4 * n + 8; guard++) {
      const cut: Cut = { timeNs: this.chips[winner]!.timeNs, index: winner };
      for (let i = 0; i < n; i++) {
        if (i === winner || i === exempt) continue;
        if (this.chips[i]!.progressNs() > cutLimitNs(cut, i) || this.chips[i]!.cpu.state === CpuState.HALTED) this.restoreChip(i);
      }
      const out = runCausal(this.chips, cut, { frozenChip: winner, beforeRun: this.beforeRun, clusters: this.clusters.length > 0 }, this.onSlice, this.stats);
      if (out.kind === 'halted') {
        winner = out.chip;
        haltReason = out.haltReason;
        continue;
      }
      return { chip: winner, haltReason };
    }
    throw new Error('alignment of the board does not converge (bug)');
  }

  /** Statistics hook: called after every slice of a chip (benchmarks). */
  onSlice: ((chip: number) => void) | undefined;

  private finishBatch(out: LockstepOutcome, end: number, aligned = false): BatchResult {
    switch (out.kind) {
      case 'end':
      case 'barrier':
      case 'stepped':
        // sleeping chips idle up to the cut, so that their cycle counters do not depend on how the run was sliced
        for (const c of this.chips) if (c.cpu.state === CpuState.SLEEP) c.runUntilNs(end, { cutEvents: true });
        for (const c of this.chips) c.settle(end);
        for (const k of this.clusters) k.advanceTo(end);
        this.time = end;
        this.nets.limitHistory(this.historyMax);
        return { reason: 'batch', timeNs: end };
      case 'halted': {
        // the causal scheduler lets chips run ahead: bring every chip into the cut of the stop (§7.2)
        const won = aligned ? { chip: out.chip, haltReason: out.haltReason } : this.align(out.chip, out.haltReason, -1);
        const chip = this.chips[won.chip]!;
        const chipId = this.chipIdOf(won.chip);
        this.normalizeAtCut({ timeNs: chip.timeNs, index: won.chip });
        this.time = Math.min(end, chip.timeNs);
        this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
        this.emit({ type: 'halted', chipId, timeNs: this.time, reason: won.haltReason });
        return { reason: 'halted', chipId, chipIndex: won.chip, timeNs: this.time, haltReason: won.haltReason };
      }
      case 'timeRange':
        return { reason: 'timeRange', message: out.message, timeNs: this.time };
    }
  }

  /** Run batches until board time `ns` (or a halt). Helper for tests and the CLI. */
  runUntilTime(ns: number): BatchResult {
    let r: BatchResult = { reason: 'batch', timeNs: this.time };
    while (this.time < ns) {
      r = this.runBatch(ns);
      if (r.reason !== 'batch') return r;
    }
    return r;
  }

  // ---------------------------------------------------------------- holds

  /** Chips that keep the board stopped, with the owner of each hold (ZADANI.md §10.2). */
  holds(): Hold[] {
    const out: Hold[] = [];
    for (const [chipId, owners] of this.holdSet) for (const owner of owners) out.push({ chipId, owner });
    return out;
  }

  /** The board runs only when nobody holds a chip. */
  get running(): boolean {
    return this.holdSet.size === 0;
  }

  /** Is a debugger session (GDB) attached to the chip? A stop is then held by the session (§10.4). */
  attachSession(chipId: string): void {
    this.chip(chipId);
    this.sessions.add(chipId);
  }

  detachSession(chipId: string): void {
    this.sessions.delete(chipId);
    this.release(chipId, 'gdb');
  }

  hasSession(chipId: string): boolean {
    return this.sessions.has(chipId);
  }

  /** Mark `chipId` as held by `owner` (the chip stays halted until every hold is released). */
  holdChip(chipId: string, owner: HoldOwner): void {
    let set = this.holdSet.get(chipId);
    if (!set) this.holdSet.set(chipId, (set = new Set()));
    const had = set.size;
    set.add(owner);
    if (set.size !== had) this.emit({ type: 'waitingFor', holds: this.holds() });
  }

  /** Release one hold; when it was the last one of a halted chip, the chip resumes. */
  release(chipId: string, owner: HoldOwner): void {
    const set = this.holdSet.get(chipId);
    if (!set || !set.delete(owner)) return;
    if (set.size === 0) {
      this.holdSet.delete(chipId);
      this.chip(chipId).debug.resume();
      this.emit({ type: 'resumed', chipId });
    }
    this.emit({ type: 'waitingFor', holds: this.holds() });
  }

  /** Release every hold of `owner` (UI Run); chips that are still held by someone else stay halted. */
  resumeOwner(owner: HoldOwner): void {
    for (const chipId of [...this.holdSet.keys()]) this.release(chipId, owner);
  }

  /** Force-resume everything (all holds are dropped). */
  resume(): void {
    for (const chipId of [...this.holdSet.keys()]) {
      for (const owner of [...(this.holdSet.get(chipId) ?? [])]) this.release(chipId, owner);
    }
    for (const c of this.chips) c.cpu.resume();
  }

  /**
   * Halt every chip that is running, between instructions (pause from the UI or Ctrl-C from GDB;
   * ZADANI.md §6.6: the board stands at the batch boundary). The halt is held by the session of the chip
   * when there is one, else by the UI.
   */
  halt(reason: number = HaltReason.PAUSE, onlyChip?: string): void {
    for (let i = 0; i < this.chips.length; i++) {
      const chip = this.chips[i]!;
      const chipId = this.chipIdOf(i);
      if (onlyChip !== undefined && chipId !== onlyChip) continue;
      if (!chip.debug.halted) chip.debug.halt(reason);
      this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
      this.emit({ type: 'halted', chipId, timeNs: this.time, reason: chip.cpu.haltReason });
    }
  }

  /**
   * Step `chipId` (ZADANI.md §10.2, §10.4): its next instruction executes (an interrupt entry plus the first instruction of the
   * handler count as one), then the board runs to the cut of the key of its NEXT instruction: every other chip executes
   * everything with a smaller key. A breakpoint of another chip in that interval stops the board earlier (the step of
   * `chipId` is done anyway, it stands behind its instruction). While the stepped chip has not had its turn yet and another
   * chip halts first, the step stays pending and continues when the board runs again.
   * Chips held by a GDB session block the step (the board does not run, §10.4); chips held by the UI are released (the Step
   * button advances the whole board).
   */
  step(chipId: string, owner: HoldOwner = 'ui'): BatchResult {
    this.chip(chipId);
    this.pendingStep = { chipId, owner };
    return this.continueStep(this.time + this.batchNs);
  }

  private pendingStep: { chipId: string; owner: HoldOwner } | null = null;

  private continueStep(end: number): BatchResult {
    const ps = this.pendingStep!;
    const idx = this.chip(ps.chipId).config.index;
    const chip = this.chips[idx]!;
    // chips held by a GDB session block the step (the board does not run, §10.4); it stays pending and goes on when the board runs again
    const blocking = this.holds().filter((h) => h.chipId !== ps.chipId && h.owner === 'gdb');
    if (blocking.length > 0) return { reason: 'held', holds: blocking, timeNs: this.time };
    for (const h of this.holds()) if (h.chipId !== ps.chipId && h.owner === 'ui') this.release(h.chipId, 'ui');
    if (chip.debug.halted) chip.cpu.resume();
    this.nets.batchEndNs = end;
    // Until the stepped chip has had its turn the chips run in the exact order of the keys (lockstep, nothing to align): the
    // causal scheduler could let another chip run ahead and stop at a later key before the step. After the step the causal scheduler
    // brings the others to the cut of the next instruction of the stepped chip.
    this.phase = null;
    const out = runLockstep(this.chips, end, { stepChip: idx }, this.onSlice);
    if (out.kind === 'halted' && out.chip !== idx) return this.finishBatch(out, end, true); // another chip stops the board first: the step stays pending
    this.pendingStep = null;
    if (out.kind === 'timeRange') return this.finishBatch(out, end);
    let stepReason: number;
    if (out.kind === 'stepped') {
      if (out.result.reason === 'timeRange') return { reason: 'timeRange', message: out.result.message, timeNs: this.time };
      stepReason = chip.cpu.haltReason;
    } else if (out.kind === 'halted') {
      stepReason = out.haltReason; // the stepped chip itself halted (fault, breakpoint of a sleeping wake-up …)
    } else {
      // the chip did not wake up before the end of the batch: the step ends at the boundary on the `wfi` (§10.4)
      chip.cpu.halt(HaltReason.STEP);
      chip.warnings.warn('W-STEP-SLEEP', 'step: the sleeping chip did not wake up before the end of the batch', chip.config.chipId, chip.cpu.pc);
      stepReason = HaltReason.STEP;
    }
    this.holdChip(ps.chipId, ps.owner);
    // the board catches up with the next instruction of the stepped chip
    let out3: LockstepOutcome = { kind: 'end' };
    let aligned = false;
    if (out.kind === 'stepped') {
      this.snapshotPhase();
      if (this.phase !== null) {
        // causal scheduler: the other chips may have run ahead of the next instruction of the stepped chip: align them to its cut (§7.2)
        const won = this.align(idx, stepReason, idx);
        out3 = won.chip === idx ? { kind: 'barrier', chip: idx } : { kind: 'halted', chip: won.chip, haltReason: won.haltReason };
        aligned = true;
      } else out3 = this.schedule(end, { frozenChip: idx });
    }
    if (out3.kind === 'halted' && out3.chip !== idx) {
      // another chip halted first: its stop wins, the step of this chip is done and stands behind its instruction (§10.4)
      this.emit({ type: 'halted', chipId: ps.chipId, timeNs: chip.timeNs, reason: stepReason });
      const r = this.finishBatch(out3, end, aligned);
      return r;
    }
    if (out3.kind === 'timeRange') return this.finishBatch(out3, end);
    if (out3.kind === 'barrier') this.normalizeAtCut({ timeNs: chip.timeNs, index: idx });
    else for (const c of this.chips) if (c.cpu.state === CpuState.SLEEP) c.runUntilNs(end, { cutEvents: true });
    this.time = out3.kind === 'barrier' ? Math.min(end, chip.timeNs) : end;
    this.emit({ type: 'halted', chipId: ps.chipId, timeNs: this.time, reason: stepReason });
    return { reason: 'halted', chipId: ps.chipId, chipIndex: idx, timeNs: this.time, haltReason: stepReason };
  }

  /** Reset one chip like SYSRESET (SRAM survives, A-027); with `halt` it stops before the first instruction. */
  resetChip(chipId: string, opts: { halt?: boolean } = {}): void {
    const chip = this.chip(chipId);
    chip.debug.resetChip(opts);
    if (opts.halt === true) {
      this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
      this.emit({ type: 'halted', chipId, timeNs: this.time, reason: HaltReason.RESET });
    }
  }

  /** Reset the whole board; `cold` is a power cycle (SRAM and registers get the configured pattern, ZADANI.md §6.8). */
  reset(opts: { cold?: boolean } = {}): void {
    for (let i = 0; i < this.chips.length; i++) {
      const chip = this.chips[i]!;
      const chipId = this.chipIdOf(i);
      if (opts.cold === true) {
        chip.powerOn();
        this.journal.push({ timeNs: this.time, chipId, kind: 'coldReset' });
      } else {
        chip.debug.resetChip();
      }
      // the reset leaves the chip running: nobody holds it any more
      if (this.holdSet.delete(chipId)) this.emit({ type: 'resumed', chipId });
    }
    this.emit({ type: 'waitingFor', holds: this.holds() });
  }

  /**
   * Load a firmware image into the flash of `chipId` and power-cycle that chip (a cold start: SRAM and
   * registers get the configured pattern). Any hold of the chip is dropped.
   */
  loadElf(chipId: string, bytes: Uint8Array): LoadedElf {
    const chip = this.chip(chipId);
    const elf = chip.loadElf(bytes);
    chip.powerOn();
    this.journal.push({ timeNs: this.time, chipId, kind: 'loadElf', size: bytes.length });
    if (this.holdSet.delete(chipId)) {
      this.emit({ type: 'resumed', chipId });
      this.emit({ type: 'waitingFor', holds: this.holds() });
    }
    return elf;
  }

  /** Like `loadElf`, for any firmware file (ELF, Intel HEX, raw BIN; the extension decides, M14). */
  loadFirmware(chipId: string, bytes: Uint8Array, fileName: string): void {
    const chip = this.chip(chipId);
    chip.loadFirmware(bytes, fileName);
    chip.powerOn();
    this.journal.push({ timeNs: this.time, chipId, kind: 'loadElf', size: bytes.length });
    if (this.holdSet.delete(chipId)) {
      this.emit({ type: 'resumed', chipId });
      this.emit({ type: 'waitingFor', holds: this.holds() });
    }
  }

  // --------------------------------------------------- components, pins

  component(id: string): Component {
    const c = this.components.find((x) => x.id === id);
    if (!c) throw new Error(`unknown component "${id}"`);
    return c;
  }

  /** Press or release a button / switch from the UI: the change gets the nearest batch boundary as its time (§6.6, §7.1). */
  setButton(componentId: string, pressed: boolean): void {
    const c = this.component(componentId);
    if (!(c instanceof Button)) throw new Error(`component "${componentId}" is not a button`);
    c.setPressed(this.time, pressed);
    this.journal.push({ timeNs: this.time, kind: 'button', componentId, pressed });
  }

  /** Set the voltage of an analog source from the UI (slider): the change gets the nearest batch boundary as its time (§6.6, §7.1). */
  setAnalog(componentId: string, volts: number): void {
    const c = this.component(componentId);
    if (!(c instanceof AnalogSource)) throw new Error(`component "${componentId}" is not an analog source`);
    c.setVolts(this.time, volts);
    this.journal.push({ timeNs: this.time, kind: 'analog', componentId, volts });
  }

  /** Change VDD of a chip (ADC reference, PVD): like every input from outside it acts at the nearest batch boundary (§6.6, §7.1). */
  setChipVdd(chipId: string, volts: number): void {
    if (!(volts >= 1.8 && volts <= 5.5)) throw new Error(`vdd must be a voltage between 1.8 and 5.5 (got ${volts})`);
    this.chip(chipId).setVdd(volts);
    this.journal.push({ timeNs: this.time, kind: 'vdd', chipId, volts });
  }

  /** The HSE oscillator of a chip fails (the clock security system reacts, TRM 3.3.6); acts at the nearest batch boundary. */
  failHse(chipId: string): void {
    this.chip(chipId).failHse();
    this.journal.push({ timeNs: this.time, kind: 'hseFail', chipId });
  }

  /**
   * Set a value source of a generic I2C / SPI device from the UI (M13): the device gets it as an event of its own at the nearest batch
   * boundary (§6.6, §7.1); the firmware reads it from then on.
   */
  setDeviceValue(componentId: string, name: string, value: number): void {
    const c = this.component(componentId) as Partial<{ valueIndex(n: string): number }>;
    const k = c.valueIndex?.(name) ?? -1;
    if (k < 0) throw new Error(`component "${componentId}" has no value "${name}"`);
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error(`value of "${componentId}.${name}" must be an integer 0…2³²−1`);
    const cluster = this.clusters.find((x) => x.members.some((m) => m.id === componentId))!;
    cluster.postInput(componentId, this.time, 100 + k, value);
    this.journal.push({ timeNs: this.time, kind: 'deviceValue', componentId, name, value });
  }

  /** Force a pin from the UI (`1` / `0` drive it strongly, `z` lets go), a stimulus that changes at batch boundaries (§6.6, §7.1). */
  forcePin(chipId: string, pin: string, drive: PinDrive): void {
    const chip = this.chip(chipId);
    const m = /^P([ACD])([0-7])$/.exec(pin);
    if (!m || (PORT_PINS[m[1] as PortName] & (1 << Number(m[2]))) === 0) throw new Error(`chip "${chipId}" has no pin "${pin}"`);
    const key = `${chipId}.${pin}`;
    let d = this.stimuli.get(key);
    if (!d) {
      const net = this.nets.pinNet(chip.config.index, pin);
      d = new BoundaryDriver(`ui.${key}`, this.chips.length + this.components.length + this.stimuli.size, () => this.nets.batchEndNs);
      this.nets.attach(net, d);
      this.stimuli.set(key, d);
    }
    d.set(this.time, drive === 'z' ? Drive.Z : drive === '0' ? Drive.LOW : Drive.HIGH);
    this.journal.push({ timeNs: this.time, chipId, kind: 'pin', pin, drive });
  }

  /** The values the variation mode drew, as text lines for the log of the UI (§6.8). */
  drawnLines(): string[] {
    const hz = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return this.drawn.map((d) => `${d.chipId}: HSI ${hz(d.hsiHz)} Hz (${d.hsiDeviationPpm >= 0 ? '+' : ''}${(d.hsiDeviationPpm / 10_000).toFixed(2)} %)${d.hseHz !== undefined ? `, HSE ${hz(d.hseHz)} Hz (${d.hseDeviationPpm! >= 0 ? '+' : ''}${d.hseDeviationPpm} ppm)` : ''}, RAM pattern seed ${d.ramSeed}`);
  }

  /** The nets with their members (`chip.PD5`, `component.terminal`), for the board view and the logic analyzer. */
  netList(): Array<{ name: string; members: string[] }> {
    const members = new Map<string, string[]>();
    for (const [i, chip] of this.chips.entries()) {
      for (const port of ['A', 'C', 'D'] as const) {
        for (let k = 0; k < 8; k++) {
          const net = chip.gpio[port].netOf(k);
          if (!net) continue;
          let a = members.get(net.name);
          if (!a) members.set(net.name, (a = []));
          a.push(`${this.chipIdOf(i)}.P${port}${k}`);
        }
      }
    }
    for (const [ref, net] of this.terminalNets) {
      let a = members.get(net.name);
      if (!a) members.set(net.name, (a = []));
      a.push(ref);
    }
    return this.nets.nets.filter((n) => members.has(n.name)).map((n) => ({ name: n.name, members: members.get(n.name)! }));
  }

  /** State of the pins and components at the confirmed time, for the UI (§12). */
  pinsView(): BoardPinsView {
    const t = this.confirmedTimeNs;
    const from = Math.max(0, t - 50_000_000); // LED brightness: fraction of the last 50 ms spent high
    const chips = this.chips.map((chip) => {
      const pins: PinView[] = [];
      for (const port of ['A', 'C', 'D'] as const) {
        const g = chip.gpio[port];
        for (let i = 0; i < 8; i++) {
          const net = g.netOf(i);
          if (!net) continue;
          const code = this.nets.read(net, t, 0, 0);
          const pin = `P${port}${i}`;
          const f = this.stimuli.get(`${chip.config.chipId}.${pin}`);
          pins.push({
            name: pin,
            mode: g.pinMode(i),
            level: (code & 1) as 0 | 1,
            floating: ((code >> 1) & 1) !== 0,
            short: ((code >> 1) & 2) !== 0,
            net: net.name,
            forced: !f || f.state === Drive.Z ? 'z' : f.state === Drive.LOW ? '0' : '1',
          });
        }
      }
      return { chipId: chip.config.chipId!, pins };
    });
    const components = this.components.map((c) => {
      const term = c.terminals[0]!;
      const net = this.terminalNets.get(`${c.id}.${term}`) ?? null;
      const code = net ? this.nets.read(net, t, 0, 0) : 0;
      return { ...c.view(), net: net ? net.name : null, level: code & 1, duty: net ? this.nets.highFraction(net, from, t) : 0 };
    });
    return { chips, components };
  }

  // ------------------------------------------------------------- console

  /**
   * Text typed in the console of `chipId`. Its time is the nearest batch boundary, which is the current
   * board time because the board is between batches whenever a command arrives (ZADANI.md §6.6, §7.1).
   */
  sendConsoleInput(chipId: string, input: string | Uint8Array): void {
    const bytes = typeof input === 'string' ? utf8Encode(input) : input.slice();
    this.chip(chipId).sendConsoleInput(bytes);
    this.journal.push({ timeNs: this.time, chipId, kind: 'console', bytes });
  }

  /** Attach / detach the emulated programmer of a chip (a change of configuration at the batch boundary). */
  setDebuggerAttached(chipId: string, attached: boolean): void {
    this.chip(chipId).setDebuggerAttached(attached);
    this.journal.push({ timeNs: this.time, chipId, kind: 'debugger', attached });
  }

  /**
   * Console output up to the confirmed time (ZADANI.md §6.5), in board-time order; later output stays
   * queued until a later batch confirms it.
   */
  takeConfirmedOutput(): BoardOutput[] {
    const limit = this.confirmedTimeNs;
    const ready: BoardOutput[] = [];
    const rest: BoardOutput[] = [];
    for (const o of this.outputs) (o.timeNs < limit ? ready : rest).push(o);
    this.outputs = rest;
    ready.sort((a, b) => a.timeNs - b.timeNs);
    return ready;
  }

  /** Warnings of all chips (de-duplicated, with counts) whose first occurrence is confirmed (ZADANI.md §6.5, §11). */
  warnings(): WarningRecord[] {
    const out: WarningRecord[] = [];
    for (const c of this.chips) for (const w of c.warnings.records) if (w.timeNs < this.confirmedTimeNs) out.push(w);
    for (const w of this.componentWarnings.records) if (w.timeNs < this.confirmedTimeNs) out.push(w);
    return out.sort((a, b) => a.timeNs - b.timeNs);
  }

  // --------------------------------------------------------------- events

  onEvent(listener: (e: BoardEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: BoardEvent): void {
    for (const l of this.listeners) l(e);
  }

  // ------------------------------------------------------------ snapshots

  /** Snapshot of every chip (the board is between batches, so this is a consistent cut). */
  saveState(): BoardSnapshot {
    const stimuli: Record<string, unknown> = {};
    for (const [k, d] of this.stimuli) stimuli[k] = d.saveState();
    return {
      timeNs: this.time,
      chips: this.chips.map((c) => c.saveState()),
      components: this.components.map((c) => c.saveState()),
      clusters: this.clusters.map((k) => k.saveState({ histories: true })),
      stimuli,
    };
  }

  /**
   * Restore a snapshot of this board (same configuration) taken by `saveState` between batches: the board continues exactly as the
   * board it was taken from (§7.1). Stimuli of the UI that did not exist then are released.
   */
  loadState(s: BoardSnapshot): void {
    this.chips.forEach((c, i) => c.loadState(s.chips[i]!));
    this.components.forEach((c, i) => c.loadState(s.components[i]));
    this.clusters.forEach((k, i) => k.loadState(s.clusters[i]!));
    for (const [k, d] of this.stimuli) {
      const st = s.stimuli[k];
      if (st !== undefined) d.loadState(st as Parameters<BoundaryDriver['loadState']>[0]);
      else d.history.clear();
    }
    this.time = s.timeNs;
    this.phase = null;
  }
}
