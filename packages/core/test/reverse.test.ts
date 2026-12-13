// M15: reverse debugging of the whole board (ZADANI.md §7.1, §7.4, §13): N reverse steps and N steps give the identical state of
// all chips, components and net histories; reverse continue stops at the last hit of a breakpoint, of any chip; inputs of the
// journal are applied on the way (a past with inputs); an input in the past starts another future (§7.3).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { CpuState, HaltReason } from '../src/cpu/cpu';
import { utf8Decode } from '../src/util/utf8';
import { describeBoard } from './helpers/compare';
import { firmware } from './helpers/machine';
import { PING_NETS, multiBoard } from './helpers/multi';

const MS = 1_000_000;

type Described = Record<string, string>;
const same = (a: Described, b: Described): string | null => {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === b[k]) continue;
    const x = a[k] ?? '';
    const y = b[k] ?? '';
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    return `${k} differs at char ${i}:\n  now      ...${x.slice(Math.max(0, i - 60), i + 100)}\n  expected ...${y.slice(Math.max(0, i - 60), i + 100)}`;
  }
  return null;
};

/** The description without the run state of the CPUs: a chip held from an earlier stop stays halted when the board goes back. */
const noState = (d: Described): Described => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, k.endsWith(' cpu') ? v.replace(/"state":\d/, '"state":_') : v]));

const PING = [
  { id: 'A', elf: 'uart_ping_a.elf' },
  { id: 'B', elf: 'uart_ping_b.elf' },
];

function pingBoard(scheduler: 'causal' | 'lockstep' = 'causal', intervalNs = 1 * MS): Board {
  return multiBoard(PING, PING_NETS, { scheduler, reverse: { intervalNs } }).board;
}

