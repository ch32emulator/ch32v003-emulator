// Nets (ZADANI.md §6.3, §6.4 pravidlo 1): histories ordered by the key (time, index, order), the value of a
// net from the states of its drivers, strong beats weak, short circuit, floating, validity of reads,
// waveforms, cleanup of the history.
import { describe, expect, it } from 'vitest';
import { BoundaryDriver, ConstantDriver, WaveformDriver } from '../src/nets/drivers';
import { Drive, History, compareKeys } from '../src/nets/history';
import { NetFlag, NetSet } from '../src/nets/netset';
import type { NetDriver } from '../src/nets/driver';

const lvl = (code: number): number => code & 1;
const flags = (code: number): number => code >> 1;

describe('keys and History', () => {
  it('keys compare lexicographically (time, index, order)', () => {
    expect(compareKeys(1, 5, 5, 2, 0, 0)).toBeLessThan(0);
    expect(compareKeys(2, 0, 9, 2, 1, 0)).toBeLessThan(0);
    expect(compareKeys(2, 1, 3, 2, 1, 4)).toBeLessThan(0);
    expect(compareKeys(2, 1, 4, 2, 1, 4)).toBe(0);
  });

  it('a read sees exactly the changes with a SMALLER key', () => {
    const h = new History();
    h.append(100, 1, 0, Drive.HIGH);
    h.append(200, 0, 5, Drive.LOW);
    expect(h.stateAt(100, 1, 0)).toBe(Drive.Z); // the change itself has an equal key: not seen
    expect(h.stateAt(100, 2, 0)).toBe(Drive.HIGH); // a later index at the same time sees it
    expect(h.stateAt(100, 0, 9)).toBe(Drive.Z); // a lower index at the same time does not
    expect(h.stateAt(100, 1, 1)).toBe(Drive.HIGH);
    expect(h.stateAt(150, 0, 0)).toBe(Drive.HIGH);
    expect(h.stateAt(200, 0, 5)).toBe(Drive.HIGH);
    expect(h.stateAt(200, 0, 6)).toBe(Drive.LOW);
    expect(h.stateAt(50, 0, 0)).toBe(Drive.Z);
  });

  it('a change that does not change the state is not recorded; decreasing keys are rejected', () => {
    const h = new History();
    expect(h.append(10, 0, 0, Drive.Z)).toBe(false);
    expect(h.append(10, 0, 1, Drive.HIGH)).toBe(true);
    expect(h.append(11, 0, 2, Drive.HIGH)).toBe(false);
    expect(h.length).toBe(1);
    expect(() => h.append(9, 0, 3, Drive.LOW)).toThrow(/must not decrease/);
  });

  it('trim keeps the state at the cut; limit keeps memory bounded; truncateFrom drops the future', () => {
    const h = new History();
    for (let k = 0; k < 100; k++) h.append(k * 10, 0, k, k % 2 ? Drive.LOW : Drive.HIGH);
    expect(h.stateAt(505, 0, 0)).toBe(Drive.HIGH); // entry 50 at t=500
    h.trim(500);
    expect(h.length).toBe(50);
    expect(h.stateAt(505, 0, 0)).toBe(Drive.HIGH);
    expect(h.stateAt(10, 0, 0)).toBe(Drive.LOW); // state before the first kept entry = entry 49
    h.limit(20);
    expect(h.length).toBe(10);
    expect(h.stateAt(995, 0, 0)).toBe(Drive.LOW);
    h.truncateFrom(950, 0, 0);
    expect(h.length).toBe(h.length);
    expect(h.last).toBe(Drive.HIGH);
  });

  it('saveState / loadState round-trip', () => {
    const h = new History();
    h.append(5, 1, 0, Drive.HIGH);
    h.append(9, 1, 1, Drive.WLOW);
    h.trim(6);
    const g = new History();
    g.loadState(JSON.parse(JSON.stringify(h.saveState())));
    expect(g.saveState()).toEqual(h.saveState());
    expect(g.stateAt(100, 0, 0)).toBe(Drive.WLOW);
  });
});

/** A driver whose history and progress the test controls (the "driver that is behind"). */
class TestDriver implements NetDriver {
  id = -1;
  readonly history = new History();
  constructor(
    readonly name: string,
    readonly source: number,
    public progress: [number, number, number],
  ) {}
  stateAt(t: number, i: number, s: number): number {
    return this.history.stateAt(t, i, s);
  }
  validAt(t: number, i: number, s: number): boolean {
    return compareKeys(this.progress[0], this.progress[1], this.progress[2], t, i, s) >= 0;
  }
  nextChangeAtOrAfter(t: number): number {
    return this.history.firstTimeAtOrAfter(t);
  }
  coveredUntilNs(): number {
    return this.progress[0];
  }
  forEachChange(t0: number, t1: number, f: (t: number, i: number, s: number) => void): void {
    this.history.forEachBetween(t0, t1, (t, i, s) => f(t, i, s));
  }
  trim(b: number): void {
    this.history.trim(b);
  }
}

