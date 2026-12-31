// Board: N chips on one time axis (ZADANI.md §6.1, §6.2, §6.6, §10.2). M2 contains the board with one or
// more chips WITHOUT connections (nets, components and the lockstep scheduler arrive in M4/M8);
// the API is already the final one: `runBatch()` advances the whole board by one batch of board
// time and ends on a cut at the batch boundary.
//
// M3 adds the debug API of the board (§10.2): holds, halt / resume / step / reset, the confirmed time
// (§6.5) with the console output and warnings released only up to it, and the input journal (§7.1).
import type { WarningRecord } from '../assumptions';
import { isObserver } from '../components/observers';
import { createComponent } from '../components/parts';
import { Button, Led, Resistor } from '../components/parts';
import { componentDesc } from '../components/catalog';
import { AnalogSource } from '../components/analog';
import { TouchPad } from '../components/touchpad';
import type { Component, ComponentSpec, ComponentView } from '../components/component';
import { buildClusters, isBehaviour } from '../components/cluster';
import type { NetDriver } from '../nets/driver';
import type { Behaviour, Cluster, ClusterState } from '../components/cluster';
import { SERIAL_SEND_MAX, SerialMonitor, packSerial } from '../components/serial';
import { WarningLog } from '../assumptions';
import { CpuState, HaltReason } from '../cpu/cpu';
import type { JournalWrite } from '../debug/chipDebug';
import type { LoadedElf } from '../loader/elf';
import { ChipImage, Machine } from '../machine';
import type { MachineConfig, MachineSnapshot } from '../machine';
import { BoundaryDriver } from '../nets/drivers';
import { Drive } from '../nets/history';
import type { History } from '../nets/history';
import { NetSet, historyOf, neededFrom } from '../nets/netset';
import type { HistoryNeeds, Net } from '../nets/netset';
import type { PinMode } from '../peripherals/gpio';
import { partNames, partOf, pinName } from '../chips';
import { runCausal } from './causal';
import { BoardErc } from './erc';
import { WiringError, resolveWiring } from './wiring';
import { cutLimitNs } from './lockstep';
import type { CausalOptions, CausalStats } from './causal';
import { runLockstep } from './lockstep';
import type { Cut, LockstepOptions, LockstepOutcome } from './lockstep';
import { applyProfile, PROFILES } from './profiles';
import { CHECKPOINT_OVERHEAD_BYTES, CHIP_IMAGE_OVERHEAD_BYTES, CheckpointList, DEFAULT_CHECKPOINT_BUDGET_BYTES, DEFAULT_SPACING, HISTORY_ENTRY_BYTES, cutLE, cutLT, releaseCheckpoint } from './reverse';
import type { Checkpoint, FirmwareSource, ReverseConfig, ReverseOutcome, Timeline } from './reverse';
import { base64Decode, base64Encode, decodeValue, encodeValue } from '../snapshot/codec';
import { PageStore, PageTable, StateImage, StateImager } from '../snapshot/pages';
import type { SnapshotContext } from '../snapshot/pages';
import { StateReader, StateWriter, applyState, describeState, schemaText } from '../snapshot/state';
import type { StateArchive, Stateful } from '../snapshot/state';
import { fingerprint } from '../util/hash';
import { SESSION_FORMAT, SESSION_FORMAT_VERSION, SessionError, checkSession } from '../snapshot/session';
import type { SessionChip, SessionFile } from '../snapshot/session';
import { sha256Hex } from '../util/sha256';
import { HSE_TOLERANCE_PPM, drawHseHz, drawLsiHz, drawHsiHz, resolveVariations } from './variations';
import { FlashRegs } from '../peripherals/flashreg';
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
  /**
   * An LED without a cathode and a button without its other side are open there (`board.json` since version 3 says `"to": "gnd"` when they are on
   * the ground). Absent: they are on the ground, as in the boards and session files before.
   */
  readonly openTerminals?: boolean;
  /** Memory limit of the net histories: changes kept per driver (§6.3, default 100 000). */
  readonly netHistoryMaxEntries?: number;
  /** GDB settings of the board (`board.json` `gdb`). */
  readonly gdb?: { readonly stopAll?: boolean };
  /** Scheduler of the board (§6.4, §6.7): `causal` (default) or `lockstep` (the reference, slower). The result is the same. */
  readonly scheduler?: SchedulerKind;
  /** Variation mode (§6.8): on / off, or a selection of items; the profile gives the default. */
  readonly variations?: VariationsSpec;
  /**
   * Reverse debugging and the session file (§7.1, §7.4, M15): the board takes checkpoints (snapshots of the whole board) at batch
   * boundaries and keeps the net histories back to the oldest of them. `true` = the defaults (`DEFAULT_SPACING`,
   * `DEFAULT_CHECKPOINT_BUDGET_BYTES`); off by default (a headless series does not need it).
   */
  readonly reverse?: boolean | ReverseConfig;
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

/** ", flash 2.81 / 2.95 / 2.60 ms": the drawn times of `DrawnValues.flashMs`, or nothing. */
export const flashText = (d: DrawnValues): string => (d.flashMs !== undefined ? `, flash ${d.flashMs.map((t) => t.toFixed(2)).join(' / ')} ms` : '');

/** The values the variation mode drew at power-on, for the log of the UI and of `apps/cli` (§6.8). */
export interface DrawnValues {
  readonly chipId: string;
  readonly hsiHz: number;
  readonly hsiDeviationPpm: number;
  /** Frequency of the LSI (P11 a): drawn, from the configuration, or the typical 128 kHz. */
  readonly lsiHz: number;
  readonly lsiDeviationPpm: number;
  /** HSE of the chip in Hz when the variation of the crystal is on (§6.8, M14); absent otherwise. */
  readonly hseHz?: number;
  readonly hseDeviationPpm?: number;
  /** Times of a page erase, a page and a half word of the FLASH in ms, when their variation is on (P16 a; CH32V003 only). */
  readonly flashMs?: readonly [erase: number, page: number, halfword: number];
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
  /** The chip, or the serial monitor (the names of chips and components differ). */
  readonly chipId: string;
  readonly timeNs: number;
  readonly bytes: Uint8Array;
}

