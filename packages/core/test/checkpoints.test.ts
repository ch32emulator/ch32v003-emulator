// M19: compact checkpoints with shared pages (ZADANI.md §7.1, §13): a restored checkpoint is the forward run bit by bit, whatever its age and
// however the list was thinned; the cost of a restore does not depend on the number of checkpoints; every way to write SRAM and flash is
// seen by the dirty flags (compared with full copies); dropped checkpoints give their pages back; the layout of the state.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CheckpointList, DEFAULT_SPACING, SLEEP_INTERVAL_NS } from '../src/board/reverse';
import { Machine } from '../src/machine';
import type { ChipImage } from '../src/machine';
import { PAGE_SIZE, PageStore, PagedMemory } from '../src/snapshot/pages';
import type { SnapshotContext } from '../src/snapshot/pages';
import { SESSION_FORMAT_VERSION, parseSession, sessionToText } from '../src/snapshot/session';
import { StateReader, StateWriter, applyState, describeState, schemaText } from '../src/snapshot/state';
import type { StateArchive, Stateful } from '../src/snapshot/state';
import { describeBoard } from './helpers/compare';
import { firmware } from './helpers/machine';
import { PING_NETS, multiBoard, ringChips, ringNets } from './helpers/multi';
import { makeRig } from './helpers/rig';

const MS = 1_000_000;
const PING = [
  { id: 'A', elf: 'uart_ping_a.elf' },
  { id: 'B', elf: 'uart_ping_b.elf' },
];

/** The description without the run state of the CPUs (a board that went back stands halted). */
const noState = (b: Board): Record<string, string> => Object.fromEntries(Object.entries(describeBoard(b)).map(([k, v]) => [k, k.endsWith(' cpu') ? v.replace(/"state":\d/, '') : v]));

/** Small deterministic generator (tests only). */
function rng(seed: number): (n: number) => number {
  let x = seed;
  return (n) => {
    x = (x * 48271) % 2147483647;
    return x % n;
  };
}

const storeOf = (b: Board): PageStore => (b as unknown as { snap: SnapshotContext }).snap.store;

describe('a restored checkpoint is the forward run', () => {
  for (const [name, mk, until] of [
    ['uart_ping', (reverse: object) => multiBoard(PING, PING_NETS, { reverse }).board, 12],
    ['uart_ring of 5 chips', (reverse: object) => multiBoard(ringChips(5), ringNets(5), { reverse }).board, 12],
  ] as const) {
    for (const small of [false, true]) {
      it(`${name}${small ? ', thinned out by a small budget' : ''}: checkpoints of every age, visited in a random order`, () => {
        const ref = mk({ intervalNs: MS });
        const states = new Map<number, Record<string, string>>();
        ref.runBatch();
        states.set(MS, noState(ref));
        for (let t = 2; t <= until; t++) {
          ref.runUntilTime(t * MS);
          states.set(t * MS, noState(ref));
        }
        const b = mk({ intervalNs: MS, ...(small ? { budgetBytes: 34_000 * ref.chips.length } : {}) });
        b.runUntilTime(until * MS);
        b.halt();
        const cuts = b.checkpointCuts().filter((c) => c.timeNs > 0);
        if (small) expect(cuts.length).toBeLessThan(until);
        else expect(cuts.length).toBe(until);
        const next = rng(7);
        for (let k = 0; k < 3 * cuts.length; k++) {
          const t = cuts[next(cuts.length)]!.timeNs;
          expect(b.seek(t).kind).toBe('stopped');
          const now = noState(b);
          const want = states.get(t)!;
          for (const key of Object.keys(want)) {
            // (a budget that dropped the beginning of the recording also dropped the histories before it)
            if (key.startsWith('net ') && b.timeline().startNs > 0) continue;
            expect(now[key], `${key} at ${t}`).toBe(want[key]);
          }
        }
      }, 120_000);
    }
  }

  it('going back over many edges of a pin does not drive anything (a timer that loads its state wrote into the histories until M19); a jump forward brings the edges back', () => {
    const b = new Board({ chips: [{ chipId: 'c', timing: { model: 'instruction' } }], reverse: true });
    b.loadElf('c', firmware('blink.elf'));
    b.runUntilTime(900 * MS);
    b.halt();
    const edges = (): number => b.nets.waveform(b.nets.pinNet(0, 'PD0'), 0, b.timeNs).length;
    const all = edges();
    expect(all).toBeGreaterThan(2);
    for (const t of [880, 60, 700, 240, 899, 1]) expect(b.seek(t * MS).kind).toBe('stopped');
    b.seek(900 * MS); // from a checkpoint near the end: nothing in between is replayed
    expect(edges()).toBe(all);
    b.seek(500 * MS);
    b.resume();
    b.runUntilTime(900 * MS);
    expect(edges()).toBe(all);
  }, 120_000);
});

