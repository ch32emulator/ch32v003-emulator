// The GDB session against the debug API of a real board, without a network (ZADANI.md §10.3, §10.4):
// all mandatory packets, no-ack mode, extended-remote, qRcmd, load, breakpoint / step / continue / Ctrl-C.
import { afterEach, describe, expect, it } from 'vitest';
import { HaltReason } from '@ch32v003/core';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Harness, SimpleRunner, makeBoard, prebuilt } from './helpers';
import { TARGET_XML, encodePacket, u32le } from '../src';

let h: Harness | null = null;
function open(elf = 'debug_target.elf', model: 'instruction' | 'calibrated' = 'instruction'): Harness {
  const board = makeBoard(elf, { chips: [{ chipId: 'chip0', timing: { model } }] });
  h = new Harness(board, new SimpleRunner(board));
  return h;
}
afterEach(() => {
  h?.dispose();
  h = null;
});

const hexOf = (s: string): string => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const unhex = (s: string): string => String.fromCharCode(...(s.match(/../g) ?? []).map((x) => parseInt(x, 16)));

describe('connecting', () => {
  it('a client halts and holds the chip; `?` reports a SIGTRAP stop with the pc', async () => {
    const t = open();
    expect(t.target.halted).toBe(true);
    expect(t.board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    const r = await t.ask('?');
    expect(r).toMatch(/^T0510:00000000;thread:1;/);
  });

  it('qSupported announces PacketSize, QStartNoAckMode, target.xml and swbreak', async () => {
    const t = open();
    const r = await t.ask('qSupported:multiprocess+;swbreak+;hwbreak+;xmlRegisters=riscv');
    expect(r).toContain('PacketSize=1000');
    expect(r).toContain('QStartNoAckMode+');
    expect(r).toContain('qXfer:features:read+');
    expect(r).toContain('swbreak+');
    expect(r).not.toContain('multiprocess+');
  });

  it('the target description comes in chunks and describes x0–x15 + pc (32 bit)', async () => {
    const t = open();
    let xml = '';
    for (let off = 0; ; off += 100) {
      const r = await t.ask(`qXfer:features:read:target.xml:${off.toString(16)},64`);
      xml += r.slice(1);
      if (r[0] === 'l') break;
      expect(r[0]).toBe('m');
    }
    expect(xml).toBe(TARGET_XML);
    expect(xml).toContain('org.gnu.gdb.riscv.cpu');
    expect(xml.match(/<reg /g)).toHaveLength(17);
    expect(xml).toContain('<reg name="pc" bitsize="32" type="code_ptr" regnum="16"/>');
    expect(await t.ask('qXfer:features:read:nothing.xml:0,10')).toBe('E00');
  });

  it('thread queries: one thread; qAttached, qC, H, T', async () => {
    const t = open();
    expect(await t.ask('qAttached')).toBe('1');
    expect(await t.ask('qC')).toBe('QC1');
    expect(await t.ask('qfThreadInfo')).toBe('m1');
    expect(await t.ask('qsThreadInfo')).toBe('l');
    expect(await t.ask('Hg0')).toBe('OK');
    expect(await t.ask('Hc-1')).toBe('OK');
    expect(await t.ask('T1')).toBe('OK');
    expect(unhex(await t.ask('qThreadExtraInfo,1'))).toContain('chip0');
  });

  it('unknown packets get an empty reply; vMustReplyEmpty too; vCont? lists the actions', async () => {
    const t = open();
    expect(await t.ask('vMustReplyEmpty')).toBe('');
    expect(await t.ask('qTStatus')).toBe('');
    expect(await t.ask('vFlashErase:0,10')).toBe('');
    expect(await t.ask('vRun;')).toBe('');
    expect(await t.ask('Z2,20000000,4')).toBe(''); // watchpoints: not supported yet
    expect(await t.ask('vCont?')).toMatch(/^vCont;c;/);
  });

  it('acknowledges every packet with `+` and a corrupted one with `-` (no reply); QStartNoAckMode turns the acks off', async () => {
    const t = open();
    t.send('?');
    await t.next();
    expect(t.acks).toEqual(['+']); // the stub acknowledged the packet (`+` is the first byte of what it wrote)
    expect(t.raw[0]).toBe(0x2b);
    const before = t.raw.length;
    t.session.receive(new TextEncoder().encode('$g#00'));
    expect(t.raw.slice(before)).toEqual([0x2d]);
    expect(await t.ask('QStartNoAckMode')).toBe('OK');
    const n = t.raw.length;
    await t.ask('?');
    // in no-ack mode the stub sends only the packet, no `+`
    expect(t.raw[n]).toBe(0x24);
  });

  it('resends the last reply after a `-`', async () => {
    const t = open();
    const r = await t.ask('qC');
    expect(r).toBe('QC1');
    const n = t.raw.length;
    t.session.receive(Uint8Array.of(0x2d));
    expect(t.raw.length).toBeGreaterThan(n);
    expect(String.fromCharCode(...t.raw.slice(n))).toBe('$QC1#c5');
  });
});

describe('registers and memory', () => {
  it('g / G / p / P use the target.xml order (x0–x15, pc)', async () => {
    const t = open();
    const g = await t.ask('g');
    expect(g).toHaveLength(17 * 8);
    expect(await t.ask(`P5=${u32le(0xdeadbeef)}`)).toBe('OK');
    expect(await t.ask('p5')).toBe(u32le(0xdeadbeef));
    expect(await t.ask('pa')).toBe(u32le(t.board.chip('chip0').cpu.regs[10]!));
    expect(await t.ask(`P10=${u32le(0x102)}`)).toBe('OK'); // the pc (16 = 0x10) is halfword aligned
    expect(await t.ask('p10')).toBe(u32le(0x102));
    const regs = Array.from({ length: 17 }, (_, i) => u32le(0x1000 + i)).join('');
    expect(await t.ask('G' + regs)).toBe('OK');
    expect(await t.ask('p3')).toBe(u32le(0x1003));
    expect(await t.ask('p11')).toBe('E01'); // x17 does not exist on RV32E
    expect(await t.ask('G00')).toBe('E01');
    expect(t.board.chip('chip0').cpu.regs[0]).toBe(0);
  });

  it('m / M / X read and write memory (X with escapes, `X addr,0:` as a probe)', async () => {
    const t = open();
    expect(await t.ask('M20000100,4:01020304')).toBe('OK');
    expect(await t.ask('m20000100,4')).toBe('01020304');
    // binary write of 0x23 (#), 0x24 ($), 0x7d (}) and 0x2a (*): escaped by `}` XOR 0x20
    const payload = Uint8Array.from([...Buffer.from('X20000200,4:'), 0x7d, 0x03, 0x7d, 0x04, 0x7d, 0x5d, 0x7d, 0x0a]);
    expect(await t.ask(payload)).toBe('OK');
    expect(await t.ask('m20000200,4')).toBe('2324' + '7d2a');
    expect(await t.ask('X20000300,0:')).toBe('OK');
    expect(await t.ask('M20000300,2:01')).toBe('E01'); // length mismatch
    expect(await t.ask('mzz,1')).toBe('E01');
    // long reads are cut to what fits into one packet
    expect((await t.ask('m0,ffff')).length).toBeLessThanOrEqual(0x1000);
  });

  it('flash is written like a programmer while the chip is halted (A-025), and the cache is invalidated', async () => {
    const t = open();
    const gen = t.board.chip('chip0').bus.flashGeneration;
    expect(await t.ask('M100,4:13000000')).toBe('OK');
    expect(t.board.chip('chip0').bus.flashGeneration).toBe(gen + 1);
    expect(await t.ask('m8000100,4')).toBe('13000000');
    expect(t.board.journal.some((j) => j.kind === 'flashWrite')).toBe(true);
  });
});

describe('breakpoints, step, continue, Ctrl-C', () => {
  it('Z0 / z0 and Z1 / z1 set and clear breakpoints; continue stops there with a swbreak stop reply', async () => {
    const t = open();
    await t.ask('qSupported:swbreak+');
    const chip = t.board.chip('chip0');
    const main = chip.symbolAddress('main')!;
    expect(await t.ask(`Z0,${main.toString(16)},2`)).toBe('OK');
    expect(chip.debug.breakpoints()).toEqual([main]);
    await t.ask('qC');
    t.send('c');
    const stop = await t.next();
    expect(stop).toMatch(/^T05/);
    expect(stop).toContain(`10:${u32le(main)};`);
    expect(stop).toContain('swbreak:;');
    expect(chip.cpu.pc).toBe(main);
    expect(t.board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(await t.ask(`z0,${main.toString(16)},2`)).toBe('OK');
    expect(chip.debug.breakpoints()).toEqual([]);
    expect(await t.ask(`Z1,${main.toString(16)},2`)).toBe('OK');
    expect(chip.debug.hasBreakpoint(main)).toBe(true);
    expect(await t.ask(`z1,${main.toString(16)},2`)).toBe('OK');
  }, 30_000);

  it('s executes exactly one instruction and replies SIGTRAP; vCont;s does the same', async () => {
    const t = open();
    const chip = t.board.chip('chip0');
    const pc0 = chip.cpu.pc;
    const r = await t.ask('s');
    expect(r).toMatch(/^T05/);
    expect(chip.cpu.pc).not.toBe(pc0);
    const pc1 = chip.cpu.pc;
    const r2 = await t.ask('vCont;s:1');
    expect(r2).toMatch(/^T05/);
    expect(chip.cpu.pc).not.toBe(pc1);
    // step with an address: the pc is set first
    const r3 = await t.ask('s100');
    expect(r3).toMatch(/^T05/);
  });

  it('continue from a breakpoint steps over it and stops at it again on the next lap', async () => {
    const t = open();
    const chip = t.board.chip('chip0');
    const outer = chip.symbolAddress('outer')!;
    await t.ask(`Z0,${outer.toString(16)},2`);
    t.send('c');
    await t.next();
    expect(chip.cpu.pc).toBe(outer);
    const counter1 = chip.bus.peek(chip.symbolAddress('g_counter')!, 4);
    t.send('c');
    await t.next();
    expect(chip.cpu.pc).toBe(outer);
    expect(chip.bus.peek(chip.symbolAddress('g_counter')!, 4)).toBe(counter1 + 1);
  }, 60_000);

  it('Ctrl-C stops a running chip with SIGINT; the stop reply comes after the stop', async () => {
    const t = open();
    t.send('c');
    await new Promise((r) => setTimeout(r, 30));
    expect(t.target.halted).toBe(false);
    t.session.receive(Uint8Array.of(0x03));
    const stop = await t.next();
    expect(stop).toMatch(/^T02/);
    expect(t.target.halted).toBe(true);
    expect(t.board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(t.board.chip('chip0').debug.haltReason).toBe(HaltReason.PAUSE);
  }, 30_000);

  it('while the chip runs, the pause of the UI (board.halt) is reported to GDB as a stop', async () => {
    const t = open();
    t.send('c');
    await new Promise((r) => setTimeout(r, 20));
    t.runner.requestPause(); // what the UI's Pause button does
    expect(await t.next()).toMatch(/^T02/);
  }, 30_000);

  it('packets other than Ctrl-C are ignored while the chip runs', async () => {
    const t = open();
    t.send('c');
    t.send('g'); // not allowed while running: no reply
    await new Promise((r) => setTimeout(r, 20));
    expect(t.replies).toEqual([]);
    t.session.receive(Uint8Array.of(0x03));
    expect(await t.next()).toMatch(/^T02/);
  }, 30_000);

  it('a stop that GDB did not ask for is reported at the next `?`', async () => {
    const t = open();
    await t.ask('s');
    t.target.interrupt(); // nothing is running: the UI pauses a chip that GDB sees as stopped
    expect(await t.ask('?')).toMatch(/^T05/);
  });
});

describe('qRcmd (monitor)', () => {
  const mon = async (t: Harness, cmd: string): Promise<{ out: string; end: string }> => {
    t.send(`qRcmd,${hexOf(cmd)}`);
    let out = '';
    for (;;) {
      const p = await t.next();
      if (p !== 'OK' && /^O[0-9a-f]+$/.test(p)) out += unhex(p.slice(1));
      else return { out, end: p };
    }
  };

  it('reset halt: the chip stops before the first instruction, SRAM survives, OK after the console output', async () => {
    const t = open();
    const chip = t.board.chip('chip0');
    chip.bus.write(0x20000400, 4, 0x1234);
    await t.ask('s');
    const r = await mon(t, 'reset halt');
    expect(r.end).toBe('OK');
    expect(r.out).toContain('halted');
    expect(chip.cpu.pc).toBe(0);
    expect(chip.debug.halted).toBe(true);
    expect(chip.bus.read(0x20000400, 4)).toBe(0x1234);
    expect(t.board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(await t.ask('?')).toMatch(/^T05/);
    expect((await mon(t, 'reset init')).end).toBe('OK');
  });

  it('halt, resume, reset, help; an unknown command is an error with an explanation', async () => {
    const t = open();
    expect((await mon(t, 'help')).out).toContain('reset halt');
    expect((await mon(t, 'halt')).end).toBe('OK');
    const bad = await mon(t, 'frobnicate now');
    expect(bad.end).toBe('E01');
    expect(bad.out).toContain("Unknown monitor command 'frobnicate now'");
    const resume = await mon(t, 'resume');
    expect(resume.end).toBe('OK');
    expect(t.target.halted).toBe(false);
    t.runner.requestPause();
    const reset = await mon(t, 'reset');
    expect(reset.end).toBe('OK');
    expect(t.board.holds()).toEqual([]); // `reset` lets the chip run again
    t.runner.stop();
  }, 30_000);

  it('elf <absolute path>: loads the ELF like Open ELF… (flash, symbols, lines), the chip stays halted before the first instruction, held by the session', async () => {
    const t = open('blink.elf');
    const chip = t.board.chip('chip0');
    expect(chip.elf?.symbols.some((x) => x.name === 'outer')).toBe(false);
    // a directory with a space and a non-ASCII name: GDB sends the command as UTF-8
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'monelf-')), 'složka s mezerou');
    mkdirSync(dir);
    const file = path.join(dir, 'debug target.elf');
    copyFileSync(prebuilt('debug_target.elf'), file);
    const utf8Hex = (x: string): string => [...new TextEncoder().encode(x)].map((b) => b.toString(16).padStart(2, '0')).join('');
    t.send(`qRcmd,${utf8Hex(`elf ${file}`)}`);
    let out = '';
    let end: string;
    for (;;) {
      const p = await t.next();
      if (p !== 'OK' && /^O[0-9a-f]+$/.test(p)) out += unhex(p.slice(1));
      else {
        end = p;
        break;
      }
    }
    expect(end).toBe('OK');
    expect(out).toContain('loaded debug target.elf');
    expect(out).toContain('source lines');
    expect(chip.elf?.symbols.some((x) => x.name === 'outer')).toBe(true);
    expect(chip.flashModifiedSinceElf()).toBe(false);
    expect(chip.cpu.pc).toBe(0);
    expect(chip.debug.halted).toBe(true);
    expect(t.board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(await t.ask('?')).toMatch(/^T05/);
    // the program that runs is the new one: a breakpoint on `outer` is hit
    const outer = chip.elf!.symbols.find((x) => x.name === 'outer')!.addr;
    expect(await t.ask(`Z0,${outer.toString(16)},2`)).toBe('OK');
    t.send('c');
    for (let i = 0; i < 200 && !chip.debug.halted; i++) await new Promise((r) => setTimeout(r, 10));
    expect(await t.next()).toMatch(/^T05/);
    expect(chip.cpu.pc).toBe(outer);
  }, 30_000);

  it('elf: a quoted path works; no path, a relative path and a missing file are errors with an explanation', async () => {
    const t = open('blink.elf');
    expect((await mon(t, 'help')).out).toContain('elf <absolute path>');
    const usage = await mon(t, 'elf');
    expect(usage.end).toBe('E01');
    expect(usage.out).toContain('usage: monitor elf');
    const rel = await mon(t, 'elf build/blink.elf');
    expect(rel.end).toBe('E01');
    expect(rel.out).toContain('is not an absolute path');
    const missing = await mon(t, `elf ${path.join(tmpdir(), 'no-such-dir-x', 'a.elf')}`);
    expect(missing.end).toBe('E01');
    expect(missing.out).toContain('cannot read');
    const quoted = await mon(t, `elf "${prebuilt('debug_target.elf')}"`);
    expect(quoted.end).toBe('OK');
    expect(t.board.chip('chip0').elf?.symbols.some((x) => x.name === 'outer')).toBe(true);
  });

  it('load: `reset halt`, flash written with M/X, `reset halt` again, then the new code runs', async () => {
    const t = open('blink.elf');
    const chip = t.board.chip('chip0');
    await mon(t, 'reset halt');
    // a tiny program at 0: li a0, 42 ; ebreak
    expect(await t.ask('M0,8:1305a00273001000')).toBe('OK');
    await mon(t, 'reset halt');
    t.send('c');
    const stop = await t.next();
    expect(stop).toMatch(/^T05/);
    expect(chip.cpu.regs[10]).toBe(42);
  }, 30_000);
});

describe('extended-remote and leaving', () => {
  it('! switches to extended mode; k and vKill release the chip but keep the connection', async () => {
    const t = open();
    expect(await t.ask('!')).toBe('OK');
    t.send('k');
    await new Promise((r) => setTimeout(r, 5));
    expect(t.closed).toBe(false);
    expect(t.board.holds()).toEqual([]); // released: the chip continues with the board
  });

  it('k in plain remote mode and D close the connection after releasing the hold', async () => {
    const t = open();
    expect(await t.ask('D')).toBe('OK');
    expect(t.closed).toBe(true);
    expect(t.board.holds()).toEqual([]);
    expect(t.board.hasSession('chip0')).toBe(false);
    const u = open();
    u.send('k');
    expect(u.closed).toBe(true);
  });

  it('a dropped connection (dispose) releases the hold', () => {
    const t = open();
    expect(t.board.holds()).toHaveLength(1);
    t.session.dispose();
    expect(t.board.holds()).toEqual([]);
  });

  it('R (restart) resets and halts', async () => {
    const t = open();
    await t.ask('!');
    await t.ask('s');
    t.session.receive(encodePacket('R00'));
    expect(t.board.chip('chip0').cpu.pc).toBe(0);
    expect(t.board.chip('chip0').debug.haltReason).toBe(HaltReason.RESET);
  });
});

describe('holds shared with the UI (ZADANI.md §10.2)', () => {
  it('a hold of the UI passes to the session on connect; the UI cannot run a chip that GDB holds', async () => {
    const board = makeBoard('blink.elf');
    board.halt(); // the UI paused: hold of the UI
    expect(board.holds()).toEqual([{ chipId: 'chip0', owner: 'ui' }]);
    h = new Harness(board, new SimpleRunner(board));
    expect(board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    board.resumeOwner('ui'); // Run in the UI
    expect(board.runBatch().reason).toBe('held');
  });

  it('the stop of a step from GDB is visible as a board event (the UI follows)', async () => {
    const t = open();
    const events: string[] = [];
    t.board.onEvent((e) => events.push(e.type));
    await t.ask('s');
    expect(events).toContain('halted');
  });
});