describe('reverse-stepi and stepi are inverse', () => {
  for (const [name, mk] of [
    ['uart_ping (2 chips)', () => pingBoard()],
    ['uart_ping (2 chips, lockstep)', () => pingBoard('lockstep')],
  ] as const) {
    it(`${name}: N × reverse step, then N × step, give the state of the forward run`, () => {
      const b = mk();
      b.runUntilTime(3 * MS + 123_456);
      b.halt();
      const N = 40;
      const states: Described[] = [];
      const cuts: Array<[number, number]> = [];
      for (let k = 0; k < N; k++) {
        const r = b.step('A');
        expect(r.reason).toBe('halted');
        states.push(describeBoard(b));
        cuts.push([b.currentCut.timeNs, b.currentCut.index]);
      }
      // back: every reverse step lands on the state the forward step left (the first state also had the other chip halted)
      for (let k = N - 2; k >= 0; k--) {
        const r = b.reverseStep('A');
        expect(r.kind, `reverse step ${N - 1 - k}`).toBe('stopped');
        expect([b.currentCut.timeNs, b.currentCut.index], `cut after reverse step ${N - 1 - k}`).toEqual(cuts[k]);
        expect(same(describeBoard(b), states[k]!), `state after reverse step ${N - 1 - k}`).toBeNull();
      }
      // forward again: identical to the first pass (net histories included, they are part of the description)
      for (let k = 1; k < N; k++) {
        b.step('A');
        expect(same(describeBoard(b), states[k]!), `state after step ${k}`).toBeNull();
      }
    }, 120_000);
  }

  it('the chip that steps back need not be the chip that stopped: the board goes to the cut before its last step', () => {
    const b = pingBoard();
    b.runUntilTime(2 * MS);
    b.halt();
    for (let k = 0; k < 30; k++) b.step('A');
    const cut = b.currentCut;
    const r = b.reverseStep('B');
    expect(r.kind).toBe('stopped');
    if (r.kind !== 'stopped') return;
    expect(r.chipId).toBe('B');
    const back = b.currentCut;
    expect(back.index).toBe(1);
    expect(back.timeNs).toBeLessThan(cut.timeNs + 1);
    // the chip A stands in the same cut: it has not executed what starts at or after it. A chip whose next instruction waits for its fetch
    // keeps the time of the previous one (`Cpu.stallStart`): then that instruction starts at or after the cut.
    const cpuA = b.chips[0]!.cpu;
    if (b.chip('A').timeNs < back.timeNs) expect(cpuA.stallStart).toBeGreaterThan(cpuA.cycles);
    else expect(b.chip('A').timeNs).toBeGreaterThanOrEqual(back.timeNs);
    expect(b.chip('A').timeNs).toBeLessThan(back.timeNs + 2000);
    // and a step of B goes forward over exactly the step it undid
    b.step('B');
    expect(b.currentCut.index).toBe(1);
    expect(b.currentCut.timeNs).toBeGreaterThan(back.timeNs);
  }, 120_000);

  it('through an interrupt entry: the entry and the first instruction of the handler are one step, in both directions', () => {
    const mk = (): Board => {
      const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }], reverse: { intervalNs: 1 * MS } });
      b.chips[0]!.loadElf(firmware('systick_irq.elf'));
      return b;
    };
    // find the time of the first entry into the SysTick handler
    const probe = mk();
    const handler = probe.chips[0]!.symbolAddress('SysTick_Handler')!;
    probe.chips[0]!.debug.addBreakpoint(handler);
    const hit = probe.runUntilTime(400 * MS);
    expect(hit.reason).toBe('halted');
    const tHandler = hit.timeNs;

    const b = mk();
    b.runUntilTime(tHandler - 3_000);
    b.halt();
    const states: Described[] = [];
    const pcs: number[] = [];
    for (let k = 0; k < 120; k++) {
      b.step('chip0');
      states.push(describeBoard(b));
      pcs.push(b.chips[0]!.cpu.pc);
    }
    // the steps went through the entry: the first handler instruction is part of the step that took it, so no step stops at the handler itself
    const firstLen = (b.chips[0]!.debug.readMemory(handler, 2)[0]! & 3) === 3 ? 4 : 2;
    expect(pcs).toContain(handler + firstLen);
    expect(pcs).not.toContain(handler);
    for (let k = 118; k >= 0; k--) {
      expect(b.reverseStep('chip0').kind).toBe('stopped');
      expect(same(describeBoard(b), states[k]!), `state after reverse step ${118 - k}`).toBeNull();
    }
    for (let k = 1; k < 120; k++) {
      b.step('chip0');
      expect(same(describeBoard(b), states[k]!), `state after step ${k}`).toBeNull();
    }
  }, 120_000);

  it('goes back across several checkpoints: 4000 steps of an awake chip, a checkpoint every 10 µs', () => {
    const b = multiBoard(PING, PING_NETS, { batchNs: 10_000, reverse: { intervalNs: 10_000 } }).board;
    b.runUntilTime(300_000);
    b.halt();
    const n0 = b.timeline().checkpoints;
    expect(n0).toBeGreaterThanOrEqual(25);
    const states = new Map<number, Described>();
    const N = 4000;
    for (let k = 1; k <= N; k++) {
      b.step('A');
      if (k % 250 === 0) states.set(k, describeBoard(b));
    }
    const span = b.timeNs - 300_000;
    expect(span).toBeGreaterThan(100_000); // the steps cover several checkpoints
    for (let k = N - 1; k >= 1; k--) {
      expect(b.reverseStep('A').kind).toBe('stopped');
      const want = states.get(k);
      if (want !== undefined) expect(same(noState(describeBoard(b)), noState(want)), `state after ${N - k} reverse steps`).toBeNull();
    }
  }, 300_000);
});

describe('a replay is the run', () => {
  it('seek across several milliseconds from the first checkpoint gives the state of a fresh run to that cut (uart_ping)', () => {
    const T = 8_347_104;
    const ref = pingBoard('causal', 1000 * MS);
    ref.runUntilTime(T);
    const b = pingBoard('causal', 1000 * MS); // only the checkpoint at the start: the replay is 8 ms long in one go
    b.runUntilTime(20 * MS);
    b.halt();
    expect(b.timeline().checkpoints).toBe(1);
    expect(b.seek(T).kind).toBe('stopped');
    expect(same(noState(describeBoard(b)), noState(describeBoard(ref)))).toBeNull();
  }, 120_000);
});

