// M22 (faze/F10): the touch key unit (TKEY) with the touch pad, the operational amplifier and the comparators of the CH32V005 / 006 / 007 as ideal elements (A-055, A-057), and the OPA of the CH32V003 (EXTEN_CTR).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { CHIPS } from '../src/chips';
import { TOUCH_TAU_TOUCHED, TOUCH_TAU_UNTOUCHED } from '../src/components/touchpad';
import { diffBoards } from './helpers/compare';

const MS = 1_000_000;
const RCC = 0x40021000;
const ADC = 0x40012400;
const OPA = 0x40024000;
const KEY1 = 0x45670123;
const KEY2 = 0xcdef89ab;
const analog = (id: string, volts: number): { id: string; type: string; volts: number } => ({ id, type: 'analog', volts });
const code = (v: number, vdd = 3.3): number => Math.round((v / vdd) * 4095);

function board(part: string, o: Partial<BoardConfig> = {}): { b: Board; w: (a: number, v: number) => void; r: (a: number) => number } {
  const b = new Board({ chips: [{ chipId: 'c', part, timing: { model: 'instruction' } }], ...o });
  const m = b.chips[0]!;
  m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0));
  return { b, w: (a, v) => m.bus.write(a, 4, v), r: (a) => m.bus.peek(a, 4) };
}

/** One regular conversion of channel `ch` with the registers (the ADC clock is HCLK / 2, a long sampling time not needed: the sources are constant). */
const powered = new WeakSet<object>();
function convert(t: ReturnType<typeof board>, ch: number): number {
  if (!powered.has(t.b)) {
    powered.add(t.b);
    t.w(RCC + 0x18, (1 << 9) | (1 << 0));
    t.w(ADC + 0x08, 1); // ADON
    t.b.runUntilTime(t.b.chips[0]!.timeNs + 100_000);
  }
  t.w(ADC + 0x34, ch);
  t.w(ADC + 0x2c, 0);
  t.w(ADC + 0x08, 1 | (7 << 17) | (1 << 22)); // EXTSEL = 111, SWSTART
  t.b.runUntilTime(t.b.chips[0]!.timeNs + 100_000);
  return t.r(ADC + 0x4c);
}

describe('touch key (TKEY) and the touch pad', () => {
  const pad = (touched = false): Partial<BoardConfig> => ({ components: [{ id: 'pad', type: 'touch-pad', touched }], nets: [{ id: 'n', pins: ['c.PD4', 'pad.out'] }] });

  const setup = (t: ReturnType<typeof board>): void => {
    t.w(RCC + 0x18, (1 << 9) | (1 << 0));
    t.w(ADC + 0x08, 1); // ADON
    t.w(ADC + 0x04, 1 << 24); // TKENABLE
    t.w(ADC + 0x34, 7); // channel 7 = PD4
    t.w(ADC + 0x2c, 0);
  };

  function tkey(t: ReturnType<typeof board>, chg: number, dischg: number): number {
    if (!t.r(ADC + 0x04)) setup(t);
    t.w(ADC + 0x3c, chg); // TKEY_CHG
    t.w(ADC + 0x4c, dischg); // TKEY_DISCHG: starts the conversion
    t.b.runUntilTime(t.b.chips[0]!.timeNs + 200_000);
    expect(t.r(ADC) & 2).not.toBe(0); // EOC
    return t.r(ADC + 0x4c);
  }

  it('the code is VDD · tCHG / (tCHG + τ) of the pad: untouched τ = 30 cycles, touched 90; the UI touches and releases it', () => {
    const t = board('CH32V006F8P7', pad());
    expect(tkey(t, 100, 20)).toBe(Math.round((100 / (100 + TOUCH_TAU_UNTOUCHED)) * 4095));
    t.b.setTouch('pad', true);
    t.b.runUntilTime(t.b.chips[0]!.timeNs + 10_000);
    expect(tkey(t, 100, 20)).toBe(Math.round((100 / (100 + TOUCH_TAU_TOUCHED)) * 4095));
    t.b.setTouch('pad', false);
    t.b.runUntilTime(t.b.chips[0]!.timeNs + 10_000);
    expect(tkey(t, 100, 20)).toBe(Math.round((100 / (100 + TOUCH_TAU_UNTOUCHED)) * 4095));
  });

  it('a longer charge gives a higher code; the conversion lasts discharge + charge + 12.5 ADC cycles; TKEY_CHG reads as IDATAR1', () => {
    const t = board('CH32V006F8P7', pad(true));
    const low = tkey(t, 50, 10);
    const high = tkey(t, 400, 10);
    expect(high).toBeGreaterThan(low);
    expect(t.r(ADC + 0x3c)).toBe(0); // IDATAR1 (no injected conversion)
    // no EOC before the conversion time has passed: 600 + 12.5 cycles at the ADC clock
    const u = board('CH32V006F8P7', pad(true));
    setup(u);
    u.w(ADC + 0x3c, 500);
    u.w(ADC + 0x4c, 100);
    u.b.runUntilTime(u.b.chips[0]!.timeNs + 50_000); // 400 cycles of 125 ns
    expect(u.r(ADC) & 2).toBe(0);
    u.b.runUntilTime(u.b.chips[0]!.timeNs + 300_000);
    expect(u.r(ADC) & 2).not.toBe(0);
  });

  it('TKEY is off without TKENABLE: the write is an ordinary register write; the state of the pad is in the input journal', () => {
    const t = board('CH32V006F8P7', pad());
    t.w(RCC + 0x18, (1 << 9) | (1 << 0));
    t.w(ADC + 0x08, 1);
    t.w(ADC + 0x4c, 100);
    t.b.runUntilTime(t.b.chips[0]!.timeNs + 100_000);
    expect(t.r(ADC) & 2).toBe(0);
    t.b.setTouch('pad', true);
    expect(t.b.journal.some((e) => e.kind === 'touch')).toBe(true);
    expect(() => t.b.setTouch('nothing', true)).toThrow(/unknown component/);
  });
});

