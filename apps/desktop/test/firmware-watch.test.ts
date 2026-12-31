// F16, M43 (R7): a program that was built again is offered, never loaded by itself.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EmuEvent } from '@ch32v003/core';
import type { FirmwareFile } from '../src/utility/boardData';
import { defaultBoard } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import { FirmwareWatch } from '../src/utility/firmwareWatch';
import { LayeredSources } from '../src/utility/layeredSources';
import { fakeEnv } from './fakeEnv';
import { repoRoot } from './lessonHarness';

const elf = (name: string): Uint8Array => new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', name)));
const [one, two] = [elf('blink.elf'), elf('lesson_blink.elf')];

/** A disk with one file. */
function disk() {
  const d = { bytes: null as Uint8Array | null, mtimeMs: 0, reads: 0 };
  const write = (bytes: Uint8Array | null): void => void Object.assign(d, { bytes, mtimeMs: d.mtimeMs + 10 });
  const fs = { stat: () => (d.bytes === null ? null : { mtimeMs: d.mtimeMs, size: d.bytes.length }), read: () => (d.reads++, d.bytes!) };
  return { d, write, fs };
}

describe('the file of a program', () => {
  it('unchanged, touched, half written, built again, and loaded', () => {
    const { d, write, fs } = disk();
    const w = new FirmwareWatch(fs);
    let files: ReadonlyMap<string, FirmwareFile> = new Map([['chip0', { path: '/p/app.elf', bytes: one }]]);
    const look = (): number | null => w.look(files).get('chip0')!;
    write(one);
    expect([look(), look(), look()]).toEqual([null, null, null]);
    expect(d.reads).toBe(1); // (read once, not every second)
    write(one); // built again with the same result
    expect([look(), look()]).toEqual([null, null]);
    write(null); // the compiler removes it
    expect(look()).toBeNull();
    write(two.slice(0, 20)); // and writes
    expect(look()).toBeNull();
    write(two);
    expect(look()).toBeNull(); // (it may still be written)
    expect(look()).toBe(d.mtimeMs);
    expect(look()).toBe(d.mtimeMs);
    files = new Map([['chip0', { path: '/p/app.elf', bytes: two }]]);
    expect([look(), look()]).toEqual([null, null]);
  });

  it('a file that is no program is not offered; one that was missing is', () => {
    const { write, fs } = disk();
    const w = new FirmwareWatch(fs);
    const files = new Map([['chip0', { path: '/p/app.elf', bytes: null }]]);
    write(new Uint8Array(100));
    expect([1, 2].map(() => w.look(files).get('chip0'))).toEqual([null, null]);
    write(one);
    expect([1, 2].map(() => w.look(files).get('chip0') !== null)).toEqual([false, true]);
  });
});

describe('the offer in the window', () => {
  it('comes with the state of the chip; a click loads the file, and a board that ran runs on', async () => {
    const loaded = defaultBoard();
    const { env } = fakeEnv(5, loaded.board);
    const host = new BoardHost(loaded, env, new LayeredSources(null), { readFirmware: () => two });
    const errors: string[] = [];
    const handle = (command: Parameters<BoardHost['handle']>[0]): void => host.handle(command, (e: EmuEvent) => void (e.type === 'error' && errors.push(e.message)));
    handle({ type: 'reloadFirmware', chipId: 'chip0' });
    expect(errors).toEqual(['the program of chip "chip0" has no file to load it from']);

    handle({ type: 'loadElf', chipId: 'chip0', bytes: one.slice().buffer, name: 'app.elf', path: '/p/app.elf' });
    const c = host.controller;
    expect(c.chipState('chip0').newerFirmware).toBeUndefined();
    c.setNewerFirmware(new Map([['chip0', 1234]]));
    expect(c.chipState('chip0').newerFirmware).toBe(1234);
    handle({ type: 'run' });
    handle({ type: 'reloadFirmware', chipId: 'chip0' });
    expect(c.chipState('chip0').newerFirmware).toBeUndefined();
    expect(c.driver.state.running).toBe(true);
    expect(host.controller.board.firmwareImage('chip0')!.bytes).toEqual(two);
    c.driver.dispose();
  });
});
