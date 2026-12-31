// M39: seven-segment displays and buzzers (faze/F15-soucastky.md, A-062). They only look at their nets: what they show at a moment follows from the last
// 50 ms, also with a common anode, with digits that take turns, and for tones of a timer and of a generator.
import { describe, expect, it } from 'vitest';
import type { Board, BoardConfig } from '../src/board/board';
import { checkDrawing } from '../src/board/check';
import { parseBoardJson } from '../src/board/boardConfig';
import type { ComponentSpec } from '../src/components/component';
import { SEGMENTS } from '../src/components/observers';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;
/** Segments of the numbers 0 to 9, a = bit 0 … g = bit 6. */
const FONT = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
const props = (b: Board, id: string): Readonly<Record<string, string | number | boolean>> => b.pinsView().components.find((c) => c.id === id)!.props;
/** How much every segment of every digit is lit (0 to 1). */
const lit = (b: Board, id: string): number[][] => String(props(b, id)['lit']).match(/.{16}/g)!.map((d) => d.match(/../g)!.map((x) => parseInt(x, 16) / 255));
/** The number on the display, `.` behind a digit with its point; `?` for something that is no number. */
const read = (b: Board, id: string): string =>
  lit(b, id).map((d) => {
    const top = Math.max(...d);
    const bits = d.reduce((n, v, k) => n | (v > top / 2 && v > 0.01 ? 1 << k : 0), 0);
    const n = FONT.indexOf(bits & 0x7f);
    return `${bits === 0 ? ' ' : n < 0 ? '?' : n}${bits & 0x80 ? '.' : ''}`;
  }).join('');

function display(elf: string, digits: 1 | 4, more: Partial<ComponentSpec> = {}, cfg: Partial<BoardConfig> = {}): MultiBoard {
  const segments = SEGMENTS.map((s, k) => ({ id: `S${k}`, pins: [`A.PC${7 - k}`, `x.${s}`] }));
  const commons = digits === 1 ? [{ id: 'COM', pins: ['x.com', 'g.p'] }] : [1, 2, 3, 4].map((k) => ({ id: `D${k}`, pins: [`A.PD${k + 1}`, `x.d${k}`] }));
  return multiBoard([{ id: 'A', elf }], [...segments, ...commons], { ...cfg, components: [{ ...more, id: 'x', type: digits === 1 ? 'seven-segment' : 'seven-segment-4' }, ...(digits === 1 ? [{ id: 'g', type: 'gnd' }] : [])] });
}
/** A part at generators: `waves` are its terminals; the chip does nothing for it. */
function rig(spec: ComponentSpec, waves: Readonly<Record<string, unknown>>, rails: Readonly<Record<string, 'gnd' | 'vdd'>> = {}): Board {
  const gens = Object.entries(waves).map(([t, waveform]) => ({ id: `gen_${t}`, type: 'generator', waveform }));
  const symbols = Object.entries(rails).map(([t, type]) => ({ id: `rail_${t}`, type }));
  return multiBoard([{ id: 'A', elf: 'blink.elf' }], [...Object.keys(waves).map((t) => ({ id: `N_${t}`, pins: [`gen_${t}.out`, `${spec.id}.${t}`] })), ...Object.keys(rails).map((t) => ({ id: `R_${t}`, pins: [`rail_${t}.p`, `${spec.id}.${t}`] }))], { components: [spec, ...gens, ...symbols] }).board;
}
const level = (v: 0 | 1): unknown => ({ kind: 'edges', initial: v, edges: [] });