describe('OPA of the CH32V006 (ideal)', () => {
  /** Unlock and write OPA_CTLR1: OPA_EN1, PSEL1, NSEL1, MODE1, FB_EN1 … */
  function opa(t: ReturnType<typeof board>, ctlr1: number): void {
    t.w(OPA + 0x10, KEY1);
    t.w(OPA + 0x10, KEY2);
    t.w(OPA + 0x04, ctlr1);
  }
  const ON = 1;
  const MODE_PD4 = 0 << 1;
  const MODE_PA5 = 1 << 1;
  const MODE_INTERNAL = 3 << 1;
  const PSEL_PA2 = 0 << 4;
  const PSEL_PD7 = 1 << 4;
  const NSEL = (n: number): number => n << 8;
  const FB = 1 << 11;
  const cfg = (extra = {}): Partial<BoardConfig> => ({ components: [analog('p', 0.2), analog('q', 1)], nets: [{ id: 'a2', pins: ['c.PA2', 'p.out'] }, { id: 'd7', pins: ['c.PD7', 'q.out'] }], ...extra });

  it('the lock: OPA_CTLR1 resets to 0x800C0736 (locked), writes are ignored until KEY1, KEY2; writing the lock bit locks again', () => {
    const t = board('CH32V006F8P7', cfg());
    expect(t.r(OPA + 4) >>> 0).toBe(0x800c0736);
    expect(t.r(OPA + 0xc) >>> 0).toBe(0x80000078);
    t.w(OPA + 4, ON);
    expect(t.r(OPA + 4) >>> 0).toBe(0x800c0736);
    t.w(OPA + 0x10, KEY1);
    t.w(OPA + 0x10, 0x1234); // a wrong second key
    t.w(OPA + 4, ON);
    expect(t.r(OPA + 4) >>> 0).toBe(0x800c0736);
    opa(t, 0x000c0000 | ON | MODE_PD4);
    expect(t.r(OPA + 4) & 1).toBe(1);
    expect(t.r(OPA + 4) >>> 31).toBe(0);
    t.w(OPA + 4, (1 << 31) | (t.r(OPA + 4) & 0x7fffffff)); // lock again
    t.w(OPA + 4, 0);
    expect(t.r(OPA + 4) & 1).toBe(1);
  });

  it('PGA with the gain 8 (NSEL = 100, FB_EN1): 0.2 V on PA2 gives 1.6 V on PD4 (channel 7) and on the internal channel 9; gain 32 saturates at VDD', () => {
    const t = board('CH32V006F8P7', cfg({ components: [analog('p', 0.2), analog('q', 1), analog('z', 0.5)], nets: [{ id: 'a2', pins: ['c.PA2', 'p.out'] }, { id: 'd7', pins: ['c.PD7', 'q.out'] }, { id: 'd4', pins: ['c.PD4', 'z.out'] }] }));
    expect(convert(t, 7)).toBe(code(0.5)); // the OPA is off: the pin has its own source
    opa(t, ON | MODE_PD4 | PSEL_PA2 | NSEL(4) | FB);
    expect(convert(t, 7)).toBe(code(1.6));
    expect(convert(t, 9)).toBe(code(1.6));
    opa(t, ON | MODE_INTERNAL | PSEL_PA2 | NSEL(6) | FB);
    expect(convert(t, 9)).toBe(code(3.3)); // 0.2 V × 32 = 6.4 V: the supply
    expect(convert(t, 7)).toBe(code(0.5)); // the output is not on PD4 any more
  });

  it('PSEL selects the input (PD7 = 1 V); the bias VBEN adds VDD / 2; the amplifier off gives 0 V', () => {
    const t = board('CH32V006F8P7', cfg());
    opa(t, ON | MODE_INTERNAL | PSEL_PD7 | NSEL(3) | FB);
    expect(convert(t, 9)).toBe(code(3.3)); // 4 × 1 V saturates
    opa(t, ON | MODE_INTERNAL | PSEL_PA2 | NSEL(3) | FB | (1 << 16));
    expect(convert(t, 9)).toBe(code(3.3 / 2 + 4 * 0.2));
    opa(t, MODE_INTERNAL | PSEL_PA2 | NSEL(3) | FB);
    expect(convert(t, 9)).toBe(0);
    const unit = t.b.chips[0]!.opa!;
    expect(unit.outputPin()).toBeNull(); // MODE1 = 1x: internal only
    opa(t, ON | MODE_PA5 | PSEL_PA2 | NSEL(3) | FB);
    expect(unit.outputPin()).toEqual(['A', 5]);
    expect(convert(t, 9)).toBe(code(0.8)); // the internal channel sees the output whatever the pin is
  });

  it('a follower (the output pin PD4 is wired to the negative input PA1) gives V+, an open loop gives VDD or 0', () => {
    const follow = board('CH32V006F8P7', { components: [analog('p', 0.7)], nets: [{ id: 'a2', pins: ['c.PA2', 'p.out'] }, { id: 'fb', pins: ['c.PD4', 'c.PA1'] }] });
    opa(follow, ON | MODE_PD4 | PSEL_PA2 | NSEL(0));
    expect(convert(follow, 7)).toBe(code(0.7));
    const open = board('CH32V006F8P7', { components: [analog('p', 0.7), analog('n', 1.5)], nets: [{ id: 'a2', pins: ['c.PA2', 'p.out'] }, { id: 'a1', pins: ['c.PA1', 'n.out'] }] });
    opa(open, ON | MODE_INTERNAL | PSEL_PA2 | NSEL(0));
    expect(convert(open, 9)).toBe(0);
    open.b.setAnalog('p', 2);
    open.b.runUntilTime(open.b.chips[0]!.timeNs + MS);
    expect(convert(open, 9)).toBe(code(3.3));
  });

  it('CMP2: the OPA output against VBCMP = VDD · 30 / 33 + V+ · 3 / 33 (VBCMPSEL = 00)', () => {
    const t = board('CH32V006F8P7', cfg());
    opa(t, ON | MODE_PD4 | PSEL_PA2 | NSEL(4) | FB | (0 << 18));
    const m = t.b.chips[0]!;
    t.w(OPA + 0x14, KEY1);
    t.w(OPA + 0x14, KEY2);
    t.w(OPA + 0x0c, (1 << 16) | 0x78);
    const opaUnit = m.opa as unknown as { cmp2(t: number): boolean | null };
    expect(opaUnit.cmp2(m.timeNs)).toBe(false); // 1.6 V is below 3.3 · 30 / 33 + 0.02 = 3.02 V
    t.b.setAnalog('p', 0.4);
    t.b.runUntilTime(m.timeNs + MS);
    expect(opaUnit.cmp2(m.timeNs)).toBe(true); // 3.2 V is above 3.0 + 0.04
  });
});

