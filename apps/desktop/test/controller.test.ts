// The board controller of the utility process (ZADANI.md §4, §10.2) with a fake clock: commands in,
// events out; real firmware on the board.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Board } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { BoardController } from '../src/utility/controller';
import { fakeEnv } from './fakeEnv';

const here = path.dirname(fileURLToPath(import.meta.url));
const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve(here, '../../../firmware/prebuilt', name)));

function setup(elf: string) {
  const board = new Board({ chips: [{ chipId: 'chip0' }] });
  const f = fakeEnv(5, board); // every 1 ms batch costs 5 ms of fake wall time
  const events: EmuEvent[] = [];
  const c = new BoardController(board, f.env, (e) => events.push(e));
  c.loadElf('chip0', fw(elf), elf);
  const send = (cmd: EmuCommand): EmuEvent[] => {
    const replies: EmuEvent[] = [];
    c.handle(cmd, (e) => replies.push(e));
    return replies;
  };
  const text = (): string => events.filter((e) => e.type === 'console').map((e) => new TextDecoder().decode((e as { bytes: Uint8Array }).bytes)).join('');
  const last = <T extends EmuEvent['type']>(type: T): Extract<EmuEvent, { type: T }> => [...events].reverse().find((e) => e.type === type) as Extract<EmuEvent, { type: T }>;
  return { board, f, c, events, send, text, last };
}

