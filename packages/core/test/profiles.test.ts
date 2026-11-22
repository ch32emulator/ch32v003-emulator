// Profiles (ZADANI.md §6.8): `dev` is the default and every single setting can be overridden.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { PROFILES, applyProfile } from '../src/board/profiles';

describe('profiles', () => {
  it('dev: debugger attached, tolerant, random RAM with seed 0 whatever the board seed is, calibrated timing', () => {
    const a = new Board({ chips: [{}], seed: 123 });
    const b = new Board({ chips: [{}], seed: 999 });
    expect(a.profile).toBe('dev');
    const m = a.chips[0]!;
    expect(m.debugmod.debuggerAttached).toBe(true);
    expect(m.cpu.strict).toBe(false);
    expect(m.timing.fetchEnabled).toBe(true); // calibrated model
    expect(m.bus.ram8.some((v) => v !== 0)).toBe(true); // random pattern, not zero
    expect([...a.chips[0]!.bus.ram8]).toEqual([...b.chips[0]!.bus.ram8]); // same content for every board seed
  });

  it('standalone: no debugger, strict mode, RAM pattern depends on the board seed', () => {
    const a = new Board({ chips: [{}], seed: 1, profile: 'standalone' });
    const b = new Board({ chips: [{}], seed: 2, profile: 'standalone' });
    expect(a.chips[0]!.debugmod.debuggerAttached).toBe(false);
    expect(a.chips[0]!.cpu.strict).toBe(true);
    expect([...a.chips[0]!.bus.ram8]).not.toEqual([...b.chips[0]!.bus.ram8]);
  });

  it('explicit chip settings override the profile', () => {
    const b = new Board({ chips: [{ debuggerAttached: false, strict: true, ramInit: { mode: 'zero' } }], profile: 'dev' });
    const m = b.chips[0]!;
    expect(m.debugmod.debuggerAttached).toBe(false);
    expect(m.cpu.strict).toBe(true);
    expect(m.bus.ram8.every((v) => v === 0)).toBe(true);
    expect(applyProfile('dev', { debuggerAttached: false }, 5).debuggerAttached).toBe(false);
    expect(PROFILES.standalone.variations).toBe(true);
  });
});