describe('seven-segment display', () => {
  it('one digit counts, the point goes with the odd numbers (firmware/seven_segment)', () => {
    const b = display('seven_segment.elf', 1);
    for (const [k, number] of ['0', '1.'].entries()) {
      b.board.runUntilTime((k * 500 + 200) * MS);
      expect(read(b.board, 'x')).toBe(number);
    }
    expect(b.board.warnings()).toEqual([]);
  }, 60_000);

  it('four digits that take turns are seen together, each about a quarter as bright (firmware/seven_segment_4)', () => {
    const b = display('seven_segment_4.elf', 4);
    b.board.runUntilTime(75 * MS);
    expect(read(b.board, 'x')).toBe('123.4');
    const on = lit(b.board, 'x').flat().filter((v) => v > 0.05);
    for (const v of on) expect(v > 0.2 && v < 0.3).toBe(true);
    // nothing shines through from the digit before: the program turns it off first
    expect(lit(b.board, 'x').flat().filter((v) => v > 0.002 && v <= 0.05)).toEqual([]);
    b.board.runUntilTime(290 * MS);
    expect(read(b.board, 'x')).toBe('123.6');
  }, 60_000);

  it('a common anode is the other way round: a segment lights when it is low', () => {
    // the number 2 with low segments; dp is not wired
    const waves = Object.fromEntries(SEGMENTS.slice(0, 7).map((s, k) => [s, level((FONT[2]! >> k) & 1 ? 0 : 1)]));
    const anode = rig({ id: 'x', type: 'seven-segment', common: 'anode' }, waves, { com: 'vdd' });
    const cathode = rig({ id: 'x', type: 'seven-segment' }, waves, { com: 'gnd' });
    for (const b of [anode, cathode]) b.runUntilTime(60 * MS);
    expect(read(anode, 'x')).toBe('2');
    expect(read(cathode, 'x')).toBe('?'); // the other segments
    expect(lit(anode, 'x')[0]).toEqual([1, 1, 0, 1, 1, 0, 1, 0]);
  });

  it('PWM on the common terminal dims it; a common terminal that nothing drives keeps it dark', () => {
    const waves = { a: level(1), com: { kind: 'square', periodNs: 1 * MS, duty: 30, startLevel: 0 } };
    const b = rig({ id: 'x', type: 'seven-segment' }, waves);
    b.runUntilTime(80 * MS);
    expect(lit(b, 'x')[0]![0]).toBeCloseTo(0.3, 2);
    const open = rig({ id: 'x', type: 'seven-segment' }, { a: level(1) });
    open.runUntilTime(80 * MS);
    expect(lit(open, 'x')[0]).toEqual(Array(8).fill(0));
  });

  it('is there before the board runs, and does not change the run', () => {
    expect(String(props(display('seven_segment.elf', 1).board, 'x')['lit'])).toBe('00'.repeat(8));
    const l = display('seven_segment_4.elf', 4, {}, { scheduler: 'lockstep' }).board;
    const c = display('seven_segment_4.elf', 4, {}, { scheduler: 'causal', batchNs: 173_000 }).board;
    for (const b of [l, c]) b.runUntilTime(60 * MS);
    expect(diffBoards(l, c)).toBeNull();
    expect(props(l, 'x')).toEqual(props(c, 'x'));
  });
});

describe('buzzer', () => {
  const tone = (b: Board): number => Number(props(b, 'x')['hz']);

  it('plays the scale of the timer within 1 %, and is silent in the pause (firmware/buzzer_tones)', () => {
    const b = multiBoard([{ id: 'A', elf: 'buzzer_tones.elf' }], [{ id: 'T', pins: ['A.PD4', 'x.a'] }, { id: 'G', pins: ['x.k', 'g.p'] }], { components: [{ id: 'x', type: 'buzzer' }, { id: 'g', type: 'gnd' }] });
    for (const [k, hz] of [523, 587, 659, 698, 784, 880, 988, 1047].entries()) {
      b.board.runUntilTime((k * 250 + 150) * MS);
      expect(Math.abs(tone(b.board) - hz) / hz, String(hz)).toBeLessThan(0.01);
      expect(props(b.board, 'x')['loud']).toBe(1);
    }
    b.board.runUntilTime(2200 * MS);
    expect(tone(b.board)).toBe(0);
    expect(b.text('A')).toContain('C6 1047 Hz\npause\n');
  }, 60_000);

  // [duty, loudness = sin(π · duty)]
  it.each([[50, 1], [10, 0.31], [90, 0.31]])('duty %i %%: loudness %f', (duty, loud) => {
    const b = rig({ id: 'x', type: 'buzzer' }, { a: { kind: 'square', periodNs: 500_000, duty, startLevel: 1 } }, { k: 'gnd' });
    b.runUntilTime(60 * MS);
    expect([tone(b), props(b, 'x')['loud']]).toEqual([2000, loud]);
  });

  it('between two pins in opposite phases, and between the supply and a pin, the frequency is the same', () => {
    const square = (startLevel: 0 | 1): unknown => ({ kind: 'square', periodNs: 1 * MS, duty: 50, startLevel });
    const push = rig({ id: 'x', type: 'buzzer' }, { a: square(1), k: square(0) });
    const low = rig({ id: 'x', type: 'buzzer' }, { k: square(0) }, { a: 'vdd' });
    for (const b of [push, low]) {
      b.runUntilTime(60 * MS);
      expect(tone(b)).toBe(1000);
    }
  });

  it('follows a change of the tone at once and stops with it', () => {
    const edges: Array<{ tNs: number; level: number }> = [];
    const play = (from: number, to: number, period: number): void => {
      for (let t = from; t < to; t += period) edges.push({ tNs: t, level: 1 }, { tNs: t + period / 2, level: 0 });
    };
    play(1 * MS, 100 * MS, 1 * MS);
    play(100 * MS, 150 * MS, 250_000);
    const b = rig({ id: 'x', type: 'buzzer' }, { a: { kind: 'edges', initial: 0, edges } }, { k: 'gnd' });
    for (const [at, hz] of [[90, 1000], [102, 4000], [149, 4000], [152, 0], [220, 0]] as const) {
      b.runUntilTime(at * MS);
      expect(tone(b), `${at} ms`).toBe(hz);
    }
  });

  it('a constant voltage: a passive one is silent, an active one sounds with its own tone, but only the right way round', () => {
    const at = (spec: Partial<ComponentSpec>, a: 0 | 1, k: 0 | 1): number => {
      const b = rig({ ...spec, id: 'x', type: 'buzzer' }, { a: level(a), k: level(k) });
      b.runUntilTime(60 * MS);
      return tone(b);
    };
    expect(at({}, 1, 0)).toBe(0);
    expect(at({ kind: 'active' }, 1, 0)).toBe(2300);
    expect(at({ kind: 'active', toneHz: 2700 }, 1, 0)).toBe(2700);
    expect(at({ kind: 'active' }, 0, 1)).toBe(0);
    expect(at({ kind: 'active' }, 0, 0)).toBe(0);
  });
});

