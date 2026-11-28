// M7: the source view (ZADANI.md §9, §12): the controller sends the line table with the chip info and reads source files
// through a provider (source roots map the build machine's directories to this machine); the stores turn that into
// "where is the pc" and "which addresses does a click on a line put breakpoints on".
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { Board } from '@ch32v003/core';
import type { EmuCommand, EmuEvent, SourceRoot } from '@ch32v003/core';
import { BoardController } from '../src/utility/controller';
import type { SourceProvider, SourceResult } from '../src/utility/controller';
import { FileSources } from '../src/utility/sourceFiles';
import { useChipsStore } from '../src/renderer/src/stores/chips';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import type { PortLike } from '../src/renderer/src/emuLink';
import { fakeEnv } from './fakeEnv';

const here = path.dirname(fileURLToPath(import.meta.url));
const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve(here, '../../../firmware/prebuilt', name)));

class FakeSources implements SourceProvider {
  mappings: SourceRoot[] = [];
  files = new Map<string, string>();
  read(p: string): SourceResult {
    const t = this.files.get(p);
    return t === undefined ? { text: null, resolved: null, message: `source file not found: ${p}` } : { text: t, resolved: p, message: null };
  }
  roots(): readonly SourceRoot[] {
    return this.mappings;
  }
  setRoot(from: string, to: string): void {
    this.mappings = this.mappings.filter((m) => m.from !== from);
    if (to !== '') this.mappings.push({ from, to });
  }
}

function setup(elf: string, sources: SourceProvider | null) {
  const board = new Board({ chips: [{ chipId: 'chip0' }] });
  const f = fakeEnv(5, board);
  const events: EmuEvent[] = [];
  const c = new BoardController(board, f.env, (e) => events.push(e), sources);
  c.loadElf('chip0', fw(elf), elf);
  const send = (cmd: EmuCommand): EmuEvent[] => {
    const replies: EmuEvent[] = [];
    c.handle(cmd, (e) => replies.push(e));
    return replies;
  };
  return { board, c, events, send };
}

describe('BoardController: line table and source files', () => {
  it('the chip info carries the line table of an ELF with DWARF, null for one without', () => {
    const s = setup('debug_target.elf', null);
    const info = s.c.chipInfo('chip0');
    expect(info.lines).not.toBeNull();
    expect(info.lines!.version).toBe(5);
    expect(info.lines!.files.some((x) => x.path.endsWith('debug_target.c'))).toBe(true);
    expect(info.lines!.rows.length).toBeGreaterThan(100);
    // the data is plain: it survives a structured clone (MessagePort)
    expect(structuredClone(info.lines)).toEqual(info.lines);
  });

  it('readSource answers with the text of the provider, or with the reason; without a provider the host says so', () => {
    const p = new FakeSources();
    p.files.set('/build/x.c', 'int main() {}\n');
    const s = setup('debug_target.elf', p);
    const ok = s.send({ type: 'readSource', chipId: 'chip0', path: '/build/x.c', reqId: 7 });
    expect(ok).toEqual([{ type: 'source', chipId: 'chip0', reqId: 7, path: '/build/x.c', text: 'int main() {}\n', resolved: '/build/x.c', message: null }]);
    const bad = s.send({ type: 'readSource', chipId: 'chip0', path: '/nope.c', reqId: 8 })[0] as Extract<EmuEvent, { type: 'source' }>;
    expect(bad.text).toBeNull();
    expect(bad.message).toContain('not found');
    const none = setup('debug_target.elf', null).send({ type: 'readSource', chipId: 'chip0', path: '/x.c', reqId: 1 })[0] as Extract<EmuEvent, { type: 'source' }>;
    expect(none.message).toContain('cannot read');
  });

  it('setSourceRoot is broadcast as sourceRoots and is part of the snapshot of a new window', () => {
    const p = new FakeSources();
    const s = setup('debug_target.elf', p);
    s.send({ type: 'setSourceRoot', from: '/home/otik/ch32v003', to: 'C:/work/ch32v003' });
    const e = s.events.filter((x) => x.type === 'sourceRoots').pop() as Extract<EmuEvent, { type: 'sourceRoots' }>;
    expect(e.roots).toEqual([{ from: '/home/otik/ch32v003', to: 'C:/work/ch32v003' }]);
    expect(s.c.snapshotEvents().some((x) => x.type === 'sourceRoots')).toBe(true);
    s.send({ type: 'setSourceRoot', from: '/home/otik/ch32v003', to: '' });
    expect((s.events.filter((x) => x.type === 'sourceRoots').pop() as Extract<EmuEvent, { type: 'sourceRoots' }>).roots).toEqual([]);
  });
});

