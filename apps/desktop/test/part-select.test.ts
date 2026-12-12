// M23: another part for a chip from the window (ZADANI.md §12, faze/F10): the board is built again with the same firmware, the other chips and the nets stay; the board can be saved as a
// board.json with the parts chosen.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { allExamples } from '../src/lessons/registry';
import { createHarness } from './lessonHarness';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('the part of a chip', () => {
  it('a chip gets another part: the part and the package change, the firmware and the other chip stay, the board runs', async () => {
    const h = createHarness();
    const ex = allExamples().find((e) => e.id === 'mixed-ping')!;
    await h.guide.openExample(ex);
    expect(h.chips.views.find((v) => v.chipId === 'B')?.info?.part).toBe('CH32V006F8P7');
    expect(h.chips.views.find((v) => v.chipId === 'A')?.info?.part).toBe('CH32V003F4P6');
    h.emu.setPart('B', 'CH32V006K8U7');
    await h.run(50);
    const b = h.chips.views.find((v) => v.chipId === 'B')!;
    expect(b.info?.part).toBe('CH32V006K8U7');
    expect(b.info?.package).toBe('QFN32');
    expect(b.info?.firmware).toBe('uart_ping_v006_b.elf');
    expect(h.chips.views.find((v) => v.chipId === 'A')?.info?.part).toBe('CH32V003F4P6');
    expect(h.emu.lastError).toBeNull();
    h.emu.setSpeed('max');
    h.emu.run();
    await h.run(300);
    h.emu.pause();
    expect(h.emu.lastError).toBeNull();
  });

  it('the part of a package that does not have the pins of the board is a clear error and the board stays', async () => {
    const h = createHarness();
    await h.guide.openExample(allExamples().find((e) => e.id === 'mixed-ping')!);
    h.emu.setPart('B', 'CH32V006D8U7'); // QFN12: no PD2/PD3? (it has PD1, PD4, PD7: PD2 and PD3 are not brought out)
    await h.run(50);
    expect(h.emu.lastError).toMatch(/not brought out|no pin/);
    expect(h.chips.views.find((v) => v.chipId === 'B')?.info?.part).toBe('CH32V006F8P7');
  });

  it('on the board the application starts with: the part changes and the firmware opened before stays', async () => {
    const h = createHarness();
    const elf = new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt/blink.elf')));
    h.emu.loadElf('chip0', elf.buffer, 'blink.elf');
    await h.run(50);
    h.emu.setPart('chip0', 'CH32V003F4U6');
    await h.run(50);
    expect(h.emu.lastError).toBeNull();
    const c = h.chips.views.find((v) => v.chipId === 'chip0');
    expect(c?.info?.part).toBe('CH32V003F4U6');
    expect(c?.info?.firmware).toBe('blink.elf');
  });

  it('the board the application starts with can be saved, and the file opens again', async () => {
    const h = createHarness();
    const replies: EmuEvent[] = [];
    h.host.handle({ type: 'saveBoard' }, (e) => replies.push(e));
    const file = replies.find((e) => e.type === 'boardFile') as Extract<EmuEvent, { type: 'boardFile' }>;
    expect((JSON.parse(file.text) as { chips: unknown[] }).chips).toEqual([{ id: 'chip0', part: 'CH32V003F4P6' }]);
    h.host.handle({ type: 'openBoard', board: file.text, firmware: [] }, (e) => replies.push(e));
    expect(replies.filter((e) => e.type === 'error')).toEqual([]);
  });

  it('a board of a session file has no data to build from: setPart and saveBoard are refused', async () => {
    const h = createHarness();
    const replies: EmuEvent[] = [];
    const send = (command: EmuCommand): void => h.host.handle(command, (e) => replies.push(e));
    h.emu.run(); // there is nothing to export before the board has run
    await h.run(50);
    h.emu.pause();
    send({ type: 'exportSession' });
    const session = replies.find((e) => e.type === 'sessionFile') as Extract<EmuEvent, { type: 'sessionFile' }>;
    send({ type: 'importSession', text: session.text });
    expect(replies.filter((e) => e.type === 'error')).toEqual([]);
    send({ type: 'setPart', chipId: 'chip0', part: 'CH32V003F4U6' });
    send({ type: 'saveBoard' });
    expect(replies.filter((e) => e.type === 'error')).toHaveLength(2);
    expect(replies.some((e) => e.type === 'boardFile')).toBe(false);
  });

  it('saveBoard answers with the board.json: the parts chosen are in it and it opens again', async () => {
    const h = createHarness();
    await h.guide.openExample(allExamples().find((e) => e.id === 'mixed-ping')!);
    h.emu.setPart('B', 'CH32V006F8U7');
    await h.run(50);
    const replies: EmuEvent[] = [];
    h.host.handle({ type: 'saveBoard' }, (e) => replies.push(e));
    const file = replies.find((e) => e.type === 'boardFile') as Extract<EmuEvent, { type: 'boardFile' }>;
    expect(file.name).toBe('board.json');
    const json = JSON.parse(file.text) as { chips: Array<{ id: string; part: string }>; nets: unknown[] };
    expect(json.chips.map((c) => [c.id, c.part])).toEqual([['A', 'CH32V003F4P6'], ['B', 'CH32V006F8U7']]);
    expect(json.nets).toHaveLength(2);
  });
});