describe('the wiring of displays and buzzers', () => {
  const found = (components: ComponentSpec[], nets: Readonly<Record<string, string[]>>): string[] =>
    checkDrawing(parseBoardJson({ formatVersion: 3, chips: [{ id: 'c' }], components, nets: Object.entries(nets).map(([id, pins]) => ({ id, pins })) })).map((f) => `${f.id} ${f.refs.join(' ')}`);
  const gnd = { id: 'g', type: 'gnd' };
  const vdd = { id: 'v', type: 'vdd' };
  const direct = Object.fromEntries(SEGMENTS.slice(0, 7).map((s, k) => [s.toUpperCase(), [`c.PC${k}`, `x.${s}`]]));

  it('ERC-014 once for a display, not for every segment; a resistor in series or at the common terminal is enough', () => {
    const x = { id: 'x', type: 'seven-segment' };
    expect(found([x, gnd], { ...direct, COM: ['x.com', 'g.p'] })).toEqual([`ERC-014 ${SEGMENTS.slice(0, 7).map((s) => `x.${s}`).join(' ')}`]);
    const r = SEGMENTS.slice(0, 7).map((s) => ({ id: `r${s}`, type: 'resistor', ohms: 330 }));
    const through = Object.fromEntries(SEGMENTS.slice(0, 7).flatMap((s, k) => [[`P${k}`, [`c.PC${k}`, `r${s}.a`]], [`S${k}`, [`r${s}.b`, `x.${s}`]]]));
    expect(found([x, gnd, ...r], { ...through, COM: ['x.com', 'g.p'] })).toEqual([]);
    expect(found([x, gnd, r[0]!], { ...direct, COM: ['x.com', 'ra.a'], RAIL: ['ra.b', 'g.p'] })).toEqual([]);
  });

  it('ERC-010: a common terminal on the wrong supply and an active buzzer the wrong way round; ERC-012: an open terminal', () => {
    const lone = { A: ['c.PC0', 'x.a'] };
    const other = 'ERC-012 x.b x.c x.d x.e x.f x.g';
    expect(found([{ id: 'x', type: 'seven-segment' }, vdd], { ...lone, COM: ['x.com', 'v.p'] })).toEqual(['ERC-010 x.com', other, 'ERC-014 x.a']);
    expect(found([{ id: 'x', type: 'seven-segment', common: 'anode' }, vdd], { ...lone, COM: ['x.com', 'v.p'] })).toEqual([other, 'ERC-014 x.a']);
    expect(found([{ id: 'x', type: 'seven-segment', common: 'anode' }, gnd], { ...lone, COM: ['x.com', 'g.p'] })[0]).toBe('ERC-010 x.com');
    const buzzer = (kind: string, a: string, k: string): string[] => found([{ id: 'x', type: 'buzzer', kind }, gnd, vdd], { A: ['x.a', a, ...(a === 'v.p' ? [] : ['v.p'])], K: ['x.k', k] });
    expect(buzzer('active', 'v.p', 'c.PD4')).toEqual(['ERC-012 g.p']);
    expect(found([{ id: 'x', type: 'buzzer', kind: 'active' }, vdd], { A: ['x.a', 'c.PD4'], K: ['x.k', 'v.p'] })).toEqual(['ERC-010 x.k']);
    expect(found([{ id: 'x', type: 'buzzer' }, vdd], { A: ['x.a', 'c.PD4'], K: ['x.k', 'v.p'] })).toEqual([]);
    expect(found([{ id: 'x', type: 'buzzer' }], { A: ['x.a', 'c.PD4'] })).toEqual(['ERC-012 x.k']);
  });
});
