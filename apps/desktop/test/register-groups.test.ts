import { describe, expect, it } from 'vitest';
import { REGISTER_NAMES, registerIndex } from '../src/lessons/conditions';
import { PC_INDEX, REGISTER_COLUMNS, registerNumber } from '../src/renderer/src/lib/registerGroups';
import { registerText } from '../src/renderer/src/lib/strings';

describe('groups of the Registers panel', () => {
  const groups = REGISTER_COLUMNS.flat();

  it('show every register of the chip state exactly once', () => {
    expect(groups.flatMap((g) => g.regs).sort((a, b) => a - b)).toEqual(REGISTER_NAMES.map((_, i) => i));
  });

  it('use the names the lessons use', () => {
    REGISTER_NAMES.forEach((name, i) => expect(registerIndex(name), name).toBe(i));
    expect([registerNumber(10), registerNumber(PC_INDEX)]).toEqual(['x10', '']);
  });

  it('have a title each', () => {
    for (const g of groups) expect(registerText.groups[g.id].title).not.toBe('');
  });
});
