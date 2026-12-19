// Calibrated timing model: instruction fetch (prefetcher, redirects, region, ACTLR) and
// data-access wait states by region (ZADANI.md §5.11.1 bod 2, 4; §5.11.2 published values).
import { describe, expect, it } from 'vitest';
import { StopReason } from '../src/cpu/cpu';
import { Op } from '../src/cpu/ops';
import { Machine } from '../src/machine';
import { CalibratedTimingModel, defaultTimingTable, validateTimingTable } from '../src/timing';
import { addi, ebreak, encode, halvesToBytes, li, lw, sw, wordsToBytes } from './helpers/asm';
import { randomProgram } from './helpers/randprog';
import { CHIP, loadWords, makeRig } from './helpers/harness';

const table = defaultTimingTable();
const val = (id: string) => table.params.find((p) => p.id === id)!.value;

/** Machine with the calibrated model, HCLK 48 MHz configuration of FLASH (ACTLR = 1). */
function m48(latency = 1): Machine {
  const m = new Machine({ timing: { model: 'calibrated' } });
  m.bus.write(0x40022000, 4, latency); // FLASH->ACTLR
  m.cpu.cycles = 0;
  return m;
}

/** Cycle at which the ebreak at the end of `words` would start (= end of the preceding code). */
function runToHalt(m: Machine, words: number[]): number {
  m.bus.writeFlashDirect(0, wordsToBytes(words));
  m.cpu.reset();
  m.cpu.cycles = 0;
  m.cpu.runUntil(1e6);
  return m.cpu.cycles;
}

// A "slow" prefix keeps the prefetch buffer full when the series starts: 8 × c.lw a1, 0(a5) from SRAM (2 cycles each, half a word each), as the case
// FETCH.AFTERSLOW of the calibration (a load from flash would hold the flash and keep the prefetcher out, Q1).
const C_LW_PAIR = 0x438c438c; // c.lw a1, 0(a5) twice
const slowPrefix = [...li(15, 0x2000_0100), C_LW_PAIR, C_LW_PAIR, C_LW_PAIR, C_LW_PAIR];

describe('published values (ZADANI.md §5.11.2, CaiB) at 48 MHz from flash (ACTLR = 1)', () => {
  const series = (n: number) => runToHalt(m48(), [...slowPrefix, ...Array.from({ length: n }, () => addi(10, 10, 1)), ebreak()]);
  const base = () => runToHalt(m48(), [...slowPrefix, ebreak()]);

  it('uncompressed ALU instructions in series: 5 take 8 cycles and 9 take 16 cycles', () => {
    const b = base();
    expect(series(5) - b).toBe(8);
    expect(series(9) - b).toBe(16);
  });

  it('compressed ALU instructions in series take 1 cycle each', () => {
    const run = (n: number) => {
      const m = m48();
      m.bus.writeFlashDirect(0, wordsToBytes(slowPrefix));
      const at = slowPrefix.length * 4;
      const halves = [...Array.from({ length: n }, () => 0x0505 /* c.addi a0, 1 */), ...(n % 2 ? [0x0001] : []), 0x9002 /* c.ebreak */];
      m.bus.writeFlashDirect(at, halvesToBytes(halves));
      m.cpu.reset();
      m.cpu.cycles = 0;
      m.cpu.runUntil(1e6);
      return m.cpu.cycles;
    };
    const diff = (n: number) => run(n + 8) - run(n);
    // every compressed ALU instruction is one cycle, in series (steady state: two per fetched word)
    expect(diff(4)).toBe(8);
    expect(diff(16)).toBe(8);
  });

  it('alignment: a series of 32-bit instructions on 4k + 2 costs the same per instruction in steady state', () => {
    const run = (n: number) => {
      const m = m48();
      m.bus.writeFlashDirect(0, wordsToBytes(slowPrefix));
      const at = slowPrefix.length * 4;
      m.bus.writeFlashDirect(at, halvesToBytes([0x0001])); // c.nop shifts the series to 4k + 2
      m.bus.writeFlashDirect(at + 2, wordsToBytes([...Array.from({ length: n }, () => addi(10, 10, 1)), ebreak()]));
      m.cpu.reset();
      m.cpu.cycles = 0;
      m.cpu.runUntil(1e6);
      return m.cpu.cycles;
    };
    expect(run(17) - run(9)).toBe(16);
  });
});