describe('the cost of a restore', () => {
  it('does not depend on the number of checkpoints: the same pages are copied with 20 and with 2000 of them', () => {
    const copies = (checkpoints: number): number => {
      const b = new Board({ chips: [{ chipId: 'c', timing: { model: 'instruction' } }], batchNs: 1000, reverse: { intervalNs: 1000 } });
      b.loadElf('c', firmware('blink.elf'));
      b.runUntilTime(checkpoints * 1000);
      b.halt();
      expect(b.timeline().checkpoints).toBe(checkpoints + 1);
      const store = storeOf(b);
      let n = 0;
      const copyTo = store.copyTo.bind(store);
      store.copyTo = (slot, dst, at) => {
        n++;
        copyTo(slot, dst, at);
      };
      b.seek(10_000); // exactly a checkpoint: no replay
      return n;
    };
    const few = copies(20);
    const many = copies(2000);
    // the packed state and at most all of SRAM; the flash did not change
    const state = Math.ceil(new StateWriter().measure(new Machine()) / PAGE_SIZE) + 3;
    expect(few).toBeLessThanOrEqual(state + 2048 / PAGE_SIZE);
    expect(many).toBeLessThanOrEqual(state + 2048 / PAGE_SIZE);
  }, 120_000);
});

describe('dirty pages', () => {
  const FLASH = 0x40022000;
  const DMA = 0x40020000;
  const SRAM = 0x20000000;

  it('every way to write SRAM and flash, in a random order, against full copies of the memories', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const r = makeRig();
      const { m } = r;
      // (the chip alone: the test restores it behind the back of the board)
      const run = (cycles: number): void => void m.runUntil(m.cpu.cycles + cycles);
      const next = rng(seed * 7919);
      const ctx: SnapshotContext = { store: new PageStore(), writer: new StateWriter(), reader: new StateReader() };
      // a program for the fast path of the CPU: sb, sh and sw through x8 with a value in x9, then a jump to itself
      const noise = (): void => m.bus.writeRamDirect(0, Uint8Array.from({ length: 2048 }, () => next(256)));
      noise();
      const prog = new Uint8Array(Uint32Array.of(0x00940023, 0x00941123, 0x00942223, 0x0000006f).buffer);
      m.bus.writeFlashDirect(0x3f00, prog);
      m.bus.writeFlashDirect(0x3f20, new Uint8Array(Uint32Array.of(0x00942223, 0x00440067).buffer)); // sw x9, 4(x8); jr 4(x8)
      m.bus.writeFlashDirect(0x100, new Uint8Array(0x3300)); // something to erase
      m.bus.writeFlashDirect(0x3400, new Uint8Array(0x800).fill(0xff)); // an erased area for the programming
      r.w(0x40021014, 5); // DMA1EN | SRAMEN
      for (const k of [0x45670123, 0xcdef89ab]) r.w(FLASH + 4, k);
      for (const k of [0x45670123, 0xcdef89ab]) r.w(FLASH + 0x24, k);
      const ops: Array<[string, () => void]> = [
        ['cpu fast path', () => {
          m.cpu.pc = 0x3f00;
          m.cpu.regs[8] = SRAM + 4 * next(500);
          m.cpu.regs[9] = next(0x7fffffff);
          run(8);
        }],
        ['code written to SRAM and executed there (its entry is decoded again)', () => {
          m.cpu.pc = 0x3f20;
          m.cpu.regs[8] = SRAM + 4 * next(500);
          m.cpu.regs[9] = 0x6f; // j .
          run(8);
          expect(m.cpu.pc).toBe(m.cpu.regs[8]! + 4);
        }],
        ['bus', () => m.bus.write(SRAM + 2 * next(1023), 2, next(65536))],
        ['dma', () => {
          const ch = DMA + 8;
          r.w(ch, 0);
          r.w(ch + 8, SRAM + next(1000));
          r.w(ch + 12, SRAM + 1024 + next(900));
          r.w(ch + 4, 1 + next(100));
          r.w(ch, 0x4000 | 0x80 | 0x40 | 1); // MEM2MEM, MINC, PINC, EN
          run(400);
        }],
        ['debugger, SRAM', () => m.debug.writeMemory(SRAM + next(1900), Uint8Array.from({ length: 1 + next(100) }, () => next(256)))],
        ['debugger, flash', () => {
          m.debug.halt();
          m.debug.writeMemory(0x08000100 + next(0x3000), Uint8Array.from({ length: 1 + next(600) }, () => next(256)));
          m.debug.resume();
        }],
        ['journal', () => m.debug.applyJournal({ kind: 'flashWrite', addr: 0x200 + next(0x2000), bytes: Uint8Array.of(next(256)) })],
        ['flash page erase', () => {
          r.w(FLASH + 0x10, 1 << 17);
          r.w(FLASH + 0x14, 0x08000000 + 64 * (4 + next(200)));
          r.w(FLASH + 0x10, (1 << 17) | 0x40);
          run(80_000);
          r.w(FLASH + 0x10, 0);
        }],
        ['flash programming', () => {
          r.w(FLASH + 0x10, 1);
          m.bus.write(0x08003400 + 2 * next(0x400), 2, next(65535));
          run(80_000);
          r.w(FLASH + 0x10, 0);
        }],
        ['power cycle', () => {
          m.powerOn();
          noise();
          r.w(0x40021004, 0);
          r.w(0x40021014, 5);
          for (const k of [0x45670123, 0xcdef89ab]) r.w(FLASH + 4, k);
          for (const k of [0x45670123, 0xcdef89ab]) r.w(FLASH + 0x24, k);
        }],
      ];
      const shots: Array<{ image: ChipImage; ram: Uint8Array; flash: Uint8Array; after: string }> = [];
      const used = new Set<string>();
      const changedBy = new Set<string>();
      const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;
      for (let k = 0; k < 120; k++) {
        const [name, op] = ops[k < ops.length ? k : next(ops.length)]!;
        const before = [m.bus.ram8.slice(), m.bus.flash8.slice()] as const;
        op();
        used.add(name);
        if (!same(before[0], m.bus.ram8) || !same(before[1], m.bus.flash8)) changedBy.add(name);
        shots.push({ image: m.capture(ctx), ram: m.bus.ram8.slice(), flash: m.bus.flash8.slice(), after: name });
        // now and then go to an earlier snapshot and write on from there
        if (next(5) === 0) {
          const s = shots[next(shots.length)]!;
          m.restore(ctx, s.image);
          expect(same(m.bus.ram8, s.ram), `SRAM after "${s.after}", seed ${seed}`).toBe(true);
          expect(same(m.bus.flash8, s.flash), `flash after "${s.after}", seed ${seed}`).toBe(true);
        }
      }
      expect([...ops.map((o) => o[0])].filter((n) => !changedBy.has(n)), 'writes that changed nothing test nothing').toEqual([]);
      for (let k = 0; k < 60; k++) {
        const s = shots[next(shots.length)]!;
        m.restore(ctx, s.image);
        expect(same(m.bus.ram8, s.ram) && same(m.bus.flash8, s.flash), `"${s.after}", seed ${seed}`).toBe(true);
      }
      // every snapshot gives its pages back; what the chip still refers to stays
      for (const s of shots) s.image.release();
      const live = (2048 + 16384) / PAGE_SIZE + 24;
      expect(ctx.store.pages).toBeLessThanOrEqual(live);
    }
  }, 120_000);

  it('a restore drops the decoded instructions of the pages it changes and keeps the breakpoints', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const ctx: SnapshotContext = { store: new PageStore(), writer: new StateWriter(), reader: new StateReader() };
    m.bus.writeFlashDirect(0, new Uint8Array(Uint32Array.of(0x00100513, 0x0000006f).buffer)); // li a0, 1; j .
    const one = m.capture(ctx);
    m.bus.writeFlashDirect(0, new Uint8Array(Uint32Array.of(0x00200513, 0x0000006f).buffer)); // li a0, 2; j .
    m.runUntil(4);
    expect(m.cpu.regs[10]).toBe(2);
    m.cpu.addBreakpoint(4);
    m.restore(ctx, one);
    expect(m.runUntil(10).reason).toBe('halted');
    expect(m.cpu.regs[10]).toBe(1);
    expect(m.cpu.pc).toBe(4);
  });

  it('unchanged pages are shared, a page written with the same content too', () => {
    const store = new PageStore();
    const buf = new ArrayBuffer(4 * PAGE_SIZE);
    const mem = new PagedMemory(buf);
    const b = new Uint8Array(buf);
    const t1 = mem.capture(store);
    expect(store.pages).toBe(4);
    expect(mem.capture(store)).toBe(t1); // nothing written: the same table
    b[5] = 0;
    mem.markRange(5, 1);
    expect(mem.capture(store)).toBe(t1);
    b[PAGE_SIZE] = 9;
    mem.markRange(PAGE_SIZE, 1);
    const t2 = mem.capture(store);
    expect(store.pages).toBe(5);
    expect([...t2.slots].filter((s, i) => s === t1.slots[i]).length).toBe(3);
    for (let k = 0; k < 3; k++) t1.release();
    expect(store.pages).toBe(4); // only the page nobody else refers to came back
  });
});

