// Variation mode (ZADANI.md §6.8): the deviations the real chip shows and a deterministic emulator hides, drawn from the board
// seed. Every drawn value is a STATELESS function `draw(seed, source, purpose, key)` of the event key (§6.2), so it is the same in
// lockstep, in the causal scheduler, after a rollback and with any length of the runs. Variations change only what the model
// computes nominally and never leave the documented ranges (A-028).
import { Purpose, draw, drawRange } from '../random/draw';

export const VARIATION_ITEMS = ['hsi', 'hse', 'lsi', 'pllStartup', 'hseStartup', 'irqLatency', 'inputSync', 'debugHost', 'ram', 'flash'] as const;
export type VariationItem = (typeof VARIATION_ITEMS)[number];

/** Range of the HSI deviation, datasheet V1.1 table 3-11: 0…70 °C −1.2…+1.6 %, −40…85 °C ±2.2 % (A-028). */
export type HsiRange = 'room' | 'full';
export const HSI_DEVIATION_PPM: Readonly<Record<HsiRange, readonly [number, number]>> = { room: [-12_000, 16_000], full: [-22_000, 22_000] };
/** Frequency of the LSI of a chip: datasheet V1.1 table 3-12, 100 to 150 kHz (two chips measured: 116 and 121 kHz; P11 a). */
export const LSI_RANGE_HZ: readonly [number, number] = [100_000, 150_000];
/** Lock time of the PLL of the CH32V00x: the datasheet gives none, estimate 20…200 µs around the nominal 100 µs (A-028). */
export const PLL_STARTUP_RANGE_NS: readonly [number, number] = [20_000, 200_000];
/** The same of the CH32V003: both chips were ready 5 cycles of the HSI behind PLLON each time (Q-005, `pll.on*`); the range is what the resolution of that measurement leaves open. */
export const PLL_STARTUP_RANGE_V003_NS: readonly [number, number] = [168, 208];
/** HSE start-up: the datasheet gives 2 ms (table 3-10, tSU(HSE)); the model draws 0.5…2 ms at every switch-on, for the CH32V003 at least the 1.024 ms that the chip itself waits (A-028, A-047). */
export const HSE_STARTUP_RANGE_NS: readonly [number, number] = [500_000, 2_000_000];
/** Default tolerance of a crystal in ppm (`clock.hseTolerancePpm` of the chip): the HSE frequency is drawn within ±this (A-028, A-047). */
export const HSE_TOLERANCE_PPM = 50;
/**
 * Times of an erase (64 B), of a page and of a half word: datasheet V1.1 table 3-14, 2.4 to 3.1 ms for each of them, widened by the 3.125 ms two chips need for an erase (P16 a). One draw per
 * chip and kind: a program that waits a fixed time instead of for BSY shows itself.
 */
export const FLASH_RANGE_NS: readonly [number, number] = [2_400_000, 3_130_000];
export type FlashTime = 'erase' | 'page' | 'halfword';
const FLASH_KEY: Readonly<Record<FlashTime, number>> = { erase: 0, page: 1, halfword: 2 };
/** Delay of the emulated debug host in the variations: what minichlink 2.18 with a WCH-LinkE answered, 1.5 to 4.5 ms (probe_core_b e1, A-018, A-028). */
export const DEBUG_HOST_RANGE_NS: readonly [number, number] = [1_500_000, 4_500_000];

/** What a board configuration says about variations (`board.json` `variations`): all items or a selection. */
export type VariationsSpec = boolean | { readonly enabled?: boolean; readonly items?: Partial<Record<VariationItem, boolean>>; readonly hsiRange?: HsiRange };

export interface ResolvedVariations {
  readonly items: Readonly<Record<VariationItem, boolean>>;
  readonly hsiRange: HsiRange;
}

/** The profile's default (`enabled`) refined by the board's own setting (§6.8: "jednotlivá nastavení jde přepsat"). */
export function resolveVariations(profileEnabled: boolean, spec?: VariationsSpec): ResolvedVariations {
  let enabled = profileEnabled;
  let sel: Partial<Record<VariationItem, boolean>> = {};
  let hsiRange: HsiRange = 'room';
  if (typeof spec === 'boolean') enabled = spec;
  else if (spec !== undefined) {
    enabled = spec.enabled ?? profileEnabled; // items not listed keep the default of the profile (or `enabled`)
    sel = spec.items ?? {};
    hsiRange = spec.hsiRange ?? 'room';
  }
  const items = {} as Record<VariationItem, boolean>;
  for (const k of VARIATION_ITEMS) items[k] = sel[k] ?? enabled;
  return { items, hsiRange };
}

/** Actual HSI frequency of a chip (whole Hz) drawn once at power-on. */
export function drawHsiHz(seed: number, index: number, range: HsiRange, nominalHz: number): number {
  const [lo, hi] = HSI_DEVIATION_PPM[range];
  const ppm = drawRange(seed, index, Purpose.hsi, 0, lo, hi);
  return nominalHz + Math.floor((nominalHz * ppm) / 1_000_000);
}

/** Actual LSI frequency of a chip (whole Hz) drawn once at power-on within the limits of the datasheet. */
export function drawLsiHz(seed: number, index: number): number {
  return drawRange(seed, index, Purpose.lsi, 0, LSI_RANGE_HZ[0], LSI_RANGE_HZ[1]);
}

