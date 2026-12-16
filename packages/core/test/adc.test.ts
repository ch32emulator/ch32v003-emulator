// M12: ADC1 (TRM chapter 9; ZADANI.md §8.4, A-024): conversion time, voltage → code, alignment, regular / injected groups, scan, continuous mode, DMA,
// analog watchdog, triggers from a timer, the analog source and its change from the UI, snapshots. The comparison with the chip, exact to the cycle, is adc-chip.test.ts.
import { describe, expect, it } from 'vitest';
import { RCC, makeRig } from './helpers/rig';
import type { Rig } from './helpers/rig';

const ADC = 0x40012400;
const STATR = 0, CTLR1 = 4, CTLR2 = 8, SAMPTR2 = 0x10, IOFR1 = 0x14, WDHTR = 0x24, WDLTR = 0x28, RSQR1 = 0x2c, RSQR3 = 0x34, ISQR = 0x38, IDATAR1 = 0x3c, RDATAR = 0x4c;
const AWD = 1, EOC = 2, JEOC = 4;
const ADON = 1, CONT = 2, CAL = 4, RSTCAL = 8, DMA = 0x100, ALIGN = 0x800, SWSTART = 1 << 22, JSWSTART = 1 << 21, EXTSEL_SW = 7 << 17, JEXTSEL_SW = 7 << 12, EXTTRIG = 1 << 20;
const SCAN = 0x100, AWDEN = 1 << 23;
const code = (v: number, vdd = 3.3): number => Math.round((v / vdd) * 1023);

function adc(volts: number, o: { vdd?: number } = {}): Rig {
  const r = makeRig({ components: [{ id: 'pot', type: 'analog', volts }, { id: 'pot3', type: 'analog', volts: 3 }], nets: [{ id: 'a2', pins: ['chip0.PC4', 'pot.out'] }, { id: 'a3', pins: ['chip0.PD2', 'pot3.out'] }], ...o });
  r.w(RCC + 0x18, (1 << 9) | (1 << 5) | (1 << 4) | (1 << 11) | 1); // ADC1, GPIOD, GPIOC, TIM1, AFIO
  r.w(RCC + 0x14, 5);
  r.w(ADC + RSQR3, 2);
  return r;
}

/** Power up, software trigger of the regular group. */
function start(r: Rig, extra = 0): void {
  r.w(ADC + CTLR2, ADON | EXTSEL_SW | extra);
  r.run(200);
  r.w(ADC + CTLR2, r.pk(ADC + CTLR2) | SWSTART);
}