describe('a chip that has been asleep for a long time', () => {
  it('reverse step undoes the `wfi` it fell asleep with, without replaying the whole sleep; the step forward repeats it', () => {
    const b = pingBoard('causal', 10 * MS);
    b.runUntilTime(60 * MS);
    b.halt();
    const a = b.chip('A');
    expect(a.cpu.sleepSince).toBeGreaterThan(0);
    const asleepPc = a.cpu.pc;
    const t0 = performance.now();
    const r = b.reverseStep('A');
    const ms = performance.now() - t0;
    expect(r.kind).toBe('stopped');
    expect(ms).toBeLessThan(3000);
    expect(b.timeNs).toBeLessThan(9 * MS); // the chip fell asleep at 8.3 ms: the board went back there, not just one batch
    expect(b.timeNs).toBeGreaterThan(8 * MS);
    expect(a.cpu.state).toBe(CpuState.HALTED);
    expect(a.cpu.pc).not.toBe(asleepPc); // standing before the `wfi`
    b.step('A');
    expect(a.cpu.pc).toBe(asleepPc);
    expect(a.cpu.resumeSleep).toBe(true); // asleep again
  }, 120_000);
});

describe('reverse continue', () => {
  it('stops at the last hit of a breakpoint before the present, also when it belongs to another chip', () => {
    const b = pingBoard();
    const a = b.chip('A');
    const bb = b.chip('B');
    a.debug.addBreakpoint(a.symbolAddress('USART1_IRQHandler')!);
    bb.debug.addBreakpoint(bb.symbolAddress('USART1_IRQHandler')!);
    // the forward run: every hit with the state of the board right at the stop
    const hits: Array<{ chipId: string; cut: [number, number]; state: Described }> = [];
    for (let guard = 0; guard < 12; guard++) {
      const r = b.runUntilTime(40 * MS);
      if (r.reason !== 'halted') break;
      hits.push({ chipId: r.chipId, cut: [b.currentCut.timeNs, b.currentCut.index], state: describeBoard(b) });
      if (hits.length === 9) break;
      b.resume();
    }
    expect(hits.length).toBe(9);
    expect(new Set(hits.map((h) => h.chipId)).size).toBe(2); // the hits belong to both chips
    // the board stands at the 9th hit; reverse continue goes through the earlier ones, newest first, and each stop is the state of the
    // forward run at that hit
    for (let k = hits.length - 2; k >= 0; k--) {
      const r = b.reverseContinue();
      expect(r.kind, `hit ${k}`).toBe('stopped');
      if (r.kind !== 'stopped') return;
      expect(r.chipId).toBe(hits[k]!.chipId);
      expect(r.haltReason).toBe(HaltReason.BREAKPOINT);
      expect([b.currentCut.timeNs, b.currentCut.index]).toEqual(hits[k]!.cut);
      const d = same(noState(describeBoard(b)), noState(hits[k]!.state));
      // (only the halted flags of the chips may differ from the forward run: it halted the chip it stopped at, the same one)
      expect(d, `state at hit ${k}`).toBeNull();
    }
    // before the first hit there is none
    expect(b.reverseContinue().kind).toBe('begin');
    expect(b.timeNs).toBe(0);
  }, 180_000);

  it('goes to the beginning of the recording when there is no earlier hit', () => {
    const b = pingBoard();
    b.runUntilTime(2 * MS);
    b.halt();
    const r = b.reverseContinue();
    expect(r.kind).toBe('begin');
    expect(b.timeNs).toBe(0);
  }, 60_000);

  it('does not stop at a hit of the present cut itself, and a hit of a chip with a smaller index in the same nanosecond comes later', () => {
    const b = pingBoard();
    const a = b.chip('A');
    a.debug.addBreakpoint(a.symbolAddress('USART1_IRQHandler')!);
    const r1 = b.runUntilTime(40 * MS);
    expect(r1.reason).toBe('halted');
    const first = b.currentCut;
    b.resume();
    const r2 = b.runUntilTime(40 * MS);
    expect(r2.reason).toBe('halted');
    const second = b.currentCut;
    expect(second.timeNs).toBeGreaterThan(first.timeNs);
    const back = b.reverseContinue();
    expect(back.kind).toBe('stopped');
    expect(b.currentCut).toEqual(first); // not the stop where it stood
  }, 120_000);
});

const BUTTON_BOARD: BoardConfig = {
  chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }],
  components: [
    { id: 'pu', type: 'pullup' },
    { id: 'sw1', type: 'button' },
  ],
  nets: [{ id: 'BTN', pins: ['chip0.PD3', 'pu.a', 'sw1.a'] }],
  reverse: { intervalNs: 1 * MS },
};

