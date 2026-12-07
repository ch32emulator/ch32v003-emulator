// The register maps of the UI panels (ZADANI.md §12) agree with the emulated registers.
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { partOf } from '../src/chips';
import { decodeReg, registerMaps } from '../src/peripherals/regmap';

const PERIPH_MAPS = registerMaps(partOf().chip);

describe('register maps', () => {
  it.each(PERIPH_MAPS.map((p) => [p.name, p] as const))('%s: fields lie inside their registers, offsets are unique and every register can be peeked', (_n, p) => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const offsets = new Set<number>();
    for (const r of p.regs) {
      expect(offsets.has(r.offset), `${r.name} offset`).toBe(false);
      offsets.add(r.offset);
      for (const fl of r.fields) {
        expect(fl.lsb + fl.width, `${r.name}.${fl.name}`).toBeLessThanOrEqual(r.bits);
        expect(fl.width).toBeGreaterThan(0);
      }
      const v = m.bus.peek(p.base + r.offset, 4);
      expect(Number.isInteger(v)).toBe(true);
      decodeReg(r, v);
    }
  });

  it('TIM1 registers are decoded: a register written by the program shows its fields', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    m.bus.write(0x40021000 + 0x18, 4, 1 << 11);
    m.bus.write(0x40012c18, 4, (6 << 4) | (1 << 3)); // OC1M = PWM 1, OC1PE
    const reg = PERIPH_MAPS[0]!.regs.find((r) => r.name === 'CHCTLR1')!;
    const d = decodeReg(reg, m.bus.peek(0x40012c18, 4));
    expect(d.find((x) => x[0].startsWith('OC1M'))).toEqual(['OC1M | IC1F[3:1]', 6, 'PWM 1']);
    expect(d.find((x) => x[0] === 'OC1PE')![1]).toBe(1);
  });
});
