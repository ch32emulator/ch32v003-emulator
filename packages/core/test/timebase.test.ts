import { describe, expect, it } from 'vitest';
import { MAX_TIME_NS, TimeBase, TimeRangeError, scaleCyclesToNs } from '../src/time/timebase';
import { rng } from './helpers/randprog';

// Reference implementation in BigInt (test only, ZADANI.md §6.2).
const refScale = (d: bigint, f: bigint): bigint => (d * 1_000_000_000n) / f;

function refTimeOf(segs: ReadonlyArray<{ startCycle: number; startTimeNs: number; freqHz: number }>, c: number): bigint {
  let seg = segs[0]!;
  for (const s of segs) if (s.startCycle <= c) seg = s;
  return BigInt(seg.startTimeNs) + refScale(BigInt(c - seg.startCycle), BigInt(seg.freqHz));
}

describe('scaleCyclesToNs is exact', () => {
  it('matches BigInt for random cycles and frequencies, including huge cycle counts', () => {
    const r = rng(2024);
    const freqs = [1, 3, 7, 8_000_000, 24_000_000, 24_300_000, 47_999_999, 48_000_000, 48_000_001, 100_000_000, 999_999_937];
    for (let i = 0; i < 20000; i++) {
      const f = i % 3 === 0 ? freqs[r() % freqs.length]! : 1 + (r() % 100_000_000);
      // up to ~104 days at the given frequency
      const maxD = Math.floor((MAX_TIME_NS / 1e9) * f);
      const d = Math.floor((r() / 4294967296) * (r() % 4 === 0 ? maxD : Math.min(maxD, 1e12)));
      const want = refScale(BigInt(d), BigInt(f));
      if (want > BigInt(MAX_TIME_NS)) continue;
      expect(scaleCyclesToNs(d, f), `d=${d} f=${f}`).toBe(Number(want));
    }
  });

  it('throws a clear error when the range is exceeded', () => {
    const f = 48_000_000;
    const justTooMany = Math.ceil((MAX_TIME_NS / 1e9) * f) + 10;
    expect(() => scaleCyclesToNs(justTooMany, f)).toThrow(TimeRangeError);
    expect(() => scaleCyclesToNs(justTooMany, f)).toThrow(/2\^53/);
  });
});

describe('TimeBase', () => {
  it('property: timeOf(first(t)) ≥ t and timeOf(first(t) − 1) < t, vs BigInt reference, with frequency changes', () => {
    const r = rng(77);
    for (let round = 0; round < 60; round++) {
      const tb = new TimeBase(8_000_000);
      let c = 0;
      const nseg = 1 + (r() % 5);
      for (let k = 1; k < nseg; k++) {
        c += 1 + (r() % 5_000_000);
        tb.setFrequency(c, 1 + (r() % 100_000_000));
      }
      for (let i = 0; i < 300; i++) {
        const last = tb.current;
        const horizon = Math.min(MAX_TIME_NS - 1, last.startTimeNs + (r() % 3 === 0 ? 8e15 : 1e10) * (r() / 4294967296));
        const t = Math.max(0, Math.floor(horizon * (r() / 4294967296)));
        const first = tb.firstCycleAtOrAfter(t);
        expect(tb.timeOf(first), `round ${round} t=${t}`).toBeGreaterThanOrEqual(t);
        if (first > 0) expect(tb.timeOf(first - 1), `round ${round} t=${t}`).toBeLessThan(t);
        // timeOf against the BigInt reference
        const cc = Math.floor((r() / 4294967296) * (first + 1000));
        expect(BigInt(tb.timeOf(cc))).toBe(refTimeOf(tb.segments, cc));
      }
    }
  });

  it('near the upper limit: still exact; beyond it: a clear stop', () => {
    const f = 48_000_000;
    const tb = new TimeBase(f);
    const maxCycle = Math.floor((MAX_TIME_NS / 1e9) * f) - 5;
    for (const c of [maxCycle, maxCycle - 1, maxCycle - 1_000_003]) {
      expect(BigInt(tb.timeOf(c))).toBe(refTimeOf(tb.segments, c));
      const t = tb.timeOf(c);
      expect(tb.firstCycleAtOrAfter(t)).toBeLessThanOrEqual(c);
      expect(tb.timeOf(tb.firstCycleAtOrAfter(t))).toBeGreaterThanOrEqual(t);
    }
    expect(() => tb.timeOf(maxCycle + 100)).toThrow(TimeRangeError);
  });

  it('is monotonic and continuous across frequency changes', () => {
    const tb = new TimeBase(8_000_000);
    tb.setFrequency(1000, 24_000_000);
    tb.setFrequency(5000, 48_000_000);
    tb.setFrequency(9000, 24_300_000);
    let prev = -1;
    for (let c = 0; c < 20_000; c++) {
      const t = tb.timeOf(c);
      expect(t).toBeGreaterThanOrEqual(prev);
      prev = t;
    }
    // continuity: the segment start time equals timeOf of the previous segment evaluated at that cycle
    expect(tb.timeOf(1000)).toBe(125_000);
    expect(tb.timeOf(5000)).toBe(125_000 + Math.floor((4000 * 1e9) / 24e6));
  });

  it('HCLK 8 → 24 → 48 MHz (the SystemInit sequence): 8 MHz cycle = 125 ns, 48 MHz cycle ≈ 20.8 ns', () => {
    const tb = new TimeBase(8_000_000);
    expect(tb.timeOf(8)).toBe(1000);
    tb.setFrequency(8, 48_000_000);
    expect(tb.timeOf(8 + 48)).toBe(2000);
    expect(tb.firstCycleAtOrAfter(2000)).toBe(56);
    expect(tb.firstCycleAtOrAfter(1000)).toBe(8);
    expect(tb.firstCycleAtOrAfter(1001)).toBe(9);
  });

  it('a frequency change at the very start of a segment replaces it; the same frequency is a no-op', () => {
    const tb = new TimeBase(8_000_000);
    tb.setFrequency(0, 24_000_000);
    expect(tb.segments).toHaveLength(1);
    expect(tb.freqHz).toBe(24_000_000);
    tb.setFrequency(10, 24_000_000);
    expect(tb.segments).toHaveLength(1);
  });

  it('save/load round trip', () => {
    const a = new TimeBase(8_000_000);
    a.setFrequency(100, 48_000_000);
    const b = new TimeBase(1);
    b.loadState(JSON.parse(JSON.stringify(a.saveState())));
    expect(b.timeOf(12345)).toBe(a.timeOf(12345));
    expect(b.firstCycleAtOrAfter(555555)).toBe(a.firstCycleAtOrAfter(555555));
  });

  it('rejects invalid frequencies', () => {
    expect(() => new TimeBase(0)).toThrow();
    expect(() => new TimeBase(1.5)).toThrow();
  });

  it('trimBefore drops old segments but keeps conversions of recent cycles', () => {
    const tb = new TimeBase(8_000_000);
    tb.setFrequency(100, 24_000_000);
    tb.setFrequency(200, 48_000_000);
    const want = tb.timeOf(300);
    tb.trimBefore(250);
    expect(tb.segments).toHaveLength(1);
    expect(tb.timeOf(300)).toBe(want);
  });
});