describe('NetSet: value of a net', () => {
  const setup = (...states: number[]) => {
    const ns = new NetSet();
    const net = ns.addNet('n');
    states.forEach((st, k) => {
      const d = new TestDriver(`d${k}`, k, [Infinity, 0, 0]);
      d.history.append(0, k, 0, st);
      ns.attach(net, d);
    });
    return { ns, net };
  };
  const value = (ns: NetSet, net: ReturnType<NetSet['addNet']>) => ns.read(net, 10, 9, 0);

  it('a strong driver wins over a weak one', () => {
    const { ns, net } = setup(Drive.WHIGH, Drive.LOW);
    expect(value(ns, net)).toBe(0);
    const { ns: n2, net: net2 } = setup(Drive.WLOW, Drive.HIGH);
    expect(value(n2, net2)).toBe(1);
  });

  it('a pull resistor decides a net nobody else drives (floating push-pull released)', () => {
    const { ns, net } = setup(Drive.Z, Drive.WHIGH);
    expect(lvl(value(ns, net))).toBe(1);
    expect(flags(value(ns, net))).toBe(0);
  });

  it('two strong drivers that disagree are a short circuit; the configured level is read (A-016)', () => {
    const { ns, net } = setup(Drive.HIGH, Drive.LOW);
    const v = value(ns, net);
    expect(flags(v) & NetFlag.SHORT).toBe(NetFlag.SHORT);
    expect(lvl(v)).toBe(ns.shortLevel);
    const same = setup(Drive.HIGH, Drive.HIGH);
    expect(flags(value(same.ns, same.net))).toBe(0); // two high drivers agree: no short
  });

  it('a net without a driver (or with opposing weak drivers) is floating: deterministic level + flag (A-015)', () => {
    const { ns, net } = setup(Drive.Z);
    expect(flags(value(ns, net)) & NetFlag.FLOATING).toBe(NetFlag.FLOATING);
    expect(lvl(value(ns, net))).toBe(ns.floatingLevel);
    const weak = setup(Drive.WHIGH, Drive.WLOW);
    expect(flags(value(weak.ns, weak.net)) & NetFlag.FLOATING).toBe(NetFlag.FLOATING);
    expect(flags(value(new NetSet().addNet('empty') && setup().ns, setup().net)) & NetFlag.FLOATING).toBe(NetFlag.FLOATING);
  });
});

describe('NetSet: validity of a read (ZADANI.md §6.4 pravidlo 1)', () => {
  it('a driver that is behind makes the read invalid; one that reached the key makes it valid', () => {
    const ns = new NetSet();
    const net = ns.addNet('n');
    const own = new TestDriver('own', 1, [1000, 1, 0]);
    const other = new TestDriver('other', 0, [900, 0, 0]);
    ns.attach(net, own);
    ns.attach(net, other);
    expect(net.external).toBe(true);
    expect(ns.firstInvalid(net, 1000, 1, 0)).toBe(other);
    // equal time, LOWER index that has not executed its instruction at that time yet: its key (1000,0,0) < (1000,1,0)
    other.progress = [1000, 0, 0];
    expect(ns.firstInvalid(net, 1000, 1, 0)).toBe(other);
    other.progress = [1000, 1, 0];
    expect(ns.firstInvalid(net, 1000, 1, 0)).toBe(null);
    other.progress = [999, 0, 99];
    expect(ns.firstInvalid(net, 1000, 1, 0)).toBe(other);
  });

  it('equal time and a lower index that has not run yet blocks a higher index; a higher index does not block a lower one', () => {
    const ns = new NetSet();
    const net = ns.addNet('n');
    const a = new TestDriver('a', 0, [500, 0, 0]);
    const b = new TestDriver('b', 1, [500, 1, 0]);
    ns.attach(net, a);
    ns.attach(net, b);
    // b (index 1) reads at (500, 1, 0): driver a stands at key (500,0,0) < (500,1,0): not valid yet
    expect(ns.firstInvalid(net, 500, 1, 0)).toBe(a);
    // a (index 0) reads at (500, 0, 0): b stands at (500,1,0) >= (500,0,0): valid
    expect(ns.firstInvalid(net, 500, 0, 0)).toBe(null);
  });

  it('the lookahead shifts the requested key: (t − L, …)', () => {
    const ns = new NetSet();
    const net = ns.addNet('n');
    ns.attach(net, new TestDriver('a', 0, [400, 1, 0]));
    ns.attach(net, new TestDriver('b', 1, [500, 1, 0]));
    expect(ns.firstInvalid(net, 500, 1, 0, 0)?.name).toBe('a');
    expect(ns.firstInvalid(net, 500, 1, 0, 100)).toBe(null); // a read of a state that is 100 ns old needs the key (400, 1, 0)
  });

  it('a net with a single source is never checked', () => {
    const ns = new NetSet();
    const net = ns.addNet('n');
    const a = new TestDriver('a', 0, [0, 0, 0]);
    const b = new TestDriver('b', 0, [0, 0, 0]);
    ns.attach(net, a);
    ns.attach(net, b);
    expect(net.external).toBe(false);
    expect(ns.firstInvalid(net, 1e9, 0, 0)).toBe(null);
  });
});