describe('BoardController', () => {
  it('loading an ELF announces the chip with its symbols', () => {
    const s = setup('blink.elf');
    const info = s.last('chipInfo');
    expect(info.firmware).toBe('blink.elf');
    expect(info.symbols.some((x) => x.name === 'main' && x.type === 'func')).toBe(true);
    expect(info.flashSize).toBe(0x4000);
  });

  it('the part, its package and memory, the numbers of its pins and the findings of the electrical rules reach the window (M20)', () => {
    const board = new Board({ chips: [{ chipId: 'u', part: 'CH32V003J4M6' }] });
    const f = fakeEnv(5, board);
    const events: EmuEvent[] = [];
    const c = new BoardController(board, f.env, (e) => events.push(e));
    c.loadElf('u', fw('j4m6_conflict.elf'), 'j4m6_conflict.elf');
    c.handle({ type: 'run' }, () => undefined);
    f.advance(150);
    c.handle({ type: 'pause' }, () => undefined);
    f.advance(300);
    const state = c.snapshotEvents();
    expect(state.find((e) => e.type === 'chipInfo')).toMatchObject({ part: 'CH32V003J4M6', package: 'SOP8', flashSize: 0x4000, ramSize: 0x800 });
    const pins = (state.find((e) => e.type === 'pins') as Extract<EmuEvent, { type: 'pins' }>).chips[0]!.pins;
    expect(pins.find((p) => p.name === 'PD4')).toMatchObject({ lead: '8', shared: ['PD1', 'PD5'] });
    expect(pins.find((p) => p.name === 'PD0')).toMatchObject({ lead: null });
    const w = (state.find((e) => e.type === 'warnings') as Extract<EmuEvent, { type: 'warnings' }>).warnings;
    expect(w.map((x) => x.id)).toEqual(expect.arrayContaining(['ERC-002', 'ERC-003', 'A-016']));
  });

  it('run → console output arrives, pause halts the chip and publishes its state', () => {
    const s = setup('debugprintfdemo.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(250); // 50 batches = 50 ms of board time
    expect(s.last('boardState').running).toBe(true);
    s.send({ type: 'pause' });
    const st = s.last('chipState');
    expect(st.state).toBe('halted');
    expect(st.haltReason).toBe('pause');
    expect(st.regs).toHaveLength(17);
    expect(s.last('boardState').running).toBe(false);
    expect(s.last('boardState').holds).toEqual([{ chipId: 'chip0', owner: 'ui' }]);
    expect(s.text().startsWith('+0\n')).toBe(true);
  });

  it('breakpoint set from the UI stops the run; step and run again', () => {
    const s = setup('blink.elf');
    const main = s.board.chip('chip0').symbolAddress('main')!;
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: true });
    expect(s.last('chipState').breakpoints).toEqual([main]);
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(100);
    expect(s.last('boardState').running).toBe(false);
    expect(s.last('boardState').stopped).toBe('halted');
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'breakpoint' });
    expect(s.last('chipState').regs[16]).toBe(main);
    s.send({ type: 'step', chipId: 'chip0' });
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'step' });
    expect(s.last('chipState').regs[16]).not.toBe(main);
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: false });
    s.send({ type: 'run' });
    s.f.advance(100);
    expect(s.last('boardState').running).toBe(true);
    s.send({ type: 'pause' });
  });

  it('console input goes through the journal to the firmware', () => {
    const s = setup('debugprintfdemo.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'consoleInput', chipId: 'chip0', text: 'q' });
    expect(s.board.journal.at(-1)).toMatchObject({ kind: 'console', chipId: 'chip0' });
    s.send({ type: 'run' });
    s.f.advance(800); // 160 ms of board time: past the first Delay_Ms(100) and the poll loop
    s.send({ type: 'pause' });
    expect(s.text()).toMatch(/\[q\]/);
  });

  it('readMemory answers the requester only, without side effects', () => {
    const s = setup('blink.elf');
    const replies = s.send({ type: 'readMemory', chipId: 'chip0', addr: 0, len: 8, reqId: 7 });
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ type: 'memory', reqId: 7, addr: 0 });
    expect((replies[0] as { bytes: Uint8Array }).bytes).toHaveLength(8);
    expect(s.events.some((e) => e.type === 'memory')).toBe(false);
  });

  it('a hold by a GDB session keeps Run from starting the board; the UI shows who is waited for', () => {
    const s = setup('blink.elf');
    s.board.attachSession('chip0');
    s.board.halt();
    s.send({ type: 'run' });
    s.f.advance(10);
    expect(s.last('boardState').holds).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(s.last('boardState').running).toBe(false);
    expect(s.last('boardState').stopped).toBe('held');
  });

  it('reset and reset-halt', () => {
    const s = setup('blink.elf');
    s.send({ type: 'resetChip', chipId: 'chip0', halt: true });
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'reset' });
    expect(s.last('chipState').regs[16]).toBe(0);
    s.send({ type: 'reset', cold: true });
    expect(s.last('chipState').state).toBe('running');
  });

  it('errors are reported as events, not thrown', () => {
    const s = setup('blink.elf');
    const replies = s.send({ type: 'readMemory', chipId: 'nope', addr: 0, len: 1, reqId: 1 });
    expect(replies[0]).toMatchObject({ type: 'error' });
  });

  it('warnings are published with counts, only when they change', () => {
    const s = setup('self_modify_code.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(100);
    s.send({ type: 'pause' });
    const w = s.last('warnings').warnings;
    expect(w.find((x) => x.id === 'A-003')?.count).toBeGreaterThan(100);
    const n = s.events.filter((e) => e.type === 'warnings').length;
    s.send({ type: 'refresh' });
    expect(s.events.filter((e) => e.type === 'warnings').length).toBe(n); // refresh replies only to the requester
  });

  it('refresh gives a new window the full state', () => {
    const s = setup('blink.elf');
    const types = s.send({ type: 'refresh' }).map((e) => e.type);
    expect(types).toEqual(['boardState', 'chipInfo', 'chipState', 'boardNets', 'pins', 'warnings']);
  });
});