describe('regular conversion (TRM 9.2)', () => {
  it('the result is round(V / VDD · 1023); the result comes (sampling + 12) ADCCLK cycles after the start, EOC 4 HCLK cycles later', () => {
    for (const v of [0, 0.5, 1.65, 3.3]) {
      const r = adc(v);
      start(r);
      const t0 = r.now();
      r.run(32);
      expect(r.pk(ADC + STATR) & EOC, `${v} V too early`).toBe(0);
      r.run(4);
      expect(r.pk(ADC + STATR) & EOC).toBe(EOC);
      expect(r.r(ADC + RDATAR)).toBe(code(v));
      expect(r.now() - t0).toBeGreaterThanOrEqual(28);
      expect(r.pk(ADC + STATR) & EOC).toBe(0); // a read of RDATAR clears EOC
    }
  });

  it('the sampling time of the channel (SMP, 3…241 cycles) and ADCPRE change the duration', () => {
    const r = adc(1);
    r.w(ADC + SAMPTR2, 7 << 6); // channel 2: 241 cycles
    start(r);
    r.run(505);
    expect(r.pk(ADC + STATR) & EOC).toBe(0); // 253 ADCCLK · 2 = 506 HCLK cycles and 4
    r.run(8);
    expect(r.pk(ADC + STATR) & EOC).toBe(EOC);
    const r2 = adc(1);
    r2.w(RCC + 4, (4 << 11)); // ADCPRE = 00100: /4
    start(r2);
    r2.run(60);
    expect(r2.pk(ADC + STATR) & EOC).toBe(0);
    r2.run(10);
    expect(r2.pk(ADC + STATR) & EOC).toBe(EOC);
  });

  it('VDD of the chip is the reference; left alignment puts the 10 bits at the top; the internal channels 8 (Vref 1.2 V) and 9 (Vcal)', () => {
    const r = adc(1.65, { vdd: 5 });
    start(r, ALIGN);
    r.run(40);
    expect(r.r(ADC + RDATAR)).toBe(code(1.65, 5) << 6);
    const r8 = adc(0);
    r8.w(ADC + RSQR3, 8);
    start(r8);
    r8.run(40);
    expect(r8.r(ADC + RDATAR)).toBe(code(1.2));
    const r9 = adc(0);
    r9.w(ADC + RSQR3, 9);
    r9.w(ADC + CTLR1, 2 << 25); // CALVOL = 3/4 AVDD
    start(r9);
    r9.run(40);
    expect(r9.r(ADC + RDATAR)).toBe(code(2.475));
  });

  it('a net without an analog source is read as 0 V or VDD from its logic level', () => {
    const r = makeRig({ components: [{ id: 'pu', type: 'pullup' }], nets: [{ id: 'a', pins: ['chip0.PC4', 'pu.a'] }] });
    r.w(RCC + 0x18, 1 << 9);
    r.w(ADC + RSQR3, 2);
    start(r);
    r.run(40);
    expect(r.r(ADC + RDATAR)).toBe(1023);
  });

  it('calibration: RSTCAL reads 0 at once, CAL lasts 29 ADCCLK cycles and leaves the code of Vcal in RDATAR; EOC is not set by them', () => {
    const r = adc(1);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW);
    r.run(200);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW | RSTCAL);
    expect(r.pk(ADC + CTLR2)).toBe(ADON | EXTSEL_SW);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW | CAL);
    r.run(56);
    expect(r.pk(ADC + CTLR2) & CAL).toBe(CAL);
    r.run(10);
    expect(r.pk(ADC + CTLR2) & CAL).toBe(0);
    expect(r.pk(ADC + STATR)).toBe(0);
    expect(r.r(ADC + RDATAR)).toBe(512);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW | SWSTART);
    r.run(40);
    expect(r.r(ADC + RDATAR)).toBe(code(1)); // a good calibration changes nothing in an ideal converter
  });

  it('a calibration with CALVOL = 00 (CTLR1 written without it) lowers every later result and warns; the next good one takes it back', () => {
    const r = adc(1.65);
    const convert = (): number => {
      r.w(ADC + CTLR2, ADON | EXTSEL_SW | SWSTART);
      r.run(40);
      return r.r(ADC + RDATAR);
    };
    const calibrate = (ctlr1: number): void => {
      r.w(ADC + CTLR1, ctlr1);
      r.w(ADC + CTLR2, ADON | EXTSEL_SW | RSTCAL);
      r.w(ADC + CTLR2, ADON | EXTSEL_SW | CAL);
      r.run(100);
    };
    r.w(ADC + CTLR2, ADON | EXTSEL_SW);
    r.run(50);
    calibrate(1 << 25);
    expect(r.m.warnings.records.some((w) => w.id === 'W-ADC')).toBe(false);
    calibrate(0);
    expect(r.m.warnings.records.some((w) => w.id === 'W-ADC')).toBe(true);
    expect(convert()).toBe(code(1.65) - 102); // 0.35 VDD instead of VDD / 4
    r.w(ADC + CTLR2, 0);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW);
    r.run(50);
    expect(convert()).toBe(code(1.65) - 102); // it survives ADON
    calibrate(2 << 25);
    expect(convert()).toBe(code(1.65));
  });

  it('continuous mode repeats the conversion; EOC and the interrupt (IRQ 29) follow flag ∧ EOCIE', () => {
    const r = adc(2);
    r.w(ADC + CTLR1, 1 << 5);
    start(r, CONT);
    r.run(40);
    expect(r.m.pfic.isPending(29)).toBe(true);
    r.r(ADC + RDATAR);
    r.run(60);
    expect(r.pk(ADC + STATR) & EOC).toBe(EOC); // the next conversion came
  });

  it('scan mode converts the whole sequence (RLEN + 1) and the DMA moves every result to memory (channel 1)', () => {
    const r = adc(1.65);
    r.w(ADC + RSQR1, 2 << 20); // 3 conversions
    r.w(ADC + RSQR3, 2 | (8 << 5) | (3 << 10)); // PC4, Vref, PD2 (3 V)
    r.w(ADC + CTLR1, SCAN);
    const DMA1 = 0x40020000;
    r.w(DMA1 + 0x10, ADC + RDATAR);
    r.w(DMA1 + 0x14, 0x20000000 + 0x300);
    r.w(DMA1 + 0x0c, 3);
    r.w(DMA1 + 0x08, 1 | (1 << 7) | (1 << 8) | (1 << 10)); // EN, MINC, PSIZE16, MSIZE16 (peripheral → memory)
    start(r, DMA);
    r.run(200);
    const m = r.m.bus;
    expect([m.peek(0x20000300, 2), m.peek(0x20000302, 2), m.peek(0x20000304, 2)]).toEqual([code(1.65), code(1.2), code(3)]);
    expect(r.pk(DMA1 + 0x00) & (2 << 0)).toBe(2); // TCIF1
  });

  it('the analog watchdog flags a result outside [WDLTR, WDHTR] (all regular channels or a single one)', () => {
    const r = adc(3);
    r.w(ADC + WDHTR, 600);
    r.w(ADC + WDLTR, 100);
    r.w(ADC + CTLR1, AWDEN);
    start(r);
    r.run(40);
    expect(r.pk(ADC + STATR) & AWD).toBe(AWD);
    const r2 = adc(1.65);
    r2.w(ADC + WDHTR, 600);
    r2.w(ADC + WDLTR, 100);
    r2.w(ADC + CTLR1, AWDEN);
    start(r2);
    r2.run(40);
    expect(r2.pk(ADC + STATR) & AWD).toBe(0);
    // every guarded conversion decides the flag anew
    r.w(ADC + WDHTR, 1023);
    r.w(ADC + CTLR2, r.pk(ADC + CTLR2) | SWSTART);
    r.run(40);
    expect(r.pk(ADC + STATR) & (AWD | EOC)).toBe(EOC);
  });

  it('EOC comes at the end of the sequence, a start in it is lost, a write to RSQR3 starts it anew', () => {
    const r = adc(1);
    r.w(ADC + RSQR1, 2 << 20);
    r.w(ADC + RSQR3, 2 | (2 << 5) | (3 << 10));
    r.w(ADC + CTLR1, SCAN | (1 << 25));
    start(r);
    r.run(50);
    expect(r.pk(ADC + STATR) & EOC).toBe(0);
    r.w(ADC + CTLR2, r.pk(ADC + CTLR2) | SWSTART); // lost
    expect(r.pk(ADC + CTLR2) & SWSTART).toBe(0);
    r.w(ADC + RSQR3, 3 | (3 << 5) | (2 << 10)); // three conversions from here: 2 · (28 · 3 + 2) + 4
    r.run(84);
    expect(r.pk(ADC + STATR) & EOC).toBe(0);
    r.run(12);
    expect(r.pk(ADC + STATR) & EOC).toBe(EOC);
    expect(r.r(ADC + RDATAR)).toBe(code(1));
    r.run(200);
    expect(r.pk(ADC + STATR) & EOC).toBe(0);
  });
});

