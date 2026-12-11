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

describe.each(['CH32V002F4P6', 'CH32V006F8P7', 'CH32V007K8U7'])('register maps of the CH32V00x: %s (M22)', (part) => {
  const maps = registerMaps(partOf(part).chip);
  const names = maps.map((p) => p.name);

  it('the peripherals of the die have their map (TIM3 and OPA only where they exist, the variant of AFIO, ADC, FLASH and PWR is the V00x one)', () => {
    expect(names.includes('TIM3')).toBe(part !== 'CH32V002F4P6');
    expect(names.includes('OPA')).toBe(part !== 'CH32V002F4P6');
    for (const n of ['TIM1', 'TIM2', 'DMA1', 'ADC1', 'I2C1', 'SPI1', 'PWR', 'FLASH', 'EXTI', 'AFIO']) expect(names, n).toContain(n);
    expect(maps.find((p) => p.name === 'AFIO')!.regs.map((r) => r.name)).toEqual(['EXTICR', 'PCFR1']);
    expect(maps.find((p) => p.name === 'AFIO')!.regs.find((r) => r.name === 'PCFR1')!.offset).toBe(0x0c);
    expect(maps.find((p) => p.name === 'ADC1')!.regs.map((r) => r.name)).toEqual(expect.arrayContaining(['CTLR3', 'WDTR1', 'WDTR2']));
    expect(maps.find((p) => p.name === 'ADC1')!.regs.map((r) => r.name)).not.toContain('SAMPTR1');
  });

  it.each(maps.map((p) => [p.name, p] as const))('%s: fields lie inside their registers, offsets are unique and every register can be peeked', (_n, p) => {
    const m = new Machine({ part, timing: { model: 'instruction' } });
    const offsets = new Set<number>();
    for (const r of p.regs) {
      expect(offsets.has(r.offset), `${r.name} offset`).toBe(false);
      offsets.add(r.offset);
      for (const fl of r.fields) expect(fl.lsb + fl.width, `${r.name}.${fl.name}`).toBeLessThanOrEqual(r.bits);
      expect(Number.isInteger(m.bus.peek(p.base + r.offset, 4))).toBe(true);
      decodeReg(r, m.bus.peek(p.base + r.offset, 4));
    }
  });

  it('a register written by the program shows its fields (PWR_CTLR.PLS, AFIO_PCFR1.USART2_RM)', () => {
    const m = new Machine({ part, timing: { model: 'instruction' } });
    m.bus.write(0x40021000 + 0x18, 4, 1);
    m.bus.write(0x40007000, 4, (2 << 5) | (1 << 4) | 0x408);
    const pwr = maps.find((p) => p.name === 'PWR')!.regs.find((r) => r.name === 'CTLR')!;
    expect(decodeReg(pwr, m.bus.peek(0x40007000, 4)).find((x) => x[0] === 'PLS')).toEqual(['PLS', 2, '2.42 / 2.40 V']);
    if (part !== 'CH32V002F4P6') {
      m.bus.write(0x4001000c, 4, 3 << 20);
      const afio = maps.find((p) => p.name === 'AFIO')!.regs.find((r) => r.name === 'PCFR1')!;
      expect(decodeReg(afio, m.bus.peek(0x4001000c, 4)).find((x) => x[0] === 'USART2_RM')![1]).toBe(3);
    }
  });
});