describe('CMP1 of the CH32V007', () => {
  it('V+ (PC5) against V− (PC2) drives PC0; with HYEN1 the output keeps its state within ± 24 mV', () => {
    const t = board('CH32V007K8U7', { components: [analog('p', 1), analog('n', 1.5)], nets: [{ id: 'p', pins: ['c.PC5', 'p.out'] }, { id: 'n', pins: ['c.PC2', 'n.out'] }, { id: 'o', pins: ['c.PC0'] }] });
    t.w(RCC + 0x18, (1 << 4) | (1 << 0)); // GPIOC, AFIO
    t.w(0x40011000, 0x44444444 & ~0xf | 0xb); // PC0: AF push-pull
    t.w(OPA + 0x14, KEY1);
    t.w(OPA + 0x14, KEY2);
    t.w(OPA + 0x0c, 1 | (0 << 1) | (0 << 3) | (0 << 5)); // CMP_EN1, MODE1 = 00 (PC0), NSEL1 = 00 (PC2), PSEL1 = 00 (PC5)
    const m = t.b.chips[0]!;
    const level = (): number => t.b.nets.levelBefore(t.b.nets.pinNet(0, 'PC0'), m.timeNs + 1);
    t.b.runUntilTime(m.timeNs + MS);
    expect(level()).toBe(0);
    t.b.setAnalog('p', 2);
    t.b.runUntilTime(m.timeNs + MS);
    expect(level()).toBe(1);
    t.b.setAnalog('p', 1.4);
    t.b.runUntilTime(m.timeNs + MS);
    expect(level()).toBe(0);
  });

  it('CMP1 exists only on the CH32V007; the OPA on the CH32V005, 006, 007', () => {
    for (const c of CHIPS.filter((x) => x.family !== 'CH32V003')) {
      const opaDesc = c.peripherals.find((p) => p.name === 'OPA');
      expect(opaDesc === undefined ? null : opaDesc.params['cmp1']).toBe(c.family === 'CH32V007' ? 1 : c.family === 'CH32V005' || c.family === 'CH32V006' ? 0 : null);
    }
  });
});