describe('FileSources: the paths of the build machine on this machine', () => {
  it('a path that exists is read as it is; a mapped prefix is replaced (longest first); a missing file explains itself', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'src-'));
    mkdirSync(path.join(dir, 'proj/src'), { recursive: true });
    writeFileSync(path.join(dir, 'proj/src/main.c'), 'int main(void) { return 0; }\n');
    writeFileSync(path.join(dir, 'direct.c'), 'direct\n');
    const s = new FileSources();
    expect(s.read(path.join(dir, 'direct.c'))).toMatchObject({ text: 'direct\n', message: null });
    const missing = s.read('/home/builder/proj/src/main.c');
    expect(missing.text).toBeNull();
    expect(missing.message).toMatch(/not found.*source root/);
    s.setRoot('/home/builder', dir);
    expect(s.read('/home/builder/proj/src/main.c')).toMatchObject({ text: 'int main(void) { return 0; }\n', resolved: path.join(dir, 'proj/src/main.c') });
    // a more specific mapping wins
    mkdirSync(path.join(dir, 'other'), { recursive: true });
    writeFileSync(path.join(dir, 'other/main.c'), 'other\n');
    s.setRoot('/home/builder/proj/src', path.join(dir, 'other'));
    expect(s.read('/home/builder/proj/src/main.c').text).toBe('other\n');
    // backslashes of a Windows-style `from`, and removal
    s.setRoot('\\home\\builder\\proj\\src\\', '');
    expect(s.roots().map((r) => r.from)).toEqual(['/home/builder']);
    expect(s.read('/home/builder/proj/src/main.c').text).toBe('int main(void) { return 0; }\n');
    // a prefix that is only a prefix of the name is no match: /home/builder2/x does not use /home/builder
    expect(s.read('/home/builder2/proj/src/main.c').text).toBeNull();
  });
});

function nodePort(port: MessagePort): PortLike {
  const adapted: PortLike = { postMessage: (m) => port.postMessage(m), start: () => port.start?.(), close: () => port.close(), onmessage: null };
  port.on('message', (data) => adapted.onmessage?.({ data }));
  return adapted;
}

describe('stores: where the pc is, and the addresses of a line', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('chipInfo with a line table builds the LineTable of the chip view; addr ↔ line works on it', () => {
    const s = setup('debug_target.elf', null);
    const chips = useChipsStore();
    chips.onEvent(s.c.chipInfo('chip0'));
    const lines = chips.views[0]!.lines!;
    expect(lines).not.toBeNull();
    const main = s.board.chip('chip0').symbolAddress('main')!;
    const loc = lines.addrToLine(main)!;
    expect(loc.file.endsWith('debug_target.c')).toBe(true);
    expect(loc.line).toBe(42);
    const back = lines.lineToAddrs(loc.file, 42, true)!;
    expect(back.addresses).toContain(main);
    expect(lines.sourceFiles().some((f) => f.endsWith('ch32fun.c'))).toBe(true);
    // an ELF without line information gives a view without a table
    chips.onEvent({ ...s.c.chipInfo('chip0'), lines: null });
    expect(chips.views[0]!.lines).toBeNull();
  });

  it('emu.readSource resolves with the reply of the utility process; sourceRoots events are kept', async () => {
    const { port1, port2 } = new MessageChannel();
    port2.on('message', (cmd: EmuCommand) => {
      if (cmd.type === 'readSource') port2.postMessage({ type: 'source', chipId: cmd.chipId, reqId: cmd.reqId, path: cmd.path, text: 'abc\n', resolved: cmd.path, message: null } satisfies EmuEvent);
      if (cmd.type === 'setSourceRoot') port2.postMessage({ type: 'sourceRoots', roots: [{ from: cmd.from, to: cmd.to }] } satisfies EmuEvent);
    });
    const emu = useEmuStore();
    emu.attach(nodePort(port1));
    const r = await emu.readSource('chip0', '/x/y.c');
    expect(r).toEqual({ text: 'abc\n', resolved: '/x/y.c', message: null });
    emu.setSourceRoot('/x', '/z');
    await new Promise((res) => setTimeout(res, 30));
    expect(emu.sourceRoots).toEqual([{ from: '/x', to: '/z' }]);
  });

  it('a breakpoint on a line is put on every address of the line, and removed from all of them', () => {
    const s = setup('debug_target.elf', null);
    const chips = useChipsStore();
    chips.onEvent(s.c.chipInfo('chip0'));
    const lines = chips.views[0]!.lines!;
    const file = lines.sourceFiles().find((f) => f.endsWith('debug_target.c'))!;
    const r = lines.lineToAddrs(file, 27)!; // the for loop: init and the step of the loop are two statement runs
    expect(r.line).toBe(27);
    for (const a of r.addresses) s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: a, enabled: true });
    expect([...s.c.chipState('chip0').breakpoints].sort()).toEqual([...r.addresses].sort());
    for (const a of r.addresses) s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: a, enabled: false });
    expect(s.c.chipState('chip0').breakpoints).toEqual([]);
    expect(r.addresses.length).toBeGreaterThanOrEqual(2);
  });

  it('a halted chip stands on the line of its pc: a breakpoint on line 29 → source line 29', () => {
    const s = setup('debug_target.elf', null);
    const chips = useChipsStore();
    chips.onEvent(s.c.chipInfo('chip0'));
    const lines = chips.views[0]!.lines!;
    const file = lines.sourceFiles().find((f) => f.endsWith('debug_target.c'))!;
    for (const a of lines.lineToAddrs(file, 29)!.addresses) s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: a, enabled: true });
    for (let i = 0; i < 4000 && !s.board.chip('chip0').debug.halted; i++) s.board.runBatch();
    const st = s.c.chipState('chip0');
    expect(st.state).toBe('halted');
    const loc = lines.addrToLine(st.regs[16]!)!;
    expect(loc.file).toBe(file);
    expect(loc.line).toBe(29);
  });
});