describe('injected group (TRM 9.2.2)', () => {
  it('JSWSTART converts the injected sequence with the offsets IOFRx subtracted; JEOC at the end of the group', () => {
    const r = adc(1.65);
    r.w(ADC + ISQR, (3 << 20) | (0 << 0) | (1 << 5) | (2 << 10) | (3 << 15)); // JL = 3 (4 channels): 0, 1, 2 (PC4), 3 (PD2)
    r.w(ADC + IOFR1 + 8, 100); // offset of the third result
    r.w(ADC + CTLR2, ADON | JEXTSEL_SW);
    r.run(200);
    r.w(ADC + CTLR1, SCAN);
    r.w(ADC + CTLR2, r.pk(ADC + CTLR2) | JSWSTART);
    r.run(200);
    expect(r.pk(ADC + STATR) & JEOC).toBe(JEOC);
    expect(r.r(ADC + IDATAR1 + 8)).toBe(code(1.65) - 100);
    expect(r.r(ADC + IDATAR1 + 12)).toBe(code(3));
    expect(r.r(ADC + IDATAR1 + 0)).toBe(0); // PA2 (channel 0): not driven, floating → 0
  });
});

describe('an injected start in a regular conversion (TRM 9.2.4)', () => {
  it('aborts it; the regular conversion comes again after the group, and EOC is set with JEOC', () => {
    const r = adc(2);
    r.w(ADC + ISQR, 3 << 15); // PD2
    r.w(ADC + CTLR2, ADON | EXTSEL_SW | JEXTSEL_SW);
    r.run(50);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW | JEXTSEL_SW | SWSTART);
    r.run(20);
    r.w(ADC + CTLR2, ADON | EXTSEL_SW | JEXTSEL_SW | JSWSTART);
    r.run(40);
    expect(r.pk(ADC + STATR) & (EOC | JEOC)).toBe(EOC | JEOC);
    expect(r.pk(ADC + RDATAR)).toBe(0);
    expect(r.pk(ADC + IDATAR1)).toBe(code(3));
    r.run(30);
    expect(r.pk(ADC + RDATAR)).toBe(code(2));
  });
});