/** Actual HSE frequency of a chip (whole Hz) drawn once at power-on: the crystal's tolerance around the nominal frequency. */
export function drawHseHz(seed: number, index: number, tolerancePpm: number, nominalHz: number): number {
  const ppm = drawRange(seed, index, Purpose.hse, 0, -tolerancePpm, tolerancePpm);
  return nominalHz + Math.floor((nominalHz * ppm) / 1_000_000);
}

export interface ChipVariationConfig {
  readonly seed: number;
  readonly index: number;
  readonly pllStartup: boolean;
  readonly hseStartup: boolean;
  readonly irqLatency: boolean;
  readonly inputSync: boolean;
  readonly debugHost: boolean;
  readonly flash: boolean;
  /** `tolerance` of the timing table parameters (§5.11.2): the range ±tol of the latencies (cycles). */
  readonly irqTolerance: number;
  readonly inputSyncTolerance: number;
  readonly extiSyncTolerance: number;
}

/** The variations of one chip: pure functions of the key of the event, nothing is stored. */
export class ChipVariations {
  constructor(private readonly cfg: ChipVariationConfig) {}

  /** Lock time of the PLL for the switch-on at key `keyNs` (the key of the write of PLLON). */
  pllStartupNs(keyNs: number, nominalNs: number, v00x = false): number {
    if (!this.cfg.pllStartup) return nominalNs;
    const [lo, hi] = v00x ? PLL_STARTUP_RANGE_NS : PLL_STARTUP_RANGE_V003_NS;
    return drawRange(this.cfg.seed, this.cfg.index, Purpose.pllStartup, keyNs, lo, hi);
  }

  /** Start-up time of the HSE for the switch-on at key `keyNs` (the key of the write of HSEON); `minNs`: what the chip waits for behind the first clock (CH32V003). */
  hseStartupNs(keyNs: number, nominalNs: number, minNs = HSE_STARTUP_RANGE_NS[0]): number {
    if (!this.cfg.hseStartup) return nominalNs;
    const lo = Math.max(HSE_STARTUP_RANGE_NS[0], minNs);
    return drawRange(this.cfg.seed, this.cfg.index, Purpose.hseStartup, keyNs, lo, Math.max(lo, Math.min(HSE_STARTUP_RANGE_NS[1], nominalNs)));
  }

  /** Time of a FLASH operation of this chip: the measured one, or the chip's own draw. */
  flashNs(kind: FlashTime, nominalNs: number): number {
    if (!this.cfg.flash) return nominalNs;
    return drawRange(this.cfg.seed, this.cfg.index, Purpose.flash, FLASH_KEY[kind], FLASH_RANGE_NS[0], FLASH_RANGE_NS[1]);
  }

  /** Extra cycles (−tol … +tol) of an entry into an interrupt taken before the instruction with key `keyNs`. */
  irqExtraCycles(keyNs: number): number {
    const tol = this.cfg.irqTolerance;
    if (!this.cfg.irqLatency || tol === 0) return 0;
    return drawRange(this.cfg.seed, this.cfg.index, Purpose.irqLatency, keyNs, -tol, tol);
  }

  /** Extra cycles (−tol … +tol) of the synchronizer on the edge at `edgeNs` of the pin `pinKey` (line of EXTI, pin number …). */
  inputSyncExtraCycles(edgeNs: number, pinKey: number): number {
    const tol = this.cfg.extiSyncTolerance;
    if (!this.cfg.inputSync || tol === 0) return 0;
    return drawRange(this.cfg.seed ^ Math.imul(pinKey + 1, 0x9e3779b1), this.cfg.index, Purpose.inputSync, edgeNs, -tol, tol);
  }

  /** Same for the visibility of the edge in INDR (the `sync.gpio.indr` tolerance). */
  indrSyncExtraCycles(edgeNs: number, pinKey: number): number {
    const tol = this.cfg.inputSyncTolerance;
    if (!this.cfg.inputSync || tol === 0) return 0;
    return drawRange(this.cfg.seed ^ Math.imul(pinKey + 17, 0x9e3779b1), this.cfg.index, Purpose.inputSync, edgeNs, -tol, tol);
  }

  /** Delay (ns) of the debug host's acknowledgement of the write with key `keyNs`; `nominalNs` when the item is off. */
  debugHostDelayNs(keyNs: number, nominalNs: number): number {
    if (!this.cfg.debugHost) return nominalNs;
    return drawRange(this.cfg.seed, this.cfg.index, Purpose.debugHost, keyNs, DEBUG_HOST_RANGE_NS[0], DEBUG_HOST_RANGE_NS[1]);
  }

  get debugHostActive(): boolean {
    return this.cfg.debugHost;
  }

  get inputSyncActive(): boolean {
    return this.cfg.inputSync && (this.cfg.inputSyncTolerance > 0 || this.cfg.extiSyncTolerance > 0);
  }

  get active(): boolean {
    return this.cfg.pllStartup || this.cfg.hseStartup || this.cfg.irqLatency || this.cfg.inputSync || this.cfg.debugHost || this.cfg.flash;
  }
}

export { draw };
