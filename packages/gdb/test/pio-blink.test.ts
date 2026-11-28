// The PlatformIO check (ZADANI.md §10.5, §5.6): `pio_blink.elf` is built by PlatformIO with the WCH compiler for -march=rv32ecxw
// (docs/GDB.md) and contains XW instructions (`c.lbu` …); `pio_blink_gcc.elf` is the GCC substitute with a raw XW halfword
// (firmware/build.sh pio_blink). The emulator runs both and the GDB stub steps through the XW code.
import { afterEach, describe, expect, it } from 'vitest';
import { disassemble } from '@ch32v003/core';
import { Harness, SimpleRunner, makeBoard } from './helpers';
import { u32le } from '../src';

let h: Harness | null = null;
afterEach(() => {
  h?.dispose();
  h = null;
});

describe.each(['pio_blink.elf', 'pio_blink_gcc.elf'])('%s (rv32ecxw)', (elf) => {
  it('runs in the emulator: PD6 blinks and the XW loads produce the right sum', () => {
    const board = makeBoard(elf, { chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }] });
    board.runUntilTime(150_000_000);
    const chip = board.chips[0]!;
    expect(chip.bus.peek(chip.symbolAddress('xw_result')!, 4)).toBe(136); // 1 + 2 + … + 16
    const w = board.nets.waveform(board.nets.pinNet(0, 'PD6'), 0, 150_000_000).filter((e) => e.code >> 1 === 0);
    expect(w.map((e) => e.code & 1)).toContain(1);
    expect(board.warnings().filter((x) => x.id === 'A-003' || x.message.includes('illegal'))).toEqual([]);
  }, 60_000);

  it('contains a 16-bit XW load and no illegal instruction is raised while it runs', () => {
    const board = makeBoard(elf);
    const chip = board.chips[0]!;
    const xw = chip.symbolAddress('xw_sum')!;
    const lines: string[] = [];
    for (let a = xw; a < xw + 0x12; ) {
      const l = disassemble(a, (x) => chip.bus.peek(x, 2));
      lines.push(`${l.len} ${l.text}`);
      a += l.len;
    }
    expect(lines.some((l) => /^2 c\.lbu \w+, 0\(\w+\)$/.test(l))).toBe(true); // the registers depend on the compiler
    board.runUntilTime(5_000_000);
    expect(chip.cpu.mcause).toBe(0); // no exception was taken
  });

  it('steps through the XW code over GDB: a3 gets the table bytes one by one', async () => {
    const board = makeBoard(elf);
    h = new Harness(board, new SimpleRunner(board));
    const chip = board.chip('chip0');
    const xw = chip.symbolAddress('xw_sum')!;
    expect(await h.ask(`Z0,${xw.toString(16)},2`)).toBe('OK');
    h.send('c');
    expect(await h.next()).toContain(`10:${u32le(xw)};`); // stopped at the entry of xw_sum
    const a3: number[] = [];
    for (let i = 0; i < 40 && a3.length < 4; i++) {
      expect(await h.ask('s')).toMatch(/^T05/);
      const v = chip.cpu.regs[13]!; // a3 receives the bytes of the table one by one
      if (v >= 1 && v <= 16 && v !== a3[a3.length - 1]) a3.push(v);
    }
    expect(a3).toEqual([1, 2, 3, 4]);
    expect(await h.ask('p0')).toBe(u32le(0));
  }, 60_000);
});
