// M40: rotary encoder (faze/F15-soucastky.md, A-063). The encoder mode of a timer counts every edge, clean or bouncing; a program that counts falling
// edges of one contact is wrong when they bounce; the seed decides how they bounce; no detent is lost however quickly they come.
import { describe, expect, it } from 'vitest';
import type { Board, BoardConfig } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;
const TIM2_CNT = 0x40000024;
const PULLS = ['a', 'b', 'sw'].map((t) => ({ id: `pu_${t}`, type: 'pullup' }));

/** The knob at two pins with pull-ups; A is on the first one. */
function knob(elf: string, [a, b, sw]: readonly [string, string, string], more: Partial<ComponentSpec> = {}, cfg: Partial<BoardConfig> = {}): MultiBoard {
  return multiBoard([{ id: 'A', elf }], [{ id: 'KA', pins: [`A.${a}`, 'k.a', 'pu_a.a'] }, { id: 'KB', pins: [`A.${b}`, 'k.b', 'pu_b.a'] }, { id: 'KS', pins: [`A.${sw}`, 'k.sw', 'pu_sw.a'] }, { id: 'G', pins: ['k.c', 'g.p'] }], {
    ...cfg,
    components: [{ ...more, id: 'k', type: 'encoder' }, { id: 'g', type: 'gnd' }, ...PULLS],
  });
}
const timer = (more: Partial<ComponentSpec> = {}, cfg: Partial<BoardConfig> = {}): MultiBoard => knob('tim2_encoder.elf', ['PC5', 'PC2', 'PD2'], { stepNs: 4 * MS, ...more }, cfg);
const exti = (more: Partial<ComponentSpec> = {}, cfg: Partial<BoardConfig> = {}): MultiBoard => knob('encoder_exti.elf', ['PD3', 'PD2', 'PC7'], { stepNs: 4 * MS, ...more }, cfg);
const turn = (b: Board, detents: number): void => b.setDeviceValue('k', detents > 0 ? 'cw' : 'ccw', Math.abs(detents));
/** Changes of the level of a net since `from`. */
const edges = (b: Board, net: string, from: number): number => {
  const w = b.nets.waveform(b.nets.net(net)!, from, b.timeNs);
  return w.filter((x, k) => k > 0 && (x.code & 1) !== (w[k - 1]!.code & 1)).length;
};

describe('rotary encoder at a timer (examples/tim2_encoder)', () => {
  it.each([
    [4, 0], [2, 0], [4, 400_000], [2, 900_000],
  ])('%i edges for a detent, bounce %i ns: N detents there and back are N · edges counts', (n, bounceNs) => {
    const b = timer({ edges: n, bounceNs }).board;
    b.runUntilTime(110 * MS);
    const cnt = (): number => b.chip('A').bus.peek(TIM2_CNT, 2);
    const start = cnt();
    turn(b, 5);
    b.runUntilTime(140 * MS);
    expect(cnt() - start).toBe(5 * n);
    turn(b, -7);
    b.runUntilTime(180 * MS);
    expect(cnt() - start).toBe(-2 * n);
    expect(b.pinsView().components.find((c) => c.id === 'k')!.props['quarters']).toBe(-2 * n);
  });

  it('a detent takes its time, and those that come meanwhile follow it: none is lost, there and back cancel out', () => {
    const b = timer().board;
    b.runUntilTime(110 * MS);
    const cnt = (): number => b.chip('A').bus.peek(TIM2_CNT, 2);
    const start = cnt();
    for (let k = 0; k < 3; k++) turn(b, 1);
    b.runUntilTime(112 * MS);
    expect(cnt() - start).toBe(2); // half a detent after 2 ms
    turn(b, 1);
    b.runUntilTime(140 * MS);
    expect(cnt() - start).toBe(16);
    turn(b, 2);
    turn(b, -2);
    b.runUntilTime(160 * MS);
    expect(cnt() - start).toBe(16);
  });
});

