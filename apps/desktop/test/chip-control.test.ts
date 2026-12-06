// Which debugging buttons of a chip are usable (lib/chipControl.ts): lesson 4 step 5 asks for Step on a chip that sleeps while the board stands.
import { describe, expect, it } from 'vitest';
import { chipControl, isStopped } from '../src/renderer/src/lib/chipControl';

describe('chipControl', () => {
  it('a halted chip of a board that stands can be stepped, Halt is off', () => {
    expect(chipControl('halted', false)).toEqual({ canStep: true, canHalt: false });
  });
  it('a sleeping chip of a board that stands can be stepped too (the board stopped for another chip)', () => {
    expect(chipControl('sleeping', false)).toEqual({ canStep: true, canHalt: false });
  });
  it('while the board runs only Halt is on, whatever the chip does', () => {
    for (const st of ['running', 'sleeping', 'halted'] as const) expect(chipControl(st, true)).toEqual({ canStep: false, canHalt: true });
  });
  it('a chip without a state yet cannot be stepped', () => {
    expect(chipControl(undefined, false).canStep).toBe(false);
  });

  it('isStopped: the panels of Source, Memory and Peripherals show a halted or sleeping chip of a board that stands', () => {
    expect(isStopped('halted', false)).toBe(true);
    expect(isStopped('sleeping', false)).toBe(true);
    expect(isStopped('running', false)).toBe(false);
    expect(isStopped('sleeping', true)).toBe(false);
    expect(isStopped(undefined, false)).toBe(false);
  });
});