describe('BoardController: pins and components', () => {
  function boardSetup() {
    const board = new Board({
      chips: [{ chipId: 'chip0' }],
      components: [{ id: 'pu', type: 'pullup' }, { id: 'sw1', type: 'button' }, { id: 'led1', type: 'led', color: 'red' }],
      nets: [{ id: 'BTN', pins: ['chip0.PD3', 'pu.a', 'sw1.a'] }, { id: 'L', pins: ['chip0.PD4', 'led1.a'] }],
    });
    const f = fakeEnv(5, board);
    const events: EmuEvent[] = [];
    const c = new BoardController(board, f.env, (e) => events.push(e));
    c.loadElf('chip0', fw('button_input.elf'), 'button_input.elf');
    const last = <T extends EmuEvent['type']>(type: T): Extract<EmuEvent, { type: T }> => [...events].reverse().find((e) => e.type === type) as Extract<EmuEvent, { type: T }>;
    return { board, f, c, events, last };
  }

  it('publishes pins and components; a button and a forced pin from the UI change the level', () => {
    const { f, c, last } = boardSetup();
    c.handle({ type: 'setSpeed', mode: 'max' }, () => {});
    c.handle({ type: 'run' }, () => {});
    f.advance(f.wallNow() + 100); // advance() takes an absolute wall time; state is published every 33 ms
    const pd3 = () => last('pins').chips[0]!.pins.find((p) => p.name === 'PD3')!;
    expect(pd3()).toMatchObject({ mode: 'input', level: 1, net: 'BTN', forced: 'z' });
    c.handle({ type: 'setButton', componentId: 'sw1', pressed: true }, () => {});
    f.advance(f.wallNow() + 100); // advance() takes an absolute wall time; state is published every 33 ms
    expect(pd3().level).toBe(0);
    expect(last('pins').components.find((x) => x.id === 'sw1')).toMatchObject({ type: 'button', props: { pressed: true } });
    c.handle({ type: 'setButton', componentId: 'sw1', pressed: false }, () => {});
    c.handle({ type: 'setPin', chipId: 'chip0', pin: 'PD3', drive: '0' }, () => {});
    f.advance(f.wallNow() + 100); // advance() takes an absolute wall time; state is published every 33 ms
    expect(pd3()).toMatchObject({ level: 0, forced: '0' });
    c.handle({ type: 'pause' }, () => {});
  });

  it('errors (unknown component, bad pin) come back as error events', () => {
    const { c } = boardSetup();
    const replies: EmuEvent[] = [];
    c.handle({ type: 'setButton', componentId: 'nope', pressed: true }, (e) => replies.push(e));
    c.handle({ type: 'setPin', chipId: 'chip0', pin: 'PA0', drive: '1' }, (e) => replies.push(e));
    expect(replies.map((e) => e.type)).toEqual(['error', 'error']);
  });
});

describe('BoardController: I2C devices (M13)', () => {
  it('a value of a generic device set from the UI reaches the firmware; an SSD1306 publishes its picture', () => {
    const board = new Board({
      chips: [{ chipId: 'chip0' }],
      components: [
        { id: 'sensor', type: 'i2c-device', address: 0x40, registers: { '0': 0xa5 }, values: [{ name: 'temp', reg: 0x10, bytes: 2, value: 1234 }] },
        { id: 'pu_sda', type: 'pullup' },
        { id: 'pu_scl', type: 'pullup' },
      ],
      nets: [
        { id: 'SDA', pins: ['chip0.PC1', 'sensor.sda', 'pu_sda.a'] },
        { id: 'SCL', pins: ['chip0.PC2', 'sensor.scl', 'pu_scl.a'] },
      ],
    });
    const f = fakeEnv(5, board);
    const events: EmuEvent[] = [];
    const c = new BoardController(board, f.env, (e) => events.push(e));
    c.loadElf('chip0', fw('i2c_sensor_read.elf'), 'i2c_sensor_read.elf');
    const last = <T extends EmuEvent['type']>(type: T): Extract<EmuEvent, { type: T }> => [...events].reverse().find((e) => e.type === type) as Extract<EmuEvent, { type: T }>;
    c.handle({ type: 'setSpeed', mode: 'max' }, () => {});
    c.handle({ type: 'run' }, () => {});
    f.advance(f.wallNow() + 100);
    expect(last('pins').components.find((x) => x.id === 'sensor')).toMatchObject({ type: 'i2c-device', props: { 'value:temp': 1234 } });
    c.handle({ type: 'setDeviceValue', componentId: 'sensor', name: 'temp', value: 777 }, () => {});
    f.advance(f.wallNow() + 300);
    c.handle({ type: 'pause' }, () => {});
    expect(last('pins').components.find((x) => x.id === 'sensor')).toMatchObject({ props: { 'value:temp': 777 } });
    const text = events.filter((e) => e.type === 'console').map((e) => Buffer.from((e as { bytes: Uint8Array }).bytes).toString()).join('');
    expect(text).toContain('value=777');
    const replies: EmuEvent[] = [];
    c.handle({ type: 'setDeviceValue', componentId: 'sensor', name: 'nope', value: 1 }, (e) => replies.push(e));
    expect(replies.map((e) => e.type)).toEqual(['error']);
  });
});