describe('rotary encoder at an interrupt (firmware/encoder_exti)', () => {
  it('counts clean contacts well, the button sets the count to zero', () => {
    const b = exti();
    b.board.runUntilTime(5 * MS);
    turn(b.board, 6);
    b.board.runUntilTime(50 * MS);
    expect(b.text('A')).toMatch(/count 6\n$/);
    turn(b.board, -8);
    b.board.runUntilTime(100 * MS);
    expect(b.text('A')).toMatch(/count -2\n$/);
    b.board.setDeviceValue('k', 'press', 1);
    b.board.runUntilTime(120 * MS);
    expect(b.text('A')).toMatch(/count 0\n$/);
    expect(b.board.pinsView().components.find((c) => c.id === 'k')!.props['pressed']).toBe(true);
    b.board.setDeviceValue('k', 'press', 0);
    turn(b.board, 1);
    b.board.runUntilTime(150 * MS);
    expect(b.text('A')).toMatch(/count 1\n$/);
    expect(b.board.warnings().filter((w) => w.id !== 'A-015')).toEqual([]); // (A-015: other pins of the port are not wired)
  });

  it('counts wrongly when they bounce', () => {
    const b = exti({ bounceNs: 400_000 });
    b.board.runUntilTime(5 * MS);
    turn(b.board, 6);
    b.board.runUntilTime(50 * MS);
    const last = /count (-?\d+)\n$/.exec(b.text('A'));
    expect(Number(last?.[1])).not.toBe(6);
  });
});

describe('the contacts', () => {
  const run = (more: Partial<ComponentSpec>, cfg: Partial<BoardConfig> = {}): Board => {
    const b = exti(more, cfg).board;
    b.runUntilTime(5 * MS);
    turn(b, 3);
    b.setDeviceValue('k', 'press', 1);
    b.runUntilTime(40 * MS);
    return b;
  };

  it('one seed is one run, another seed bounces otherwise; without bounces the seed changes nothing', () => {
    const wave = (b: Board): string => JSON.stringify(['KA', 'KB', 'KS'].map((n) => b.nets.waveform(b.nets.net(n)!, 5 * MS, 40 * MS)));
    const bounce = { bounceNs: 400_000 };
    expect(wave(run(bounce, { seed: 1 }))).toBe(wave(run(bounce, { seed: 1 })));
    expect(wave(run(bounce, { seed: 1 }))).not.toBe(wave(run(bounce, { seed: 2 })));
    expect(wave(run({}, { seed: 1 }))).toBe(wave(run({}, { seed: 2 })));
  });

  it('bounces end within their time, before the other contact moves', () => {
    const clean = run({});
    const bouncing = run({ bounceNs: 400_000 });
    expect([edges(clean, 'KA', 5 * MS), edges(clean, 'KB', 5 * MS), edges(clean, 'KS', 5 * MS)]).toEqual([6, 6, 1]);
    for (const net of ['KA', 'KB', 'KS']) expect(edges(bouncing, net, 5 * MS)).toBeGreaterThan(edges(clean, net, 5 * MS));
    // a detent has 4 edges, 1 ms apart: 500 µs after each of them both boards are the same
    for (let t = 5 * MS + 500_000; t < 40 * MS; t += MS) for (const net of ['KA', 'KB', 'KS']) expect(bouncing.nets.read(bouncing.nets.net(net)!, t, 9, 0), `${net} ${t}`).toBe(clean.nets.read(clean.nets.net(net)!, t, 9, 0));
  });

  it('a common terminal on the supply drives the contacts high; on nothing they do nothing', () => {
    const at = (rail: string | null): number => {
      const b = multiBoard([{ id: 'A', elf: 'blink.elf' }], [{ id: 'KS', pins: ['k.sw', 'pd.a'] }, { id: 'R', pins: ['k.c', ...(rail === null ? ['A.PD2'] : ['r.p'])] }], {
        components: [{ id: 'k', type: 'encoder' }, { id: 'pd', type: 'pulldown' }, ...(rail === null ? [] : [{ id: 'r', type: rail }])],
      }).board;
      b.setDeviceValue('k', 'press', 1);
      b.runUntilTime(2 * MS);
      return b.nets.read(b.nets.net('KS')!, b.timeNs, 9, 0) & 1;
    };
    expect([at('vdd'), at('gnd'), at(null)]).toEqual([1, 0, 0]);
  });

  it('causal = lockstep, and a snapshot in the middle of a detent and of a bounce continues identically', () => {
    const more = { bounceNs: 400_000 };
    const drive = (b: Board, until: number): void => {
      b.runUntilTime(5 * MS);
      turn(b, 4);
      b.runUntilTime(until);
    };
    const lock = exti(more, { scheduler: 'lockstep' }).board;
    drive(lock, 30 * MS);
    const causal = exti(more).board;
    drive(causal, 30 * MS);
    expect(diffBoards(lock, causal)).toBeNull();
    const half = exti(more).board;
    drive(half, 9 * MS + 137_000);
    const rest = exti(more).board;
    rest.loadState(structuredClone(half.saveState()));
    rest.runUntilTime(30 * MS);
    expect(diffBoards(lock, rest)).toBeNull();
  });
});