describe('fetch model structure', () => {
  it('latency 0 (≤ 24 MHz): one word per cycle; changing ACTLR changes the speed of the same code', () => {
    const prog = [...slowPrefix, ...Array.from({ length: 40 }, () => addi(10, 10, 1)), ebreak()];
    const l0 = runToHalt(m48(0), prog);
    const l1 = runToHalt(m48(1), prog);
    expect(l1 - l0).toBeGreaterThanOrEqual(35); // about one extra cycle per instruction
  });

  it('a taken branch restarts the stream: loop iteration costs exec + flush + one word time', () => {
    const wordCycles = val('fetch.flash.word.l1');
    const loopCost = (iterations: number) =>
      runToHalt(m48(), [addi(10, 0, iterations), addi(11, 11, 1), addi(10, 10, -1), encode(Op.BNE, 0, 10, 0, -8), ebreak()]);
    const per = (loopCost(30) - loopCost(10)) / 20;
    const exec = 2 * val('exec.alu.c32') + val('exec.branch.t.c32') + val('ctrl.flush');
    // two ALU words + the branch word are fetched sequentially from the new stream: at least `exec`, at least 3 words
    expect(per).toBeGreaterThanOrEqual(exec);
    expect(per).toBeGreaterThanOrEqual(3 * wordCycles);
    expect(per).toBeLessThan(exec + 4 * wordCycles);
  });

  it('SRAM code is fetched at the SRAM word time, independent of ACTLR', () => {
    const run = (latency: number) => {
      const m = m48(latency);
      m.bus.writeRamDirect(0, wordsToBytes([...Array.from({ length: 30 }, () => addi(10, 10, 1)), ebreak()]));
      m.cpu.reset();
      m.cpu.pc = 0x2000_0000;
      m.cpu.cycles = 0;
      m.cpu.runUntil(1e6);
      return m.cpu.cycles;
    };
    expect(run(0)).toBe(run(1));
    expect(run(1)).toBeLessThan(30 * val('fetch.flash.word.l1'));
  });

  it('save/load of the fetch state: continuing from a snapshot gives the same cycle count', () => {
    const m = m48();
    m.bus.writeFlashDirect(0, wordsToBytes([...slowPrefix, ...Array.from({ length: 50 }, () => addi(10, 10, 1)), ebreak()]));
    m.cpu.reset();
    m.cpu.cycles = 0;
    m.cpu.runUntil(60);
    const snap = m.saveState();
    m.cpu.runUntil(1e6);
    const m2 = new Machine({ timing: { model: 'calibrated' } });
    m2.loadState(snap);
    m2.cpu.runUntil(1e6);
    expect(m2.saveState()).toEqual(m.saveState());
  });
});