describe('retention', () => {
  const list = (spacing = DEFAULT_SPACING): { l: CheckpointList<{ cut: { timeNs: number; index: number } }>; dropped: number[] } => {
    const dropped: number[] = [];
    return { l: new CheckpointList(spacing, (c) => dropped.push(c.cut.timeNs)), dropped };
  };
  const times = (l: CheckpointList<{ cut: { timeNs: number; index: number } }>): number[] => Array.from({ length: l.length }, (_, i) => l.at(i).cut.timeNs / MS);

  it('the default spacing is dense in the near past and sparser further back; every checkpoint is kept or released once', () => {
    const { l, dropped } = list();
    for (let t = 0; t <= 20_000; t++) l.push({ cut: { timeNs: t * MS, index: -1 } });
    const ts = times(l);
    const gap = (from: number, to: number): number => Math.max(...ts.slice(1).map((t, i) => (t > from && t <= to ? t - ts[i]! : 0)));
    expect(ts[0]).toBe(0);
    expect(gap(18_000, 20_000)).toBe(1);
    expect(gap(10_300, 17_000)).toBeLessThanOrEqual(8);
    expect(gap(0, 20_000)).toBeLessThanOrEqual(10);
    expect(l.length).toBeLessThan(5500);
    expect(l.length + dropped.length).toBe(20_001);
    expect(new Set(dropped).size).toBe(dropped.length);
  });

  it('thinning keeps the beginning and the newer half; the search finds the last one at or before a cut', () => {
    const { l } = list([{ ageNs: Infinity, intervalNs: MS }]);
    for (let t = 0; t < 16; t++) l.push({ cut: { timeNs: t * MS, index: -1 } });
    expect(l.thin()).toBe(true);
    expect(times(l)).toEqual([0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(l.at(l.indexAtOrBefore({ timeNs: 5.5 * MS, index: -1 })).cut.timeNs).toBe(4 * MS);
    expect(l.at(l.indexAtOrBefore({ timeNs: 6 * MS, index: -1 })).cut.timeNs).toBe(6 * MS);
    expect(l.at(l.indexAtOrBefore({ timeNs: 99 * MS, index: 3 })).cut.timeNs).toBe(15 * MS);
    l.dropOldest(100);
    expect(times(l)).toEqual([15]);
    expect(l.thin()).toBe(false);
  });

  it('a board that sleeps gets sparse checkpoints; a spacing set by the user is kept', () => {
    const asleep = multiBoard(PING, PING_NETS, { reverse: true }).board;
    asleep.runUntilTime(60 * MS); // both chips sleep from about 8.3 ms on
    const t = asleep.checkpointCuts().map((c) => c.timeNs);
    expect(t.filter((x) => x < 8 * MS).length).toBe(8);
    const late = t.filter((x) => x > 10 * MS);
    expect(Math.min(...late.slice(1).map((x, i) => x - late[i]!))).toBe(SLEEP_INTERVAL_NS);
    const fixed = multiBoard(PING, PING_NETS, { reverse: { intervalNs: 2 * MS } }).board;
    fixed.runUntilTime(60 * MS);
    expect(fixed.timeline().checkpoints).toBe(31);
  }, 60_000);

  it('the memory stays within the budget, also when the histories of the nets take most of it', () => {
    const b = new Board({ chips: [{ chipId: 'c', timing: { model: 'instruction' } }], components: [], nets: [], reverse: { intervalNs: MS, budgetBytes: 200_000 } });
    b.loadElf('c', firmware('tim1_pwm.elf'));
    for (let t = 1; t <= 300; t++) {
      b.runUntilTime(t * MS);
      expect(b.timeline().bytes).toBeLessThanOrEqual(200_000);
    }
    b.halt();
    expect(b.seek(b.timeline().startNs).kind).toBe('stopped');
  }, 120_000);

  it('a new future gives the pages of the old one back', () => {
    const b = multiBoard(PING, PING_NETS, { reverse: { intervalNs: MS } }).board;
    b.runUntilTime(2 * MS);
    const early = storeOf(b).pages;
    b.runUntilTime(9 * MS);
    expect(storeOf(b).pages).toBeGreaterThan(early);
    b.halt();
    b.seek(2 * MS);
    b.sendConsoleInput('A', 'x');
    expect(b.timeline().checkpoints).toBe(3);
    expect(storeOf(b).pages).toBeLessThanOrEqual(early + 30);
  }, 60_000);
});

describe('layout of the state', () => {
  class Sample implements Stateful {
    a = 1.5;
    t = Infinity;
    small = -3;
    on = true;
    bytes = new Uint8Array([1, 2, 255]);
    q: number[] = [7, -0.25];
    visitState(x: StateArchive): void {
      this.small = x.i8('small', this.small);
      this.a = x.num('a', this.a);
      this.t = x.num('t', this.t);
      this.on = x.bool('on', this.on);
      x.u8s('bytes', this.bytes);
      this.q = x.list('q', this.q);
    }
  }

  it('the readable form is generated from the layout and loads back, also through JSON', () => {
    const s = new Sample();
    expect(describeState(s)).toEqual({ small: -3, a: 1.5, t: Infinity, on: true, bytes: [1, 2, 255], q: [7, -0.25] });
    const t = new Sample();
    Object.assign(t, { a: 0, t: 0, small: 0, on: false, q: [] });
    t.bytes.fill(0);
    applyState(t, JSON.parse(JSON.stringify(describeState(s))));
    expect(describeState(t)).toEqual(describeState(s));
    expect(schemaText(new StateWriter().schema(s))).toBe('small:i8\na:f64\nt:f64\non:bool\nbytes:u8[3]\nq:f64[]');
  });

  it('a value that does not fit its field is an error, never a silent change', () => {
    const s = new Sample();
    s.small = 200;
    expect(() => describeState(s)).toThrow(/state field "small": 200 does not fit i8/);
  });

  it('two chips have the same layout, whatever they have done; a session of another layout or version is refused', () => {
    const b = multiBoard(PING, PING_NETS, { reverse: true }).board;
    const before = b.chips[0]!.stateLayout();
    b.runUntilTime(5 * MS);
    expect(b.chips[0]!.stateLayout()).toBe(before);
    expect(b.chips[1]!.stateLayout()).toBe(before);
    const s = parseSession(sessionToText(b.exportSession({ embedFirmware: true })));
    expect(SESSION_FORMAT_VERSION).toBeGreaterThanOrEqual(2);
    expect(() => parseSession(JSON.stringify({ ...s, formatVersion: 1 }))).toThrow(/format version 1 is not supported by this build/);
    expect(() => Board.fromSession({ ...s, chips: s.chips.map((c) => ({ ...c, stateLayout: '00' })) })).toThrow(/chip "A": the session holds the chip state in another layout/);
  }, 60_000);
});