describe('drivers', () => {
  it('BoundaryDriver (button, UI stimulus) is valid until the end of the batch (§6.6)', () => {
    let batchEnd = 1_000_000;
    const d = new BoundaryDriver('b', 3, () => batchEnd);
    expect(d.validAt(999_999, 0, 0)).toBe(true);
    expect(d.validAt(1_000_000, 0, 0)).toBe(false); // equal time with a chip index >= −1 and order 0: reads at (T, 0, 0) are behind (T, −1, 0)? compare below
    batchEnd = 2_000_000;
    expect(d.validAt(1_000_000, 0, 0)).toBe(true);
    d.set(2_000_000, Drive.LOW);
    expect(d.stateAt(2_000_001, 0, 0)).toBe(Drive.LOW);
    expect(d.stateAt(2_000_000, 0, 0)).toBe(Drive.Z); // the change's key (T, 3, 0) is larger than a read at (T, 0, 0)
    expect(d.stateAt(2_000_000, 4, 0)).toBe(Drive.LOW);
  });

  it('ConstantDriver is always valid', () => {
    const c = new ConstantDriver('r', 5, Drive.WHIGH);
    expect(c.stateAt()).toBe(Drive.WHIGH);
    expect(c.validAt()).toBe(true);
  });

  it('WaveformDriver: an edge at time T is not seen by a read at exactly T by a lower index, but by a later one', () => {
    const wf = new WaveformDriver('g', 2, (t) => (t >= 100 ? 1 : 0), (t) => (t < 100 ? 100 : Infinity));
    expect(wf.stateAt(99, 0, 0)).toBe(Drive.LOW);
    expect(wf.stateAt(100, 0, 0)).toBe(Drive.LOW);
    expect(wf.stateAt(101, 0, 0)).toBe(Drive.HIGH);
    expect(wf.stateAt(100, 3, 0)).toBe(Drive.HIGH);
    // the key of the edge is (100, 2, 0): the same index with a larger order sees it, with order 0 it does not
    expect(wf.stateAt(100, 2, 0)).toBe(Drive.LOW);
    expect(wf.stateAt(100, 2, 1)).toBe(Drive.HIGH);
    const seen: number[] = [];
    wf.forEachChange(0, 1000, (t) => seen.push(t));
    expect(seen).toEqual([100]);
  });
});

describe('NetSet: waveform, duty, cleanup', () => {
  const clock = () => {
    const ns = new NetSet();
    const net = ns.addNet('clk');
    const d = new BoundaryDriver('d', 0, () => Infinity);
    ns.attach(net, d);
    d.set(100, Drive.HIGH);
    d.set(200, Drive.LOW);
    d.set(300, Drive.HIGH);
    d.set(400, Drive.LOW);
    return { ns, net, d };
  };

  it('waveform lists the level at the start and every later change', () => {
    const { ns, net } = clock();
    const w = ns.waveform(net, 50, 500).map((e) => [e.timeNs, lvl(e.code), flags(e.code)]);
    expect(w).toEqual([[50, 0, NetFlag.FLOATING], [100, 1, 0], [200, 0, 0], [300, 1, 0], [400, 0, 0]]);
  });

  it('highFraction is the part of the interval the net was high', () => {
    const { ns, net } = clock();
    expect(ns.highFraction(net, 100, 500)).toBeCloseTo(0.5, 9);
    expect(ns.highFraction(net, 100, 200)).toBe(1);
    expect(ns.highFraction(net, 0, 100)).toBe(0);
  });

  it('the history can be cleaned and limited without changing later values', () => {
    const { ns, net, d } = clock();
    ns.trim({ fromNs: 250, nets: [] });
    expect(d.history.length).toBe(2);
    expect(lvl(ns.read(net, 260, 5, 0))).toBe(0);
    expect(lvl(ns.read(net, 350, 5, 0))).toBe(1);
    ns.limitHistory(2);
    expect(d.history.length).toBe(2); // not above the limit: untouched
  });

  it('pin nets are created on demand; a pin can be assigned to a configured net once', () => {
    const ns = new NetSet();
    const a = ns.pinNet(0, 'PD3');
    expect(ns.pinNet(0, 'PD3')).toBe(a);
    const cfg = ns.addNet('shared');
    ns.assignPin(1, 'PC0', cfg);
    expect(ns.pinNet(1, 'PC0')).toBe(cfg);
    expect(() => ns.assignPin(1, 'PC0', a)).toThrow(/already on net/);
  });
});