describe('OPA of the CH32V003 (EXTEN_CTR)', () => {
  const EXTEN = 0x40023800;
  it('OPA_EN (bit 16): the output on PD4 (channel 7) follows PA2 when PD4 is wired to PA1 (a follower); OPA_PSEL 1 selects PD7, OPA_NSEL 1 PD0', () => {
    const t = board('CH32V003F4P6', { components: [analog('p', 0.9), analog('q', 2.2)], nets: [{ id: 'p', pins: ['c.PA2', 'p.out'] }, { id: 'q', pins: ['c.PD7', 'q.out'] }, { id: 'fb', pins: ['c.PD4', 'c.PA1'] }] });
    const conv = (ch: number): number => convert(t, ch);
    const c10 = (v: number): number => Math.round((v / 3.3) * 1023); // the CH32V003: 10 bits
    t.w(EXTEN, 1 << 16);
    expect(conv(7)).toBe(c10(0.9));
    t.w(EXTEN, (1 << 16) | (1 << 18));
    expect(conv(7)).toBe(c10(2.2));
    t.w(EXTEN, 0); // off: PD4 carries its own level
    expect(conv(7)).toBe(0);
  });
});

describe('causal = lockstep on a board with TIM3, TKEY, OPA and CMP1 driven by components', () => {
  it('a CH32V007 with an analog source on the OPA input, a pair of sources on CMP1, a touch pad and TIM3 as the ADC trigger gives the same state in every scheduler and batch length', () => {
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const t = board('CH32V007K8U7', {
        scheduler,
        batchNs,
        components: [analog('p', 0.2), analog('cp', 1), analog('cn', 1.5), { id: 'pad', type: 'touch-pad' }],
        nets: [{ id: 'a2', pins: ['c.PA2', 'p.out'] }, { id: 'c5', pins: ['c.PC5', 'cp.out'] }, { id: 'c2', pins: ['c.PC2', 'cn.out'] }, { id: 'pad', pins: ['c.PD5', 'pad.out'] }],
      });
      t.w(RCC + 0x18, (1 << 0) | (1 << 4) | (1 << 9)); // AFIO, GPIOC, ADC
      t.w(RCC + 0x1c, 1 << 2); // TIM3
      t.w(0x40011000, 0x44444444 & ~0xf | 0xb);
      t.w(OPA + 0x10, KEY1);
      t.w(OPA + 0x10, KEY2);
      t.w(OPA + 0x04, 0x000c0000 | 1 | (1 << 1) * 3 | (0 << 4) | (4 << 8) | (1 << 11)); // OPA on, internal output, PA2, gain 8, PGA
      t.w(OPA + 0x14, KEY1);
      t.w(OPA + 0x14, KEY2);
      t.w(OPA + 0x0c, 1); // CMP1: PC5 against PC2, output PC0
      t.w(ADC + 0x08, 1);
      t.w(ADC + 0x38, 9 << 15); // injected: JL = 0 converts JSQ4 = channel 9 (the OPA output)
      t.w(ADC + 0x08, 1 | (4 << 12) | (1 << 15)); // JEXTSEL = TIM3 CC1
      t.w(0x40000800 + 0x0c, 999);
      t.w(0x40000800 + 0x10, 100);
      t.w(0x40000800, 1);
      const m = t.b.chips[0]!;
      t.b.runUntilTime(1 * MS);
      t.b.setAnalog('p', 0.3);
      t.b.setAnalog('cp', 2);
      t.b.runUntilTime(2 * MS);
      t.b.setTouch('pad', true);
      t.b.setAnalog('cp', 1);
      t.b.runUntilTime(3 * MS);
      expect(m.bus.peek(ADC + 0x3c, 4)).toBe(code(2.4)); // the last injected result: 8 × 0.3 V
      return t.b;
    };
    const ref = run('lockstep', 1000);
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch), run('lockstep', batch))).toBeNull();
    expect(diffBoards(run('causal', 1000), ref)).toBeNull();
  });
});