/** One entry of the input journal (ZADANI.md §7.1): everything from outside the board with its board time. */
export type JournalEntry = {
  readonly timeNs: number;
  /**
   * Index of the chip whose stop is the cut of this entry (§6.2, §7.1: "klíč = řez zastavení"); absent at a batch boundary (the cut
   * is `(timeNs, −∞)`). With `timeNs` it is the exact place where a replay applies the entry.
   */
  readonly cutIndex?: number;
} & (
  | ({ readonly chipId: string } & (
      | { readonly kind: 'console'; readonly bytes: Uint8Array }
      | { readonly kind: 'debugger'; readonly attached: boolean }
      | { readonly kind: 'coldReset' }
      /** Firmware loaded into a chip (`bytes` and `name` let a replay and a session file load it again). */
      | { readonly kind: 'loadElf'; readonly size: number; readonly bytes?: Uint8Array; readonly name?: string }
      /** A pin forced from the UI (`z` releases it). */
      | { readonly kind: 'pin'; readonly pin: string; readonly drive: PinDrive }
      | JournalWrite
    ))
  /** A button / switch pressed or released in the UI. */
  | { readonly kind: 'button'; readonly componentId: string; readonly pressed: boolean }
  /** The voltage of an analog source set in the UI (slider). */
  | { readonly kind: 'analog'; readonly componentId: string; readonly volts: number }
  /** A touch pad touched or released in the UI (M22). */
  | { readonly kind: 'touch'; readonly componentId: string; readonly touched: boolean }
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
  /** Number of the pin of the package, or null: the GPIO is not brought out (§5.13.3). */
  readonly lead: string | null;
  /** Other GPIO bonded to the same pin of the package. */
  readonly shared: readonly string[];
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
  | { readonly type: 'waitingFor'; readonly holds: readonly Hold[] }
  /** The board went to another time of the recording (`reverseStep`, `reverseContinue`, `seek`): whoever shows its state (the UI) must show it again. */
  | { readonly type: 'jumped'; readonly timeNs: number };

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
  /** The electrical rule check of the board (§6.10); the supplies of the chips are looked at again when one changes. */
  private erc!: BoardErc;
  private readonly stimuli = new Map<string, BoundaryDriver>();
  private readonly historyMax: number;
  private readonly terminalNets = new Map<string, Net>();
  /** The terminals of a component that have a net: all but the optional ones that are not wired. */
  private readonly terminalsOf = new Map<Component, readonly string[]>();
  /** Supply pins of the chips on the nets of the board (`chip0.VDD`); they drive nothing. */
  private readonly supplyPins = new Map<string, Net>();
  /** The variation mode as resolved from the profile and the configuration (§6.8). */
  readonly variations: ResolvedVariations;
  /** What the variation mode drew for every chip at power-on. */
  readonly drawn: DrawnValues[] = [];
  /** The cut where the board stands between operations (§6.2): a batch boundary `(T, −∞)` or the stop of a chip `(t, index)`. */
  private cut: Cut = { timeNs: 0, index: -1 };
  /** Entries of the journal applied so far; fewer than `journal.length` when the board stands in the past (reverse debugging, §7.4). */
  private journalPos = 0;
  /** A silent replay is running: debugger writes and inputs are applied, not recorded. */
  private replaying = false;
  /** Reverse debugging (`BoardConfig.reverse`): the checkpoints, oldest first, and the limits. */
  private readonly reverseCfg: { budgetBytes: number } | null;
  private readonly checkpoints: CheckpointList<Checkpoint>;
  /** What the snapshots of this board share: the pages (§7.1) and the buffers of the packing. */
  private readonly snap: SnapshotContext = { store: new PageStore(), writer: new StateWriter(), reader: new StateReader() };
  /** State of the components without behaviour, of the pins forced from the UI and of the warnings of the components. */
  private readonly parts: Stateful = { visitState: (a) => this.visitParts(a) };
  private readonly partsImager = new StateImager(this.parts);
  /** The furthest board time the board has run (the present); the board stands earlier after a reverse step. */
  private hwCut: Cut = { timeNs: 0, index: -1 };
  /** Console output before this time was delivered once already: a replay does not deliver it again (§6.5). */
  private deliveredNs = 0;
  /** The firmware file loaded into a chip through the board (name and bytes), or null: what a change of the part loads again (M23). */
  firmwareImage(chipId: string): { readonly name: string; readonly bytes: Uint8Array } | null {
    return this.firmware[this.chips.findIndex((c) => c.config.chipId === chipId)] ?? null;
  }

  /** The firmware files loaded through the board (kept for the session file, §7.4). */
  private firmware: ReadonlyArray<FirmwareSource | null>;
  /** The configuration the board was built from (the session file keeps it, §7.4). */
  private readonly configData: BoardConfig;

  constructor(config: BoardConfig) {
    if (config.chips.length < 1) throw new Error('a board needs at least one chip');
    this.configData = config;
    this.seed = config.seed ?? 0;
    this.batchNs = config.batchNs ?? DEFAULT_BATCH_NS;
    this.profile = config.profile ?? 'dev';
    this.historyMax = config.netHistoryMaxEntries ?? 100_000;
    this.scheduler = config.scheduler ?? 'causal';
    this.stopAllSessions = config.gdb?.stopAll === true;
    const rv = config.reverse;
    this.reverseCfg = rv === undefined || rv === false ? null : { budgetBytes: (rv === true ? undefined : rv.budgetBytes) ?? DEFAULT_CHECKPOINT_BUDGET_BYTES };
    const interval = typeof rv === 'object' ? rv.intervalNs : undefined;
    if (interval !== undefined && !(interval > 0)) throw new RangeError('reverse.intervalNs must be positive');
    this.checkpoints = new CheckpointList<Checkpoint>(interval === undefined ? DEFAULT_SPACING : [{ ageNs: Infinity, intervalNs: interval }], releaseCheckpoint);
    this.firmware = config.chips.map(() => null);
    const chipIds = config.chips.map((c, index) => c.chipId ?? `chip${index}`);
    const specs = config.components ?? [];
    const parts = config.chips.map((c) => partOf(c.part));
    // 1. nets of the configuration; every member pin is assigned before the chips create their drivers
    const memberOfComponent = new Map<string, Net>();
    // what the supply symbols, resistors, buttons and LEDs on the nets mean (Q-044); a board without them keeps its nets as they are
    const wiring = resolveWiring({ chips: config.chips.map((c, i) => ({ id: chipIds[i]!, part: parts[i]!, vdd: c.vdd })), components: specs, nets: config.nets ?? [], openTerminals: config.openTerminals === true });
    if (wiring.errors.length > 0) throw new WiringError(wiring.errors);
    for (const n of wiring.nets) {
      const net = this.nets.addNet(n.id);
      if (n.joined.length > 0) this.nets.join(net, n.joined, n.resistors);
      for (const ref of n.pins) {
        const dot = ref.indexOf('.');
        const owner = ref.slice(0, dot);
        const pin = ref.slice(dot + 1);
        const ci = chipIds.indexOf(owner);
        if (ci >= 0) {
          const part = parts[ci]!;
          if (part.package.pins.some((p) => p.supply === pin)) {
            this.supplyPins.set(ref, net);
            continue;
          }
          if (!part.hasGpio(pin)) throw new Error(`net "${n.id}": chip "${owner}" (${part.name}) has no pin "${pin}" (${part.gpioText()})`);
          const lead = part.pinOf(pin);
          if (lead === null) throw new Error(`net "${n.id}": ${pin} of the ${part.chip.family} is not brought out in the package ${part.package.name} (${part.name}, chip "${owner}")`);
          // all GPIO bonded to one pin of the package are on the net of that pin (§5.13.3)
          for (const g of lead.gpio) {
            const other = this.nets.assignedNet(ci, g);
            if (other !== undefined && other !== net) throw new Error(`net "${n.id}": ${owner}.${pin} is on pin ${lead.number} (${lead.gpio.join(' + ')}) of the ${part.name}, which is already on the net "${other.name}"`);
            this.nets.assignPin(ci, g, net);
          }
        } else memberOfComponent.set(ref, net);
      }
    }
    // pins of a package with several GPIO that no net of the board uses are a net of their own
    parts.forEach((part, ci) => {
      for (const lead of part.package.pins) {
        if (lead.gpio.length < 2 || this.nets.assignedNet(ci, lead.gpio[0]!) !== undefined) continue;
        const net = this.nets.addNet(`chip${ci}.pin${lead.number}`);
        for (const g of lead.gpio) this.nets.assignPin(ci, g, net);
      }
    });
    // 2. chips (they attach their pin drivers to the nets)
    this.variations = resolveVariations(PROFILES[this.profile].variations, config.variations);
    this.chips = config.chips.map((given, index) => {
      const volts = wiring.chipVdd.get(chipIds[index]!);
      const c = volts === undefined ? given : { ...given, vdd: volts };
      // HSI of the chip: drawn once at power-on unless the configuration fixes it (explicit settings win)
      let chip = c;
      const nominal = c.clock?.hsiHz ?? parts[index]!.chip.clock.hsiHz;
      if (this.variations.items.hsi && c.clock?.hsiHz === undefined) chip = { ...c, clock: { ...c.clock, hsiHz: drawHsiHz(this.seed, index, this.variations.hsiRange, nominal) } };
      // HSE of the chip: `clock.hseHz` is the NOMINAL frequency of the crystal; the actual one is drawn once at power-on within `clock.hseTolerancePpm` (§6.8, M14).
      // The tolerance 0 or the item off gives the nominal frequency exactly. Only a chip WITH an oscillator (`hseAvailable`) has a crystal to draw (and to log).
      const hseNominal = c.clock?.hseHz ?? parts[index]!.chip.clock.hseHz;
      const hseTol = c.clock?.hseTolerancePpm ?? HSE_TOLERANCE_PPM;
      const hseDrawn = this.variations.items.hse && c.clock?.hseAvailable === true;
      if (hseDrawn) chip = { ...chip, clock: { ...chip.clock, hseHz: drawHseHz(this.seed, index, hseTol, hseNominal) } };
      // LSI of the chip: drawn once at power-on unless the configuration fixes it (P11 a)
      const lsiNominal = parts[index]!.chip.clock.lsiHz;
      if (this.variations.items.lsi && c.clock?.lsiHz === undefined) chip = { ...chip, clock: { ...chip.clock, lsiHz: drawLsiHz(this.seed, index) } };
      const machine = new Machine({ ...applyProfile(this.profile, chip, this.seed, this.variations), index, seed: this.seed, chipId: chipIds[index]! }, { nets: this.nets });
      const hsiHz = machine.rcc.clock.hsiHz;
      const hseHz = machine.rcc.clock.hseHz;
      this.drawn.push({
        chipId: chipIds[index]!,
        hsiHz,
        hsiDeviationPpm: Math.round(((hsiHz - nominal) * 1e6) / nominal),
        lsiHz: machine.rcc.clock.lsiHz,
        lsiDeviationPpm: Math.round(((machine.rcc.clock.lsiHz - lsiNominal) * 1e6) / lsiNominal),
        ...(hseDrawn ? { hseHz, hseDeviationPpm: Math.round(((hseHz - hseNominal) * 1e6) / hseNominal) } : {}),
        ...(this.variations.items.flash && machine.flashRegs instanceof FlashRegs ? { flashMs: [machine.vary.flashNs('erase', 0) / 1e6, machine.vary.flashNs('page', 0) / 1e6, machine.vary.flashNs('halfword', 0) / 1e6] as const } : {}),
        ramSeed: machine.config.ramSeed ?? 0,
      });
      return machine;
    });
    // 3. components: key index N + order (§6.2); their drivers join the nets of their terminals
    specs.forEach((spec, k) => {
      const wired = wiring.components.get(spec.id);
      const comp = createComponent(spec, { index: this.chips.length + k, batchEnd: () => this.nets.batchEndNs, seed: this.seed, ...(wired !== undefined ? { wiring: wired } : {}) });
      this.components.push(comp);
      // an optional terminal (the cathode of an LED, a supply pin) is there only when it is wired
      const optional = (componentDesc(comp.type)?.terminals ?? []).flatMap((t) => (t.optional === true && memberOfComponent.has(`${comp.id}.${t.name}`) ? [t.name] : []));
      const terminals = [...comp.terminals, ...optional];
      this.terminalsOf.set(comp, terminals);
      for (const term of terminals) {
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
      (id, message, subject) => {
        warnTime = this.nets.batchEndNs === Infinity ? this.time : Math.min(this.nets.batchEndNs, this.time);
        if (subject === undefined) this.componentWarnings.warn(id, message);
        else this.componentWarnings.warnAbout(subject, id, message);
      },
      (d) => this.inputCoveredNs(d),
      // (a wired supply pin does not count: it would join every device of a supply into one cluster)
      (c) => this.terminalsOf.get(c)!.filter((t) => c.terminals.includes(t) || c.driver(t) !== null || (c as Partial<Behaviour>).watched?.includes(t) === true),
      (id, timeNs, bytes) => this.outputs.push({ chipId: id, timeNs, bytes }),
    );
    // electrical rules (§6.10): the wiring now, the pins while the firmware runs
    const erc = (this.erc = new BoardErc({ chips: this.chips, nets: this.nets, components: this.components, netOf: (c, t) => this.terminalNets.get(`${c.id}.${t}`)!, terminalsOf: (c) => this.terminalsOf.get(c)!, voltsOf: (c, t) => wiring.components.get(c.id)?.volts?.[t], warn: (subject, id, message) => this.componentWarnings.warnAbout(subject, id, message) }));
    // (true before the board runs: shown at once)
    for (const f of wiring.warnings) this.componentWarnings.warnAbout(f.subject, f.id, f.message, undefined, undefined, true);
    erc.checkBoard();
    erc.attach();
    for (const chip of this.chips) {
      const chipId = chip.config.chipId!;
      chip.onDebugOutput = (timeNs, bytes) => this.outputs.push({ chipId, timeNs, bytes });
      chip.debug.journal = (entry) => {
        if (!this.replaying) this.record({ chipId, ...entry });
      };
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
    this.ensureInitialCheckpoint();
    // inputs from the UI change only at batch boundaries: components that depend on them are valid until `end` (§6.6)
    this.nets.batchEndNs = end;
    if (this.pendingStep !== null) return this.continueStep(end);
    if (this.journalPos < this.journal.length) return this.runBatchReplaying(end);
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
  private phase: { timeNs: number; snaps: Array<ChipImage | 'idle' | undefined>; /** Cycle where an idling chip stood, −1: not idling. */ idleCycles: number[]; clusters: StateImage[] } | null = null;

  /** The phase is over: its snapshots give their pages back. */
  private dropPhase(): void {
    const ph = this.phase;
    if (ph === null) return;
    for (const x of ph.snaps) if (x !== undefined && x !== 'idle') x.release();
    for (const x of ph.clusters) x.release();
    this.phase = null;
  }

  private snapshotPhase(): void {
    this.dropPhase();
    if (this.scheduler !== 'causal' || this.chips.length < 2) return;
    // the clusters stand at the start of the phase (they are advanced to every cut and batch end); their outputs are not copied, a restore truncates them
    this.phase = {
      timeNs: this.time,
      snaps: new Array<ChipImage | 'idle' | undefined>(this.chips.length).fill(undefined),
      idleCycles: new Array<number>(this.chips.length).fill(-1),
      clusters: this.clusters.map((k) => k.capture(this.snap)),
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
    // the histories of the pin drivers are not part of it: a restored chip truncates them (they only grow)
    // (a chip that has idled since the phase began goes back to the cycle where it stood then: `idleCycles`)
    ph.snaps[i] = chip.capture(this.snap);
  };

  /** Put chip `i` back into the state at the start of the phase and forget what it produced since. */
  private restoreChip(i: number): void {
    const ph = this.phase!;
    const chip = this.chips[i]!;
    const chipId = this.chipIdOf(i);
    const snap = ph.snaps[i];
    if (snap === undefined) return; // it did not run in the phase
    if (snap !== 'idle') {
      chip.restore(this.snap, snap);
      snap.release();
    }
    if (ph.idleCycles[i]! >= 0) chip.cpu.cycles = ph.idleCycles[i]!;
    ph.snaps[i] = undefined; // it is in the state of the phase start again
    ph.idleCycles[i] = -1;
    this.nets.moveSource(i, ph.timeNs, this.hwCut.timeNs);
    // a cluster that derived its outputs from what the chip produced since goes back too, it derives them again on demand
    this.clusters.forEach((k, n) => {
      if (!k.dependsOn(i) || k.doneNs <= ph.timeNs) return;
      k.restore(this.snap, ph.clusters[n]!, ph.timeNs, this.hwCut.timeNs);
      this.outputs = this.outputs.filter((o) => o.timeNs < ph.timeNs || !k.members.some((m) => m.id === o.chipId)); // (it receives it again)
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
        this.markCut(-1);
        this.retain();
        return { reason: 'batch', timeNs: end };
      case 'halted': {
        // the causal scheduler lets chips run ahead: bring every chip into the cut of the stop (§7.2)
        const won = aligned ? { chip: out.chip, haltReason: out.haltReason } : this.align(out.chip, out.haltReason, -1);
        const chip = this.chips[won.chip]!;
        const chipId = this.chipIdOf(won.chip);
        this.normalizeAtCut({ timeNs: chip.timeNs, index: won.chip });
        this.time = Math.min(end, chip.timeNs);
        this.markCut(won.chip);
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
    this.ensureInitialCheckpoint();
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
    this.dropPhase();
    let out = this.runStepPhase1(end, idx);
    // a wait for the flash (an erase takes 3 ms, docs/FLASH.md) belongs to the step: the board goes on until it is over
    while (out.kind === 'end' && chip.cpu.flashWait && !chip.cpu.hung) {
      end += Math.max(this.batchNs, 100_000);
      this.nets.batchEndNs = end;
      out = this.runStepPhase1(end, idx);
    }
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
      // (a board that stands in the past with inputs still to apply catches up in lockstep, §7.4: nothing to align)
      if (this.journalPos < this.journal.length) this.dropPhase();
      else this.snapshotPhase();
      if (this.phase !== null) {
        // causal scheduler: the other chips may have run ahead of the next instruction of the stepped chip: align them to its cut (§7.2)
        const won = this.align(idx, stepReason, idx);
        out3 = won.chip === idx ? { kind: 'barrier', chip: idx } : { kind: 'halted', chip: won.chip, haltReason: won.haltReason };
        aligned = true;
      } else out3 = this.journalPos < this.journal.length ? this.runWithJournal({ timeNs: chip.timeNs, index: idx }, { frozenChip: idx }) : this.schedule(end, { frozenChip: idx });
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
    this.markCut(out3.kind === 'barrier' ? idx : -1);
    this.retain();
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
        this.record({ chipId, kind: 'coldReset' });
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
    this.diverge();
    const elf = chip.loadElf(bytes);
    chip.powerOn();
    this.setFirmware(chip.config.index, { name: '', bytes: bytes.slice() });
    this.record({ chipId, kind: 'loadElf', size: bytes.length, bytes: bytes.slice(), name: '' });
    if (this.holdSet.delete(chipId)) {
      this.emit({ type: 'resumed', chipId });
      this.emit({ type: 'waitingFor', holds: this.holds() });
    }
    return elf;
  }

  /** Like `loadElf`, for any firmware file (ELF, Intel HEX, raw BIN; the extension decides, M14). */
  loadFirmware(chipId: string, bytes: Uint8Array, fileName: string): void {
    const chip = this.chip(chipId);
    this.diverge();
    chip.loadFirmware(bytes, fileName);
    chip.powerOn();
    this.setFirmware(chip.config.index, { name: fileName, bytes: bytes.slice() });
    this.record({ chipId, kind: 'loadElf', size: bytes.length, bytes: bytes.slice(), name: fileName });
    if (this.holdSet.delete(chipId)) {
      this.emit({ type: 'resumed', chipId });
      this.emit({ type: 'waitingFor', holds: this.holds() });
    }
  }

  /** The list is shared by the checkpoints: a change makes a new one. */
  private setFirmware(i: number, f: FirmwareSource): void {
    this.firmware = this.firmware.map((x, k) => (k === i ? f : x));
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
    this.record({ kind: 'button', componentId, pressed });
    c.setPressed(this.time, pressed);
  }

  /** Set the voltage of an analog source from the UI (slider): the change gets the nearest batch boundary as its time (§6.6, §7.1). */
  setAnalog(componentId: string, volts: number): void {
    const c = this.component(componentId);
    if (!(c instanceof AnalogSource)) throw new Error(`component "${componentId}" is not an analog source`);
    this.record({ kind: 'analog', componentId, volts });
    c.setVolts(this.time, volts);
  }

  /** A touch pad touched or released from the UI (the touch key unit of the ADC measures it, M22): like every input it acts at the nearest batch boundary (§6.6, §7.1). */
  setTouch(componentId: string, touched: boolean): void {
    const c = this.component(componentId);
    if (!(c instanceof TouchPad)) throw new Error(`component "${componentId}" is not a touch pad`);
    this.record({ kind: 'touch', componentId, touched });
    c.setTouched(this.time, touched);
  }

  /** Change VDD of a chip (ADC reference, PVD): like every input from outside it acts at the nearest batch boundary (§6.6, §7.1). */
  setChipVdd(chipId: string, volts: number): void {
    if (!(volts >= 1.8 && volts <= 5.5)) throw new Error(`vdd must be a voltage between 1.8 and 5.5 (got ${volts})`);
    const chip = this.chip(chipId);
    this.record({ kind: 'vdd', chipId, volts });
    chip.setVdd(volts);
    this.erc.vddChanged(chip);
  }

  /** The HSE oscillator of a chip fails (the clock security system reacts, TRM 3.3.6); acts at the nearest batch boundary. */
  failHse(chipId: string): void {
    const chip = this.chip(chipId);
    this.record({ kind: 'hseFail', chipId });
    chip.failHse();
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
    this.record({ kind: 'deviceValue', componentId, name, value });
    cluster.postInput(componentId, this.time, 100 + k, value);
  }

  /** Text typed for a serial monitor: it is sent on its `tx` from the nearest batch boundary on, behind what still waits (F16, M42). */
  sendSerial(componentId: string, input: string | Uint8Array): void {
    const c = this.component(componentId);
    if (!(c instanceof SerialMonitor)) throw new Error(`component "${componentId}" is not a serial monitor`);
    if (!c.canSend) throw new Error(`TX of "${componentId}" is not wired: nothing gets the text. Wire it to the RX pin of the chip`);
    const bytes = typeof input === 'string' ? utf8Encode(input) : input;
    if (bytes.length > SERIAL_SEND_MAX) throw new Error(`a text of ${bytes.length} bytes is too long for "${componentId}": at most ${SERIAL_SEND_MAX} at once`);
    for (const v of packSerial(bytes)) this.setDeviceValue(componentId, 'send', v);
  }

  /** The serial line chip `chipId` sends on, when no serial monitor of the board listens to it: the pins of its USART1; else null. */
  unreadSerial(chipId: string): { readonly tx: string; readonly rx: string | null } | null {
    const chip = this.chip(chipId);
    const { line } = chip.usart;
    if (line === null) return null;
    const net = this.nets.pinNet(chip.config.index, pinName(line.tx));
    if (this.components.some((c) => c instanceof SerialMonitor && this.terminalNets.get(`${c.id}.rx`) === net)) return null;
    return { tx: pinName(line.tx), rx: line.rx === null ? null : pinName(line.rx) };
  }

  /** Force a pin from the UI (`1` / `0` drive it strongly, `z` lets go), a stimulus that changes at batch boundaries (§6.6, §7.1). */
  forcePin(chipId: string, pin: string, drive: PinDrive): void {
    const chip = this.chip(chipId);
    if (!chip.part.hasGpio(pin)) throw new Error(`chip "${chipId}" has no pin "${pin}"`);
    if (chip.part.pinOf(pin) === null) throw new Error(`${pin} of chip "${chipId}" is not brought out in the package ${chip.part.package.name} (${chip.part.name})`);
    this.record({ chipId, kind: 'pin', pin, drive });
    this.driveStimulus(chip, pin, drive);
  }

  private stimulus(chip: Machine, pin: string): BoundaryDriver {
    const key = `${chip.config.chipId}.${pin}`;
    let d = this.stimuli.get(key);
    if (!d) {
      const net = this.nets.pinNet(chip.config.index, pin);
      d = new BoundaryDriver(`ui.${key}`, this.chips.length + this.components.length + this.stimuli.size, () => this.nets.batchEndNs);
      this.nets.attach(net, d);
      this.stimuli.set(key, d);
    }
    return d;
  }

  /** The same by its key `chip.PD3`. */
  private stimulusOf(key: string): BoundaryDriver {
    const dot = key.indexOf('.');
    return this.stimulus(this.chip(key.slice(0, dot)), key.slice(dot + 1));
  }

  private driveStimulus(chip: Machine, pin: string, drive: PinDrive): void {
    this.stimulus(chip, pin).set(this.time, drive === 'z' ? Drive.Z : drive === '0' ? Drive.LOW : Drive.HIGH);
  }

  /** The values the variation mode drew, as text lines for the log of the UI (§6.8). */
  drawnLines(): string[] {
    const hz = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return this.drawn.map((d) => `${d.chipId}: HSI ${hz(d.hsiHz)} Hz (${d.hsiDeviationPpm >= 0 ? '+' : ''}${(d.hsiDeviationPpm / 10_000).toFixed(2)} %), LSI ${hz(d.lsiHz)} Hz (${d.lsiDeviationPpm >= 0 ? '+' : ''}${(d.lsiDeviationPpm / 10_000).toFixed(1)} %)${d.hseHz !== undefined ? `, HSE ${hz(d.hseHz)} Hz (${d.hseDeviationPpm! >= 0 ? '+' : ''}${d.hseDeviationPpm} ppm)` : ''}${flashText(d)}, RAM pattern seed ${d.ramSeed}`);
  }

  /** The nets with their members (`chip.PD5`, `component.terminal`), for the board view and the logic analyzer. */
  netList(): Array<{ name: string; members: string[]; joined?: readonly string[] }> {
    const members = new Map<string, string[]>();
    for (const [i, chip] of this.chips.entries()) {
      for (const g of chip.ports) {
        for (let k = 0; k < 8; k++) {
          const net = g.netOf(k);
          if (!net || chip.part.pinOf(`P${g.port}${k}`) === null) continue; // (a GPIO that is not brought out is on no net of the board)
          let a = members.get(net.name);
          if (!a) members.set(net.name, (a = []));
          a.push(`${this.chipIdOf(i)}.P${g.port}${k}`);
        }
      }
    }
    for (const [ref, net] of [...this.supplyPins, ...this.terminalNets]) {
      let a = members.get(net.name);
      if (!a) members.set(net.name, (a = []));
      a.push(ref);
    }
    return this.nets.nets.filter((n) => members.has(n.name)).map((n) => ({ name: n.name, members: members.get(n.name)!, ...(n.joined.length > 0 ? { joined: n.joined } : {}) }));
  }

  /** The net the UI names at a component: the one of its first terminal, or of the terminal with a chip on it (an LED from the supply to a pin). */
  private shownNet(c: Component): Net | null {
    const terminals = this.terminalsOf.get(c)!;
    const first = this.terminalNets.get(`${c.id}.${terminals[0]!}`) ?? null;
    if (!(c instanceof Led || c instanceof Button || c instanceof Resistor) || terminals.length < 2) return first;
    const nets = terminals.map((t) => this.terminalNets.get(`${c.id}.${t}`)!);
    return nets.find((n) => n.inputs.length > 0) ?? first;
  }

  /** State of the pins and components at the confirmed time, for the UI (§12). */
  pinsView(): BoardPinsView {
    const t = this.confirmedTimeNs;
    const from = Math.max(0, t - 50_000_000); // LED brightness: fraction of the last 50 ms spent high
    const chips = this.chips.map((chip) => {
      const pins: PinView[] = [];
      for (const g of chip.ports) {
        const port = g.port;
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
            lead: chip.part.pinOf(pin)?.number ?? null,
            shared: chip.part.pinOf(pin)?.gpio.filter((x) => x !== pin) ?? [],
            forced: !f || f.state === Drive.Z ? 'z' : f.state === Drive.LOW ? '0' : '1',
          });
        }
      }
      return { chipId: chip.config.chipId!, pins };
    });
    const components = this.components.map((c) => {
      const net = this.shownNet(c);
      if (c instanceof Led && c.cathode !== 'gnd') {
        const a = this.terminalNets.get(`${c.id}.a`);
        const k = this.terminalNets.get(`${c.id}.k`);
        const wired = a !== undefined && k !== undefined;
        return { ...c.view(), net: net?.name ?? null, level: wired && this.nets.lit(a, k, t, 0, 0) ? 1 : 0, duty: wired ? this.nets.litFraction(a, k, from, t) : 0 };
      }
      if (isObserver(c)) {
        const seen = c.observe((terminal) => {
          const n = this.terminalNets.get(`${c.id}.${terminal}`);
          return n === undefined ? null : this.nets.waveform(n, from, t);
        }, from, t);
        const view = c.view();
        return { ...view, props: { ...view.props, ...seen }, net: net?.name ?? null, level: 0, duty: 0 };
      }
      const code = net ? this.nets.read(net, t, 0, 0) : 0;
      // (the brightness only of an LED: a data line has thousands of edges in 50 ms, and the window asks 30 times a second)
      return { ...c.view(), net: net ? net.name : null, level: code & 1, duty: net && c instanceof Led ? this.nets.highFraction(net, from, t) : 0 };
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
    const chip = this.chip(chipId);
    this.record({ chipId, kind: 'console', bytes });
    chip.sendConsoleInput(bytes);
  }

  /** Attach / detach the emulated programmer of a chip (a change of configuration at the batch boundary). */
  setDebuggerAttached(chipId: string, attached: boolean): void {
    const chip = this.chip(chipId);
    this.record({ chipId, kind: 'debugger', attached });
    chip.setDebuggerAttached(attached);
  }

  /**
   * Console output up to the confirmed time (ZADANI.md §6.5), in board-time order; later output stays
   * queued until a later batch confirms it.
   */
  takeConfirmedOutput(): BoardOutput[] {
    const limit = this.confirmedTimeNs;
    const ready: BoardOutput[] = [];
    const rest: BoardOutput[] = [];
    // output before `deliveredNs` was shown once already: a replay of the past produces it again (§7.4), it is not delivered twice
    for (const o of this.outputs) (o.timeNs < limit ? (o.timeNs >= this.deliveredNs ? ready : []) : rest).push(o);
    this.outputs = rest;
    if (limit > this.deliveredNs) this.deliveredNs = limit;
    ready.sort((a, b) => a.timeNs - b.timeNs);
    return ready;
  }

  /** Warnings of all chips (de-duplicated, with counts) whose first occurrence is confirmed (ZADANI.md §6.5, §11), and those about loading (`warnLoad`). */
  warnings(): WarningRecord[] {
    const out: WarningRecord[] = [];
    for (const c of this.chips) for (const w of c.warnings.records) if (w.atLoad || w.timeNs < this.confirmedTimeNs) out.push(w);
    for (const w of this.componentWarnings.records) if (w.atLoad || w.timeNs < this.confirmedTimeNs) out.push(w);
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


  // ================================================ reverse debugging and the session (§7.1, §7.3, §7.4, M15)
  //
  // The board stands, between operations, in a CUT (§6.2): a batch boundary `(T, −∞)` or the stop of a chip `(t, index)`. Everything
  // that is not computed by the schedulers is an INPUT of the journal (UI, debugger, §7.1) and carries the cut where it was made. A
  // checkpoint is a snapshot of the whole board at a batch boundary; going back means: restore the nearest checkpoint before the target
  // and replay SILENTLY (no stops, no output delivered twice) to the target cut, applying the inputs on arrival at their cuts. The result
  // does not depend on the batches, the stops or the scheduler (§13), so the state in a cut is the same one the forward run had there.

  /** Reverse debugging is on (`BoardConfig.reverse`). */
  get reverseEnabled(): boolean {
    return this.reverseCfg !== null;
  }

  /** The cut where the board stands. */
  get currentCut(): Cut {
    return this.cut;
  }

  /** The board stands in the past: it went back and the present (the furthest cut it reached) is later, or inputs still wait to be applied. */
  get inPast(): boolean {
    return this.journalPos < this.journal.length || cutLT(this.cut, this.hwCut);
  }

  /** Where the board stands in what can be reached by going back (the slider of the UI). */
  timeline(): Timeline {
    return {
      enabled: this.reverseCfg !== null,
      startNs: this.checkpoints.oldest?.cut.timeNs ?? this.time,
      endNs: Math.max(this.hwCut.timeNs, this.time),
      nowNs: this.time,
      checkpoints: this.checkpoints.length,
      bytes: this.retainedBytes(),
      inPast: this.inPast,
    };
  }

  /** Cuts of the checkpoints (oldest first), for tests, the benchmark and the session file. */
  checkpointCuts(): Cut[] {
    return Array.from({ length: this.checkpoints.length }, (_, i) => this.checkpoints.at(i).cut);
  }

  private markCut(index: number): void {
    this.cut = { timeNs: this.time, index };
    if (cutLT(this.hwCut, this.cut)) this.hwCut = this.cut;
  }

  /** The board arrives in `cut` (in a replay): the chips are brought to the canonical state of the cut and inputs may be applied. */
  private arriveAt(cut: Cut): void {
    this.normalizeAtCut(cut);
    this.time = cut.timeNs;
    this.markCut(cut.index);
  }

  /**
   * Record an input at the cut where the board stands. An input made while the board stands in the past starts another future (§7.3):
   * what was recorded after this cut (journal, checkpoints, output) is discarded first.
   */
  private record(entry: JournalBody): void {
    this.diverge();
    this.journal.push({ timeNs: this.cut.timeNs, ...(this.cut.index >= 0 ? { cutIndex: this.cut.index } : {}), ...entry } as JournalEntry);
    this.journalPos = this.journal.length;
  }

  private diverge(): void {
    if (!this.inPast) return;
    this.journal.length = this.journalPos;
    while (this.checkpoints.length > 1) {
      const last = this.checkpoints.newest!;
      if (cutLE(last.cut, this.cut) && last.journalLen <= this.journalPos) break;
      this.checkpoints.pop();
    }
    if (this.near !== null && !(cutLE(this.near.cut, this.cut) && this.near.journalLen <= this.journalPos)) this.setNear(null);
    this.nets.forgetFuture();
    this.hwCut = this.cut;
    if (this.deliveredNs > this.cut.timeNs) this.deliveredNs = this.cut.timeNs;
    this.outputs = this.outputs.filter((o) => o.timeNs < this.cut.timeNs);
  }

  // ------------------------------------------------------------ checkpoints

  private ensureInitialCheckpoint(): void {
    if (this.reverseCfg !== null && this.checkpoints.length === 0) this.takeCheckpoint();
  }

  /** After a batch or a step ended: a checkpoint when it is due (at a batch boundary, §7.1) and the memory limits. */
  private retain(): void {
    if (this.reverseCfg === null) {
      this.nets.limitHistory(this.historyMax, this.historyNeeds);
      return;
    }
    if (this.replaying || this.cut.index !== -1) return;
    const last = this.checkpoints.newest;
    if (last !== undefined && (!cutLT(last.cut, this.cut) || !this.checkpoints.due(this.time - last.cut.timeNs, this.asleepSinceCheckpoint))) return;
    this.takeCheckpoint();
    this.enforceBudget();
  }

  /** How far back the run that goes on from the cut where the board stands still reads the histories; what it does must not depend on the memory limits. */
  private readonly historyNeeds = (): HistoryNeeds => {
    const nets: number[] = [];
    let fromNs = this.time;
    for (const c of this.chips) fromNs = Math.min(fromNs, c.historyNeeds(this.time, nets));
    for (const k of this.clusters) fromNs = Math.min(fromNs, k.doneNs);
    return { fromNs, nets };
  };

  private takeCheckpoint(): void {
    this.checkpoints.push(this.captureBoard());
    this.checkpointNs = this.time;
  }

  /** Board time of the last checkpoint taken or restored (the cycles of a chip are counted back behind a standby). */
  private checkpointNs = 0;
  private readonly asleepSinceCheckpoint = (): boolean => this.chips.every((c) => c.cpu.state === CpuState.SLEEP && c.time.timeOf(c.cpu.sleepSince) < this.checkpointNs);

  /**
   * A checkpoint outside the list a little before the cut where the reverse debugging works now: consecutive reverse steps (a line step
   * back of GDB is thousands of them) replay from here instead of from the checkpoint of the recording before it.
   */
  private near: Checkpoint | null = null;

  private setNear(cp: Checkpoint | null): void {
    if (this.near !== null) releaseCheckpoint(this.near);
    this.near = cp;
  }

  /** Snapshot of the whole board in the cut where it stands; what did not change since the last one is shared with it. */
  private captureBoard(): Checkpoint {
    const prev = this.checkpoints.newest;
    const elfs = this.chips.map((c) => c.elfRef());
    const partWarnings = this.componentWarnings.shape();
    return {
      cut: this.cut,
      journalLen: this.journalPos,
      needs: this.historyNeeds(),
      chips: this.chips.map((c) => c.capture(this.snap)),
      clusters: this.clusters.map((k) => k.capture(this.snap)),
      parts: this.partsImager.capture(this.snap),
      stimuli: prev !== undefined && prev.stimuli.length === this.stimuli.size ? prev.stimuli : [...this.stimuli.keys()],
      partWarnings,
      elfs: prev !== undefined && prev.elfs.every((e, i) => e.elf === elfs[i]!.elf && e.modified === elfs[i]!.modified) ? prev.elfs : elfs,
      firmware: this.firmware,
    };
  }

  private visitParts(a: StateArchive): void {
    for (const c of this.components) if (!isBehaviour(c)) a.part(c.id.replace(/\./g, '_'), c);
    this.componentWarnings.visitCounts(a);
    // the pins forced from the UI so far, in the order they were first used; one that came later is released
    const flat = a.list('stimuli', a.loading ? [] : [...this.stimuli.values()].flatMap((d) => d.pack()));
    if (!a.loading) return;
    let i = 0;
    for (const d of this.stimuli.values()) {
      if (i < flat.length) d.unpack(flat[i]!, flat[i + 1]!, flat[i + 2]!);
      else d.reset();
      i += 3;
    }
  }

  private checkpointAtOrBefore(cut: Cut): Checkpoint {
    const cp = this.checkpoints.at(Math.max(0, this.checkpoints.indexAtOrBefore(cut)));
    const near = this.near;
    return near !== null && cutLE(near.cut, cut) && cutLT(cp.cut, near.cut) ? near : cp;
  }

  /** The checkpoint to replay to `target` from; puts `near` up to `backNs` before it when the recording has none that close. */
  private anchorBefore(target: Cut, backNs: number): Checkpoint {
    const cp = this.checkpointAtOrBefore(target);
    const t = target.timeNs - backNs;
    if (cp === this.near || t <= cp.cut.timeNs) return cp;
    this.replayTo(cp, { timeNs: t, index: -1 }, null);
    this.setNear(this.captureBoard());
    return this.near!;
  }

  private historyBytes(): number {
    return this.nets.storedChanges() * HISTORY_ENTRY_BYTES;
  }

  private checkpointBytes(): number {
    return this.snap.store.bytes + this.checkpoints.length * (CHECKPOINT_OVERHEAD_BYTES + this.chips.length * CHIP_IMAGE_OVERHEAD_BYTES);
  }

  private retainedBytes(): number {
    return this.historyBytes() + this.checkpointBytes();
  }

  /**
   * Memory budget (§7.1): the older checkpoints get sparser, then the oldest go; the net histories are kept back to the oldest checkpoint
   * only, and as far before it as a run from there still reads them. It frees a little more than it must, so that it does not run at every checkpoint of a full recording.
   */
  private enforceBudget(): void {
    const budget = this.reverseCfg!.budgetBytes;
    if (this.retainedBytes() <= budget) return;
    const target = budget * 0.9;
    const list = this.checkpoints;
    while (list.length > 1) {
      const hist = this.historyBytes();
      const points = this.checkpointBytes();
      if (hist + points <= target) break;
      // histories that take most of the budget get shorter only when the recording starts later
      if (hist > points || !list.thin()) {
        list.dropOldest(Math.max(1, list.length >> 3));
        this.nets.trim(list.oldest!.needs); // older histories are of no use to a replay, nor to the run that goes on
      }
    }
  }

  /** Put the whole board back into the state of `cp`; the pin histories (not in the checkpoint) are cut at its time. */
  private restoreCheckpoint(cp: Checkpoint): void {
    const t = cp.cut.timeNs;
    this.dropPhase();
    // the end of the batch that ran last lies in the future of this cut: a cluster that is asked before the next run must not go there, or an input that
    // the journal has at this very cut would reach it late (M42)
    this.nets.batchEndNs = batchEndFor(cp.cut);
    this.chips.forEach((chip, i) => {
      chip.restore(this.snap, cp.chips[i]!);
      chip.restoreElfRef(cp.elfs[i]!);
      this.nets.moveSource(i, t, this.hwCut.timeNs);
    });
    // a stimulus of the checkpoint that this board has not created yet (a session starts on a new board), in the order they were made
    for (const key of cp.stimuli) this.stimulusOf(key);
    this.componentWarnings.restoreShape(cp.partWarnings);
    this.partsImager.restore(this.snap, cp.parts);
    this.clusters.forEach((k, n) => k.restore(this.snap, cp.clusters[n]!, t, this.hwCut.timeNs));
    this.firmware = cp.firmware;
    this.outputs = this.outputs.filter((o) => o.timeNs < t);
    this.pendingStep = null;
    this.time = t;
    this.cut = cp.cut;
    this.journalPos = cp.journalLen;
    this.checkpointNs = this.time;
  }

  // ----------------------------------------------------------------- inputs

  /** Apply an input of the journal to the board (a replay, a session): the same effect the public method of the input had. */
  private applyEntry(e: JournalEntry): void {
    switch (e.kind) {
      case 'console':
        this.chip(e.chipId).sendConsoleInput(e.bytes);
        break;
      case 'debugger':
        this.chip(e.chipId).setDebuggerAttached(e.attached);
        break;
      case 'coldReset':
        this.chip(e.chipId).powerOn();
        break;
      case 'loadElf': {
        const chip = this.chip(e.chipId);
        if (e.bytes === undefined) throw new Error(`the journal has no firmware image for the load into chip "${e.chipId}"`);
        chip.loadFirmware(e.bytes, e.name ?? '');
        chip.powerOn();
        this.setFirmware(chip.config.index, { name: e.name ?? '', bytes: e.bytes });
        break;
      }
      case 'pin':
        this.driveStimulus(this.chip(e.chipId), e.pin, e.drive);
        break;
      case 'button': {
        const c = this.component(e.componentId);
        if (!(c instanceof Button)) throw new Error(`component "${e.componentId}" is not a button`);
        c.setPressed(this.time, e.pressed);
        break;
      }
      case 'analog': {
        const c = this.component(e.componentId);
        if (!(c instanceof AnalogSource)) throw new Error(`component "${e.componentId}" is not an analog source`);
        c.setVolts(this.time, e.volts);
        break;
      }
      case 'touch': {
        const c = this.component(e.componentId);
        if (!(c instanceof TouchPad)) throw new Error(`component "${e.componentId}" is not a touch pad`);
        c.setTouched(this.time, e.touched);
        break;
      }
      case 'deviceValue': {
        const c = this.component(e.componentId) as Partial<{ valueIndex(n: string): number }>;
        const k = c.valueIndex?.(e.name) ?? -1;
        if (k < 0) throw new Error(`component "${e.componentId}" has no value "${e.name}"`);
        this.clusters.find((x) => x.members.some((m) => m.id === e.componentId))!.postInput(e.componentId, this.time, 100 + k, e.value);
        break;
      }
      case 'vdd':
        this.chip(e.chipId).setVdd(e.volts);
        this.erc.vddChanged(this.chip(e.chipId));
        break;
      case 'hseFail':
        this.chip(e.chipId).failHse();
        break;
      case 'writeMemory':
      case 'writeRegister':
      case 'reset':
      case 'flashWrite':
        this.chip(e.chipId).debug.applyJournal(e);
        break;
    }
  }

  // ------------------------------------------------------- silent replay

  private suppressBreakpoints(on: boolean): void {
    for (const c of this.chips) c.cpu.bpSuppress = on;
  }

  /**
   * Restore `cp` and replay to `target`, silently: no stops (a breakpoint is passed, or recorded in `hits`, the way the user's Continue
   * passes it), inputs are applied on arrival at their cuts, nothing is recorded or delivered. With `hits === null` the breakpoints are off.
   */
  private replayTo(cp: Checkpoint, target: Cut, hits: Array<{ index: number; timeNs: number }> | null): void {
    this.replaying = true;
    this.suppressBreakpoints(hits === null);
    try {
      this.restoreCheckpoint(cp);
      for (;;) {
        const e = this.journal[this.journalPos];
        if (e === undefined || !cutLE(entryCut(e), target)) break;
        this.runSilentTo(entryCut(e), hits);
        this.applyEntry(e);
        this.journalPos++;
      }
      this.runSilentTo(target, hits);
    } finally {
      this.replaying = false;
      this.suppressBreakpoints(false);
    }
  }

  /**
   * Run to `cut` without stopping (chips that halt are resumed like the user's Continue does); leave the board in the canonical state of the cut.
   * The run goes in segments of at most one batch, the way the board ran live (the result does not depend on it, docs/CAUSAL.md).
   */
  private runSilentTo(cut: Cut, hits: Array<{ index: number; timeNs: number }> | null): void {
    this.dropPhase();
    while (!cutLE(cut, this.cut)) {
      for (const c of this.chips) if (c.cpu.state === CpuState.HALTED) c.cpu.resume();
      const seg: Cut = this.cut.timeNs + this.batchNs < cut.timeNs ? { timeNs: this.cut.timeNs + this.batchNs, index: -1 } : cut;
      this.nets.batchEndNs = batchEndFor(seg);
      for (;;) {
        const out = this.schedule(seg, {});
        if (out.kind === 'halted') {
          const chip = this.chips[out.chip]!;
          if (out.haltReason === HaltReason.BREAKPOINT && hits !== null) hits.push({ index: out.chip, timeNs: chip.timeNs });
          chip.cpu.resume();
          continue;
        }
        if (out.kind === 'timeRange') throw new Error(out.message);
        break;
      }
      this.arriveAt(seg);
    }
    this.arriveAt(cut);
  }

  /** One step of chip `x` as `step()` does it (lockstep, the inputs of the journal applied on the way); false when it cannot step. */
  private silentStep(x: number, limit: Cut): boolean {
    const chip = this.chips[x]!;
    if (chip.cpu.state === CpuState.HALTED) chip.cpu.resume();
    for (const c of this.chips) if (c !== chip && c.cpu.state === CpuState.HALTED) c.cpu.resume();
    this.dropPhase();
    // 1. the others run up to the turn of the chip (inputs due before its instruction are applied first)
    let out: LockstepOutcome;
    for (;;) {
      const e = this.journal[this.journalPos];
      const ec = e === undefined ? null : entryCut(e);
      const target = ec !== null && cutLE(ec, limit) ? ec : limit;
      this.nets.batchEndNs = batchEndFor(target);
      out = runLockstep(this.chips, target, { stepChip: x });
      if (out.kind !== 'end' || ec === null || target !== ec) break;
      this.arriveAt(target);
      this.applyEntry(e!);
      this.journalPos++;
    }
    if (out.kind !== 'stepped' || out.result.reason === 'timeRange') return false;
    // 2. the board catches up with the next instruction of the chip
    const cutX: Cut = { timeNs: chip.timeNs, index: x };
    const out2 = this.runWithJournal(cutX, { frozenChip: x });
    if (out2.kind === 'timeRange') return false;
    this.arriveAt(cutX);
    return true;
  }

  /** Run in lockstep to `finalCut`, stopping at the cuts of the inputs still to apply, which are applied on arrival (the board stands in the past, §7.4). */
  private runWithJournal(finalCut: Cut, opts: LockstepOptions): LockstepOutcome {
    for (;;) {
      const e = this.journal[this.journalPos];
      const ec = e === undefined ? null : entryCut(e);
      const target = ec !== null && cutLE(ec, finalCut) ? ec : finalCut;
      this.nets.batchEndNs = batchEndFor(target);
      const out = runLockstep(this.chips, target, this.maxSliceNs !== undefined ? { ...opts, maxSliceNs: this.maxSliceNs } : opts, this.onSlice);
      if (ec === null || target !== ec || (out.kind !== 'end' && out.kind !== 'barrier')) return out;
      this.arriveAt(target);
      this.applyEntry(e!);
      this.journalPos++;
    }
  }

  /** Phase 1 of a step (the chips before the stepped chip in the order of the keys run, then it steps), with the inputs of a past applied. */
  private runStepPhase1(end: number, idx: number): LockstepOutcome {
    if (this.journalPos >= this.journal.length) return runLockstep(this.chips, end, { stepChip: idx }, this.onSlice);
    const endCut: Cut = { timeNs: end, index: -1 };
    for (;;) {
      const e = this.journal[this.journalPos];
      const ec = e === undefined ? null : entryCut(e);
      const target = ec !== null && cutLE(ec, endCut) ? ec : endCut;
      this.nets.batchEndNs = batchEndFor(target);
      const out = runLockstep(this.chips, target, { stepChip: idx }, this.onSlice);
      if (out.kind !== 'end' || ec === null || target !== ec) return out;
      this.arriveAt(target);
      this.applyEntry(e!);
      this.journalPos++;
    }
  }

  /**
   * A batch of a board that stands in the past (it went back, or it replays a session): it runs in segments up to the cuts of the inputs
   * still to apply (§7.4). A segment that starts at a batch boundary is a batch of its own for the causal scheduler (the alignment of
   * a stop goes back to its start); the others run in lockstep.
   */
  private runBatchReplaying(end: number): BatchResult {
    const endCut: Cut = { timeNs: end, index: -1 };
    for (;;) {
      const e = this.journal[this.journalPos];
      const ec = e === undefined ? null : entryCut(e);
      const target = ec !== null && cutLE(ec, endCut) ? ec : endCut;
      this.nets.batchEndNs = batchEndFor(target);
      let causal = false;
      let out: LockstepOutcome;
      if (this.scheduler === 'causal' && this.chips.length >= 2 && this.cut.index === -1) {
        this.snapshotPhase();
        causal = this.phase !== null;
      } else this.dropPhase();
      if (causal) out = this.schedule(target, {});
      else out = runLockstep(this.chips, target, this.maxSliceNs !== undefined ? { maxSliceNs: this.maxSliceNs } : {}, this.onSlice);
      if (ec === null || target !== ec || (out.kind !== 'end' && out.kind !== 'barrier')) return this.finishBatch(out, end, !causal);
      this.arriveAt(target);
      this.applyEntry(e!);
      this.journalPos++;
    }
  }

  // --------------------------------------------------------------- reverse

  private unavailable(): ReverseOutcome | null {
    if (this.reverseCfg === null) return { kind: 'unavailable', message: 'reverse debugging is off for this board (BoardConfig.reverse)' };
    if (this.checkpoints.length === 0) return { kind: 'unavailable', message: 'the board has not run yet: there is nothing to go back to' };
    return null;
  }

  private haltedChips(): Array<number | null> {
    return this.chips.map((c) => (c.cpu.state === CpuState.HALTED ? c.cpu.haltReason : null));
  }

  /** After a replay the chips run: the ones that stood halted (held) before halt again, and `chip` halts with `reason`. */
  private settleHalts(before: Array<number | null>, chip: number, reason: number): number {
    const c = this.chips[chip]!;
    if (c.cpu.state !== CpuState.HALTED) c.cpu.halt(reason);
    before.forEach((r, i) => {
      if (r !== null && i !== chip && this.chips[i]!.cpu.state !== CpuState.HALTED) this.chips[i]!.cpu.halt(r);
    });
    const chipId = this.chipIdOf(chip);
    this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
    return c.cpu.haltReason;
  }

  /**
   * Reverse step of chip `chipId` (§7.4): the board goes into the cut right before the last step the chip executed (the step that
   * `step()` would repeat: an interrupt entry plus the first instruction of its handler count as one); the other chips stand in
   * the same cut (§7.2). `begin` when the chip has not executed anything since the oldest checkpoint.
   */
  reverseStep(chipId: string): ReverseOutcome {
    return this.jumped(this.reverseStepTo(chipId));
  }

  /** Tell the listeners (the UI, a GDB session started the jump, not the UI) that the board stands somewhere else now. */
  private jumped(r: ReverseOutcome): ReverseOutcome {
    this.emit({ type: 'jumped', timeNs: this.time });
    return r;
  }

  private reverseStepTo(chipId: string): ReverseOutcome {
    const bad = this.unavailable();
    if (bad !== null) return bad;
    const chip = this.chip(chipId);
    const x = chip.config.index;
    const here = this.cut;
    const oldest = this.checkpoints.oldest!;
    if (cutLE(here, oldest.cut)) return { kind: 'begin', timeNs: this.time };
    // starting points ever further back (in cycles of the chip), computed before the first replay changes the chip
    const starts: number[] = [];
    // a sleeping chip: its last step is where it fell asleep (`Cpu.sleepSince`), however long ago; the first window already reaches it
    const asleep = chip.cpu.state === CpuState.SLEEP || (chip.cpu.state === CpuState.HALTED && chip.cpu.resumeSleep);
    const fellAsleepAt = asleep ? chip.cpu.sleepSince : -1;
    for (let back = asleep ? chip.cpu.cycles - chip.cpu.sleepSince + FIRST_WINDOW_CYCLES : FIRST_WINDOW_CYCLES; ; back *= 8) {
      const t = chip.time.timeOf(Math.max(0, chip.cpu.cycles - back));
      if (t <= oldest.cut.timeNs || back > 2 ** 40) {
        starts.push(oldest.cut.timeNs);
        break;
      }
      starts.push(t);
    }
    const halts = this.haltedChips();
    let landing: Cut | null = null;
    for (const t of starts) {
      const r = this.lastStepStart(x, { timeNs: t, index: -1 }, here, fellAsleepAt);
      const atOldest = t <= oldest.cut.timeNs;
      // the first cut after the replay is not known to be between two steps: it counts only at the beginning of the recording
      if (r.steps >= 2 || (atOldest && r.steps >= 1)) {
        landing = r.before;
        break;
      }
      if (atOldest) break;
    }
    if (landing === null) {
      this.replayTo(oldest, here, null); // put the board back where it stood
      this.settleHalts(halts, x, HaltReason.STEP);
      return { kind: 'begin', timeNs: this.time };
    }
    this.replayTo(this.checkpointAtOrBefore(landing), landing, null);
    const reason = this.settleHalts(halts, x, HaltReason.STEP);
    return { kind: 'stopped', chipId, timeNs: this.time, haltReason: reason };
  }

  /** Replay to `s`, then step chip `x` while its next step starts before `limit`: the cut before the last step and the number of steps. */
  private lastStepStart(x: number, s: Cut, limit: Cut, fellAsleepAt: number): { before: Cut; steps: number } {
    const chip = this.chips[x]!;
    this.replayTo(this.anchorBefore(s, Math.round((NEAR_CYCLES * 1e9) / chip.time.freqHz)), s, null);
    this.replaying = true;
    this.suppressBreakpoints(true);
    try {
      let prev: Cut = { timeNs: chip.timeNs, index: x };
      let before = prev;
      let steps = 0;
      for (let guard = 0; guard < 10_000_000; guard++) {
        if (chip.cpu.state === CpuState.HALTED) chip.cpu.resume();
        // (a sleeping chip has no time of its own before the wake-up that another chip causes: try, `silentStep` fails when it does not wake before `limit`)
        if (chip.cpu.state !== CpuState.SLEEP && !cutLT({ timeNs: chip.progressNs(), index: x }, limit)) break;
        if (!this.silentStep(x, limit)) break;
        before = prev;
        prev = { timeNs: chip.timeNs, index: x };
        steps++;
        // the chip sleeps at `limit`: the step that put it to sleep for the last time is the last one, whatever the board does afterwards
        if (fellAsleepAt >= 0 && chip.cpu.sleepSince >= fellAsleepAt && (chip.cpu.state === CpuState.SLEEP || chip.cpu.resumeSleep)) break;
      }
      return { before, steps };
    } finally {
      this.replaying = false;
      this.suppressBreakpoints(false);
    }
  }

  /**
   * Reverse continue (§7.4): the board goes to the LAST hit of a breakpoint (of any chip) before the cut where it stands: every chip
   * stands in the cut of that stop, the chip with the breakpoint halted on it. Several hits in the same nanosecond: the one with
   * the larger key is later, i.e. the chip with the larger index comes first when going back, then the one with the smaller index
   * (docs/REVERSE.md). `begin` when there is none: the board stands at the beginning of the recording.
   */
  reverseContinue(): ReverseOutcome {
    return this.jumped(this.reverseContinueTo());
  }

  private reverseContinueTo(): ReverseOutcome {
    const bad = this.unavailable();
    if (bad !== null) return bad;
    const here = this.cut;
    const halts = this.haltedChips();
    let upper = here;
    // without a breakpoint there is no hit: do not replay the whole recording to find that out (seconds for a long one)
    const anyBreakpoint = this.chips.some((c) => c.debug.breakpoints().length > 0);
    for (let i = this.checkpoints.length - 1; anyBreakpoint && i >= 0; i--) {
      const cp = this.checkpoints.at(i);
      if (!cutLT(cp.cut, upper)) continue;
      const hits: Array<{ index: number; timeNs: number }> = [];
      this.replayTo(cp, upper, hits);
      let best: { index: number; timeNs: number } | null = null;
      for (const h of hits) if (best === null || h.timeNs > best.timeNs || (h.timeNs === best.timeNs && h.index > best.index)) best = h;
      if (best !== null) {
        const cut: Cut = { timeNs: best.timeNs, index: best.index };
        this.replayTo(cp, cut, null);
        const reason = this.settleHalts(halts, best.index, HaltReason.BREAKPOINT);
        return { kind: 'stopped', chipId: this.chipIdOf(best.index), timeNs: this.time, haltReason: reason };
      }
      upper = cp.cut;
    }
    const oldest = this.checkpoints.oldest!;
    this.replayTo(oldest, oldest.cut, null);
    for (const c of this.chips) if (c.cpu.state !== CpuState.HALTED) c.cpu.halt(HaltReason.PAUSE);
    for (let i = 0; i < this.chips.length; i++) this.holdChip(this.chipIdOf(i), this.sessions.has(this.chipIdOf(i)) ? 'gdb' : 'ui');
    return { kind: 'begin', timeNs: this.time };
  }

  /** Go to board time `timeNs` (the slider of the UI): the cut `(timeNs, −∞)`; every chip is halted there. Time outside the recording is clamped. */
  seek(timeNs: number): ReverseOutcome {
    return this.jumped(this.seekTo(timeNs));
  }

  private seekTo(timeNs: number): ReverseOutcome {
    const bad = this.unavailable();
    if (bad !== null) return bad;
    const oldest = this.checkpoints.oldest!;
    const t = Math.max(oldest.cut.timeNs, Math.min(timeNs, this.hwCut.timeNs));
    const target: Cut = { timeNs: t, index: -1 };
    this.replayTo(this.checkpointAtOrBefore(target), target, null);
    for (const c of this.chips) if (c.cpu.state !== CpuState.HALTED) c.cpu.halt(HaltReason.PAUSE);
    this.chips.forEach((_, i) => this.holdChip(this.chipIdOf(i), this.sessions.has(this.chipIdOf(i)) ? 'gdb' : 'ui'));
    return { kind: 'stopped', chipId: this.chipIdOf(0), timeNs: this.time, haltReason: HaltReason.PAUSE };
  }


  // ---------------------------------------------------------------- session

  /**
   * The recording as a session file (§7.4): the configuration, the fingerprints of the firmware images, the timing model, the starting
   * snapshot (the oldest checkpoint) and the inputs after it. `embedFirmware` puts the firmware files into it (Base64): the session is
   * then self-contained (the host does not need the files to replay it).
   */
  exportSession(opts: { embedFirmware?: boolean } = {}): SessionFile {
    if (this.reverseCfg === null || this.checkpoints.length === 0) throw new SessionError('there is no recording: the board has not run, or reverse debugging is off (BoardConfig.reverse)');
    const cp = this.checkpoints.oldest!;
    const chips = this.chips.map((chip, i): SessionChip => {
      const src = cp.firmware[i];
      const fw = src !== null && src !== undefined
        ? { name: src.name, size: src.bytes.length, sha256: sha256Hex(src.bytes), source: 'file' as const, ...(opts.embedFirmware === true ? { embedded: base64Encode(src.bytes) } : {}) }
        : { name: '', size: chip.bus.flash8.length, sha256: sha256Hex(cp.chips[i]!.flash.toBytes(chip.bus.flash8.length)), source: 'flash' as const };
      return { id: this.chipIdOf(i), part: chip.part.name, firmware: fw, timing: { model: chip.timing.kind, tableHash: chip.timing.tableHash }, stateLayout: chip.stateLayout() };
    });
    const bases: Record<string, number> = {};
    const changes: Record<string, number[]> = {};
    for (const net of this.nets.nets) {
      const from = neededFrom(cp.needs, net.id);
      const base = (d: NetDriver, key: string): void => {
        const h = historyOf(d);
        if (h === undefined) return;
        const st = h.stateBefore(from);
        if (st !== Drive.Z) bases[`${net.id}:${key}`] = st;
        const recent: number[] = [];
        h.forEachBetween(from, cp.cut.timeNs, (t, i, s, state) => recent.push(t, i, s, state));
        if (recent.length > 0) changes[`${net.id}:${key}`] = recent;
      };
      net.drivers.forEach((d, k) => base(d, String(k)));
      net.inputs.forEach((x, k) => base(x.gate, `i${k}`)); // the gates of the inputs of the pins
    }
    const image = (x: StateImage): Uint8Array => x.table.toBytes(x.length);
    const body: SessionStart = {
      needs: cp.needs,
      chips: cp.chips.map((c, i) => ({ ram: c.ram.toBytes(this.chips[i]!.bus.ram8.length), flash: c.flash.toBytes(this.chips[i]!.bus.flash8.length), state: image(c.state), warnings: c.warnings })),
      clusters: cp.clusters.map(image),
      parts: image(cp.parts),
      partsLayout: this.partsLayout(),
      stimuli: cp.stimuli,
      partWarnings: cp.partWarnings,
    };
    return {
      format: SESSION_FORMAT,
      formatVersion: SESSION_FORMAT_VERSION,
      writtenBy: 'ch32v003 emulator (M20)',
      config: encodeValue(this.configData),
      chips,
      start: { cut: { timeNs: cp.cut.timeNs, index: cp.cut.index }, state: encodeValue(body), bases, changes },
      journal: this.journal.slice(cp.journalLen).map((e) => encodeValue(e)),
      end: { timeNs: this.hwCut.timeNs, index: this.hwCut.index },
    };
  }

  /**
   * A new board that stands at the start of a session and replays it (§7.4): `runUntilTime` / `runBatch` apply the recorded inputs at
   * their cuts and give the run of the recording, bit by bit. `firmware` are the firmware files of the host by chip id; they must have
   * the fingerprint the session has, otherwise `SessionError` says which chip and which file. A session exported with
   * `embedFirmware` needs none. The timing table of this build must be the one of the recording.
   */
  static fromSession(session: SessionFile, opts: { firmware?: Readonly<Record<string, { name: string; bytes: Uint8Array }>>; reverse?: boolean | ReverseConfig } = {}): Board {
    checkSession(session);
    const config = decodeValue(session.config as Parameters<typeof decodeValue>[0]) as BoardConfig;
    for (const sc of session.chips) if (!partNames().includes(sc.part)) throw new SessionError(`chip "${sc.id}": this build does not know the part "${sc.part}" (it knows ${partNames().join(', ')})`);
    const board = new Board({ ...config, reverse: opts.reverse ?? config.reverse ?? true });
    board.importSession(session, opts.firmware ?? {});
    return board;
  }

  private importSession(session: SessionFile, firmware: Readonly<Record<string, { name: string; bytes: Uint8Array }>>): void {
    if (session.chips.length !== this.chips.length) throw new SessionError(`the session has ${session.chips.length} chips, the board has ${this.chips.length}`);
    session.chips.forEach((sc, i) => {
      const chip = this.chips[i]!;
      if (sc.id !== this.chipIdOf(i)) throw new SessionError(`chip ${i} is "${this.chipIdOf(i)}" on this board, "${sc.id}" in the session`);
      if (sc.part !== chip.part.name) throw new SessionError(`chip "${sc.id}": the session was recorded with a ${sc.part}, this board has a ${chip.part.name}: a replay on another part gives another run`);
      if (sc.timing.model !== chip.timing.kind || sc.timing.tableHash !== chip.timing.tableHash) {
        throw new SessionError(
          `chip "${sc.id}": the session was recorded with the ${sc.timing.model} timing model (table ${sc.timing.tableHash || 'none'}); this board has the ${chip.timing.kind} model (table ${chip.timing.tableHash || 'none'}): ` +
            'a replay with another timing table gives another run',
        );
      }
      if (sc.stateLayout !== chip.stateLayout()) {
        throw new SessionError(`chip "${sc.id}": the session holds the chip state in another layout (${sc.stateLayout}) than this build uses (${chip.stateLayout()}): it was recorded by another version of the emulator`);
      }
      const given = firmware[sc.id];
      const fw = sc.firmware;
      let bytes: Uint8Array | null = null;
      let name = fw.name;
      if (given !== undefined) {
        bytes = given.bytes;
        name = given.name;
        const sum = sha256Hex(bytes);
        if (fw.source === 'file' && sum !== fw.sha256) {
          throw new SessionError(`chip "${sc.id}": the firmware file "${given.name}" is not the one of the session (SHA-256 ${sum.slice(0, 16)}…, the session has ${fw.sha256.slice(0, 16)}… for "${fw.name}")`);
        }
      } else if (fw.embedded !== undefined) {
        bytes = base64Decode(fw.embedded);
        if (sha256Hex(bytes) !== fw.sha256) throw new SessionError(`chip "${sc.id}": the firmware embedded in the session does not match its fingerprint (the file is damaged)`);
      }
      if (bytes !== null) {
        chip.loadFirmware(bytes, name);
        this.setFirmware(i, { name, bytes });
      }
    });
    const body = decodeValue(session.start.state as Parameters<typeof decodeValue>[0]) as SessionStart;
    if (body.partsLayout !== this.partsLayout()) throw new SessionError('the session holds the state of the components in another layout than this build uses: it was recorded by another version of the emulator');
    session.chips.forEach((sc, i) => {
      if (sc.firmware.source === 'flash' && sha256Hex(body.chips[i]!.flash) !== sc.firmware.sha256) throw new SessionError(`chip "${sc.id}": the flash image of the session does not match its fingerprint (the file is damaged)`);
    });
    for (const key of body.stimuli) this.stimulusOf(key);
    // the state of the drivers before the start (not driving where the session says nothing) and their last changes, then the start itself
    for (const net of this.nets.nets) for (const d of [...net.drivers, ...net.inputs.map((x) => x.gate)]) historyOf(d)?.setBase(Drive.Z);
    const historyAt = (key: string): History | undefined => {
      const [netId, k] = key.split(':') as [string, string];
      const net = this.nets.nets[Number(netId)];
      const d = k.startsWith('i') ? net?.inputs[Number(k.slice(1))]?.gate : net?.drivers[Number(k)];
      return d === undefined ? undefined : historyOf(d);
    };
    for (const [key, st] of Object.entries(session.start.bases)) historyAt(key)?.setBase(st);
    for (const [key, recent] of Object.entries(session.start.changes)) {
      const h = historyAt(key);
      for (let k = 0; k < recent.length; k += 4) h?.append(recent[k]!, recent[k + 1]!, recent[k + 2]!, recent[k + 3]!);
    }
    const cut: Cut = { timeNs: session.start.cut.timeNs, index: session.start.cut.index };
    const { store } = this.snap;
    const image = (b: Uint8Array): StateImage => new StateImage(PageTable.fromBytes(store, b), b.length);
    const cp: Checkpoint = {
      cut,
      journalLen: 0,
      needs: body.needs,
      chips: body.chips.map((c, i) => new ChipImage(this.chips[i]!.part.name, PageTable.fromBytes(store, c.ram), PageTable.fromBytes(store, c.flash), image(c.state), c.warnings)),
      clusters: body.clusters.map(image),
      parts: image(body.parts),
      stimuli: body.stimuli,
      partWarnings: body.partWarnings,
      elfs: this.chips.map((c) => c.elfRef()),
      firmware: this.firmware,
    };
    this.journal.length = 0;
    for (const e of session.journal) this.journal.push(decodeValue(e as Parameters<typeof decodeValue>[0]) as JournalEntry);
    this.setNear(null);
    this.checkpoints.clear();
    this.hwCut = { timeNs: session.end.timeNs, index: session.end.index }; // (what the histories hold before it stays)
    this.restoreCheckpoint(cp);
    this.checkpoints.push(cp);
    this.deliveredNs = cut.timeNs; // the output of the recording is new to this board
  }

  /** Fingerprint of the layouts of the components and clusters (session file). */
  private partsLayout(): string {
    return fingerprint([this.parts, ...this.clusters].map((x) => schemaText(this.snap.writer.schema(x))).join('\n\n'));
  }

  // ------------------------------------------------------------ snapshots

  /** Snapshot of every chip (the board is between batches, so this is a consistent cut). */
  saveState(): BoardSnapshot {
    const stimuli: Record<string, unknown> = {};
    for (const [k, d] of this.stimuli) stimuli[k] = d.saveState();
    return {
      timeNs: this.time,
      chips: this.chips.map((c) => c.saveState()),
      components: this.components.map((c) => (c instanceof Button ? c.drv.saveState() : isBehaviour(c) ? null : describeState(c))),
      clusters: this.clusters.map((k) => k.saveState({ histories: true })),
      stimuli,
    };
  }

  /**
   * Restore a snapshot of this board (same configuration) taken by `saveState` between batches: the board continues exactly as the
   * board it was taken from (§7.1). Stimuli of the UI that did not exist then are released.
   */
  loadState(s: BoardSnapshot): void {
    this.nets.batchEndNs = s.timeNs; // (as in `restoreCheckpoint`)
    this.chips.forEach((c, i) => c.loadState(s.chips[i]!));
    this.components.forEach((c, i) => {
      if (c instanceof Button) c.drv.loadState(s.components[i] as Parameters<BoundaryDriver['loadState']>[0]);
      else if (!isBehaviour(c)) applyState(c, s.components[i]);
    });
    this.clusters.forEach((k, i) => k.loadState(s.clusters[i]!));
    for (const [k, d] of this.stimuli) {
      const st = s.stimuli[k];
      if (st !== undefined) d.loadState(st as Parameters<BoundaryDriver['loadState']>[0]);
      else d.history.clear();
    }
    this.time = s.timeNs;
    this.dropPhase();
    // the recording does not reach across a restored snapshot: it starts anew at the next run
    this.setNear(null);
    this.checkpoints.clear();
    this.journalPos = this.journal.length;
    this.cut = { timeNs: s.timeNs, index: -1 };
    this.hwCut = this.cut;
    this.deliveredNs = Math.max(this.deliveredNs, 0);
  }
}

/** First window (cycles before the present) in which a reverse step looks for the last two steps of the chip; it grows 8 × until they are in it. */
const FIRST_WINDOW_CYCLES = 64;
/** How far (cycles) before such a window a reverse step leaves the checkpoint `near` for the next reverse steps. */
const NEAR_CYCLES = 8192;

/** An input without the stamp that `record` adds (`timeNs`, `cutIndex`). */
type JournalBody = JournalEntry extends infer E ? (E extends unknown ? Omit<E, 'timeNs' | 'cutIndex'> : never) : never;

/** The cut where an input of the journal applies (§7.1): a batch boundary, or the stop of the chip `cutIndex`. */
export function entryCut(e: { readonly timeNs: number; readonly cutIndex?: number }): Cut {
  return { timeNs: e.timeNs, index: e.cutIndex ?? -1 };
}

/** Time (ns) up to which the BoundaryDrivers (buttons, UI stimuli) are valid for a run to `cut`: nothing changes before the next input. */
function batchEndFor(cut: Cut): number {
  return cut.index >= 0 ? cut.timeNs + 1 : cut.timeNs;
}

/** `start.state` of a session file: the packed state of the board (§7.4, docs/SESSION.md). */
interface SessionStart {
  readonly needs: HistoryNeeds;
  readonly chips: ReadonlyArray<{ readonly ram: Uint8Array; readonly flash: Uint8Array; readonly state: Uint8Array; readonly warnings: readonly WarningRecord[] }>;
  readonly clusters: readonly Uint8Array[];
  readonly parts: Uint8Array;
  readonly partsLayout: string;
  readonly stimuli: readonly string[];
  readonly partWarnings: readonly WarningRecord[];
}
