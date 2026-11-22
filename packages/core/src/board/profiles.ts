// Profiles (ZADANI.md §6.8): named sets of settings; every single setting can be overridden in the
// chip configuration. `dev` is the default. Variations (HSI deviation, start-up times, …) arrive with M8,
// the flag is kept here already so that a profile describes the complete intent.
import type { MachineConfig } from '../machine';

export type ProfileName = 'dev' | 'standalone';

export interface Profile {
  readonly name: ProfileName;
  /** `debuggerAttached`: the emulated programmer is connected (DMSTATUS_SENTINEL, printf host, ebreak halts). */
  readonly debuggerAttached: boolean;
  /** Strict mode: unknown CSRs / unmapped accesses raise exceptions (ZADANI.md §11). */
  readonly strict: boolean;
  /** `ramInit = random`: with the seed 0 (always the same content) or with the board seed. */
  readonly ramSeed: 'zero' | 'board';
  /** Simulated variations of the hardware (M8). */
  readonly variations: boolean;
}

export const PROFILES: Readonly<Record<ProfileName, Profile>> = Object.freeze({
  dev: Object.freeze({ name: 'dev', debuggerAttached: true, strict: false, ramSeed: 'zero', variations: false } as const),
  standalone: Object.freeze({ name: 'standalone', debuggerAttached: false, strict: true, ramSeed: 'board', variations: true } as const),
});

/** Chip configuration with the profile's settings as defaults; explicit settings of `chip` win. */
export function applyProfile(profile: ProfileName, chip: MachineConfig, boardSeed: number): MachineConfig {
  const p = PROFILES[profile];
  return {
    debuggerAttached: p.debuggerAttached,
    strict: p.strict,
    ramInit: { mode: 'random' },
    ramSeed: p.ramSeed === 'zero' ? 0 : boardSeed,
    timing: { model: 'calibrated' },
    ...chip,
  };
}