describe('data-access wait states by region', () => {
  // Fetch word times are zeroed so that no fetch stall can hide the extra data cycles: the difference
  // between a program with the access and the same program with a register-only instruction is exactly
  // the data-access cost of the table.
  const noFetch = (): CalibratedTimingModel => {
    const t = JSON.parse(JSON.stringify(table));
    for (const p of t.params) if (p.id.startsWith('fetch.flash.word') || p.id === 'fetch.sram.word') p.value = 0;
    return new CalibratedTimingModel(validateTimingTable(t), CHIP.memory);
  };
  const cyc = (insns: number[], latency = 1): number => {
    const m = new Machine({ timing: { model: 'instruction' } });
    // swap in the calibrated model without fetch costs (same Cpu, same bus)
    m.cpu.setTimingModel(noFetch());
    m.cpu.getTimingModel().setFlashLatency(latency);
    m.bus.writeFlashDirect(0, wordsToBytes([...insns, ebreak()]));
    m.cpu.reset();
    m.cpu.cycles = 0;
    m.cpu.runUntil(1e6);
    return m.cpu.cycles;
  };
  const nop = addi(0, 0, 0);

  it('SRAM load and store', () => {
    const base = li(14, 0x2000_0100);
    expect(cyc([...base, lw(10, 14, 0)]) - cyc([...base, nop])).toBe(val('data.sram.load'));
    expect(cyc([...base, sw(10, 14, 0)]) - cyc([...base, nop])).toBe(val('data.sram.store'));
  });
  it('flash load depends on ACTLR.LATENCY; both aliases', () => {
    for (const latency of [0, 1]) {
      for (const addr of [0x0800_0100, 0x0000_0100]) {
        const base = li(14, addr);
        // code in flash reads the flash: the access holds the flash (Q1), which shows only when the prefetcher needs a word meanwhile (none here)
        expect(cyc([...base, lw(10, 14, 0)], latency) - cyc([...base, nop], latency)).toBe(val(`data.flash.load.l${latency}`));
      }
    }
  });
  it('APB, AHB, core (SysTick) and debug module accesses', () => {
    const check = (addr: number, off: number, load: string, store: string) => {
      const base = li(14, addr);
      expect(cyc([...base, lw(10, 14, off)]) - cyc([...base, nop]), `${load}`).toBe(val(load));
      expect(cyc([...base, sw(10, 14, off)]) - cyc([...base, nop]), `${store}`).toBe(val(store));
    };
    check(0x4001_1400, 8, 'data.apb.load', 'data.apb.store'); // GPIOD (not implemented yet: unmapped, region still APB)
    check(0x4002_1000, 0x14, 'data.ahb.load', 'data.ahb.store'); // RCC
    check(0xe000_f000, 8, 'data.core.load', 'data.core.store'); // SysTick
    check(0xe000_00f0, 4, 'data.debug.load', 'data.debug.store'); // DMDATA0
  });
});

describe('batch independence: the result does not depend on how the run is divided into limits', () => {
  it('stepping with limits of 1…9 cycles gives exactly the state of one long run (stalls at a limit do not change timing)', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const prog = randomProgram(seed * 991, 120);
      const mk = () => {
        const rig = makeRig({ timing: 'calibrated', haltOnEbreak: true });
        loadWords(rig.bus, 0, prog);
        rig.cpu.reset();
        return rig;
      };
      const whole = mk();
      whole.cpu.runUntil(1e7);
      for (const step of [1, 2, 3, 5, 9]) {
        const r = mk();
        let guard = 0;
        for (let limit = step; ; limit += step) {
          const why = r.cpu.runUntil(limit);
          if (why === StopReason.HALTED) break;
          if (++guard > 1e6) throw new Error('did not halt');
        }
        expect(r.cpu.saveState(), `seed ${seed} step ${step}`).toEqual(whole.cpu.saveState());
        expect(r.cpu.getTimingModel().saveState(), `seed ${seed} step ${step}`).toEqual(whole.cpu.getTimingModel().saveState());
      }
    }
  });

  it('a stalled instruction reports when it will start, and nothing of it has happened yet', () => {
    const rig = makeRig({ timing: 'calibrated', haltOnEbreak: true });
    loadWords(rig.bus, 0, [addi(10, 0, 1), addi(10, 10, 1), addi(10, 10, 1), ebreak()]);
    rig.cpu.reset();
    const w = val('fetch.flash.word.l0');
    // the very first word arrives one word time after the start: the first instruction starts at `w`
    const r = rig.cpu.runUntil(w);
    if (w > 0) {
      expect(r).toBe(StopReason.LIMIT);
      expect(rig.cpu.regs[10]).toBe(0);
      expect(rig.cpu.pc).toBe(0);
      expect(rig.cpu.stallStart).toBeGreaterThanOrEqual(w);
    }
  });
});

describe('instruction model has no fetch or data cost (reference)', () => {
  it('one cycle per instruction regardless of region and ACTLR', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    m.bus.writeFlashDirect(0, wordsToBytes([...li(14, 0x4001_1400), lw(10, 14, 8), sw(10, 14, 0x10), ebreak()]));
    m.cpu.runUntil(1e6);
    expect(m.cpu.cycles).toBe(4); // lui, addi, lw, sw
  });
  it('CalibratedTimingModel rejects a depth outside 1..4', () => {
    const t = JSON.parse(JSON.stringify(table));
    t.params.find((p: { id: string }) => p.id === 'fetch.depth').value = 5;
    expect(() => new CalibratedTimingModel(t, CHIP.memory)).toThrow(/depth/);
  });
});