describe('inputs in the past', () => {
  const mk = (): Board => {
    const b = new Board(BUTTON_BOARD);
    b.chips[0]!.loadElf(firmware('button_input.elf'));
    return b;
  };
  const text = (b: Board, acc: number[]): string => {
    for (const o of b.takeConfirmedOutput()) acc.push(...o.bytes);
    return utf8Decode(acc);
  };

  it('going back across a button press and forward again: the press is applied again, the output is not repeated', () => {
    const b = mk();
    const out: number[] = [];
    b.runUntilTime(3 * MS);
    b.setButton('sw1', true);
    b.runUntilTime(6 * MS);
    expect(text(b, out)).toBe('PD3=1\nPD3=0\n');
    const end = describeBoard(b);
    b.halt();
    // back before the press (board time 3 ms)
    expect(b.seek(2 * MS).kind).toBe('stopped');
    expect(b.timeNs).toBe(2 * MS);
    expect(b.inPast).toBe(true);
    expect(b.nets.read(b.nets.pinNet(0, 'PD3'), 2 * MS, 0, 0) & 1).toBe(1);
    expect(text(b, out)).toBe('PD3=1\nPD3=0\n'); // the console does not show the past again
    // forward: the journal says the button goes down at 3 ms
    b.resume();
    b.runUntilTime(6 * MS);
    expect(b.timeNs).toBe(6 * MS);
    expect(text(b, out)).toBe('PD3=1\nPD3=0\n');
    expect(same(describeBoard(b), end)).toBeNull();
    expect(b.inPast).toBe(false);
  }, 120_000);

  it('a new input in the past discards the old future (§7.3)', () => {
    const b = mk();
    const out: number[] = [];
    b.runUntilTime(3 * MS);
    b.setButton('sw1', true);
    b.runUntilTime(6 * MS);
    b.halt();
    b.seek(4 * MS);
    b.setButton('sw1', false); // at 4 ms: the press (3 ms) lasts a millisecond only
    expect(b.journal.filter((j) => j.kind === 'button').map((j) => [j.timeNs, (j as { pressed: boolean }).pressed])).toEqual([[3 * MS, true], [4 * MS, false]]);
    expect(b.inPast).toBe(false);
    b.resume();
    b.runUntilTime(8 * MS);
    expect(text(b, out)).toBe('PD3=1\nPD3=0\nPD3=1\n');
    const wave = b.nets.waveform(b.nets.pinNet(0, 'PD3'), 0, 8 * MS).map((e) => [e.timeNs, e.code & 1]);
    expect(wave).toEqual([[0, 1], [3 * MS, 0], [4 * MS, 1]]);
  }, 120_000);

  it('steps in the past apply the inputs at their cuts', () => {
    // a press between two steps: the steps before it do not see it, the ones after it do
    const ref = mk();
    ref.runUntilTime(3 * MS);
    ref.setButton('sw1', true);
    ref.runUntilTime(3 * MS + 20_000);
    const refState = describeBoard(ref);
    const b = mk();
    b.runUntilTime(3 * MS);
    b.setButton('sw1', true);
    b.runUntilTime(5 * MS);
    b.halt();
    b.seek(3 * MS - 2000);
    expect(b.inPast).toBe(true);
    for (let k = 0; k < 20_000; k++) {
      b.step('chip0');
      if (b.timeNs >= 3 * MS + 20_000) break;
    }
    expect(b.nets.read(b.nets.pinNet(0, 'PD3'), b.timeNs, 0, 0) & 1).toBe(0); // the press has been applied on the way
    void refState;
  }, 120_000);
});

describe('retention', () => {
  it('thins out the older checkpoints when the budget is exceeded and keeps the net histories back to the oldest', () => {
    const b = multiBoard(PING, PING_NETS, { reverse: { intervalNs: 250_000, budgetBytes: 400_000 } }).board;
    b.runUntilTime(20 * MS);
    const t = b.timeline();
    expect(t.checkpoints).toBeGreaterThanOrEqual(2);
    expect(t.checkpoints).toBeLessThan(80);
    expect(t.bytes).toBeLessThan(2_000_000);
    expect(t.endNs).toBe(20 * MS);
    // the oldest checkpoint is reachable: a seek there gives the board of that time
    b.halt();
    expect(b.seek(t.startNs).kind).toBe('stopped');
    expect(b.timeNs).toBe(t.startNs);
  }, 120_000);

  it('is off by default', () => {
    const b = new Board({ chips: [{ chipId: 'c' }] });
    b.runBatch();
    expect(b.reverseEnabled).toBe(false);
    expect(b.reverseStep('c').kind).toBe('unavailable');
  });
});