describe('triggers and the analog source (ZADANI.md §6.3, §6.6)', () => {
  it('TIM1 TRGO (update) starts the regular group with EXTSEL = 000 and EXTTRIG', () => {
    const r = adc(1);
    const TIM1 = 0x40012c00;
    r.w(TIM1 + 0x2c, 99);
    r.w(TIM1 + 0x04, 2 << 4); // MMS = update
    r.w(TIM1 + 0x14, 1);
    r.w(ADC + CTLR2, ADON | EXTTRIG);
    r.run(200);
    r.w(TIM1 + 0x00, 1);
    r.run(60);
    expect(r.pk(ADC + STATR) & EOC).toBe(0); // the first update is at 100 cycles
    r.run(100);
    expect(r.pk(ADC + STATR) & EOC).toBe(EOC);
    expect(r.r(ADC + RDATAR)).toBe(code(1));
  });

  it('a voltage set from the UI takes effect at the nearest batch boundary and is part of the journal; replaying the same journal gives the same results', () => {
    const run = (): number[] => {
      const r = adc(1);
      r.w(ADC + CTLR1, 0);
      r.w(ADC + CTLR2, ADON | EXTSEL_SW | CONT);
      r.run(300);
      r.w(ADC + CTLR2, r.pk(ADC + CTLR2) | SWSTART);
      const seen: number[] = [];
      for (let i = 0; i < 3; i++) {
        r.run(2000);
        seen.push(r.r(ADC + RDATAR));
        r.board.setAnalog('pot', 2 + i * 0.5);
      }
      r.run(2000);
      seen.push(r.r(ADC + RDATAR));
      expect(r.board.journal.filter((e) => e.kind === 'analog')).toHaveLength(3);
      return seen;
    };
    const a = run();
    expect(a).toEqual([code(1), code(2), code(2.5), code(3)]);
    expect(run()).toEqual(a);
  });
});

describe('snapshots', () => {
  it('a snapshot in the middle of a scan with DMA continues identically', () => {
    const mk = (): Rig => {
      const r = adc(2);
      r.w(ADC + RSQR1, 2 << 20);
      r.w(ADC + RSQR3, 2 | (8 << 5) | (3 << 10));
      r.w(ADC + CTLR1, SCAN);
      const DMA1 = 0x40020000;
      r.w(DMA1 + 0x10, ADC + RDATAR);
      r.w(DMA1 + 0x14, 0x20000000 + 0x300);
      r.w(DMA1 + 0x0c, 3);
      r.w(DMA1 + 0x08, 1 | (1 << 7) | (1 << 8) | (1 << 10) | (1 << 5));
      start(r, DMA | CONT);
      return r;
    };
    const a = mk();
    a.run(50);
    const snap = structuredClone(a.m.saveState());
    a.run(500);
    const b = mk();
    b.run(50);
    b.m.loadState(snap);
    b.run(500);
    expect(b.m.saveState().peripherals['adc']).toEqual(a.m.saveState().peripherals['adc']);
    expect(Array.from(b.m.bus.peekBytes(0x20000300, 6))).toEqual(Array.from(a.m.bus.peekBytes(0x20000300, 6)));
  });
});
