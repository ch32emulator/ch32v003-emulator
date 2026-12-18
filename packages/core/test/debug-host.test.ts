// M3: the emulated debug host (printf / console input, ZADANI.md §8.1), the input journal (§7.1),
// confirmed time (§6.5) and the examples that need them (`debugprintfdemo`, `self_modify_code`).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { Machine } from '../src/machine';
import { utf8Decode } from '../src/util/utf8';
import { firmwareBoard, returnFromSystemInit } from './helpers/firmwareUtil';
import { firmware } from './helpers/machine';

const MS = 1_000_000;

/** A chip without a programmer whose debug registers read a word with the wanted property (the seed decides, like the piece does). */
function pieceWith(wanted: (word: number) => boolean, elf: string): Machine {
  for (let seed = 1; ; seed++) {
    const m = new Machine({ timing: { model: 'instruction' }, debuggerAttached: false, seed });
    if (!wanted(m.bus.peek(0xe00000f4, 4))) continue;
    m.loadElf(firmware(elf));
    return m;
  }
}

describe('examples/debugprintfdemo prints through the emulated host', () => {
  it.each(['calibrated', 'instruction'] as const)('alternates +N and -N[c] (%s model)', (model) => {
    const f = firmwareBoard(['debugprintfdemo.elf'], { chip: { timing: { model } } });
    f.board.runUntilTime(450 * MS);
    // 0 is printed as a NUL by %c until the console sends something (the firmware's `last` starts at 0)
    expect(f.text()).toMatch(/^\+0\n-1\[\0\]\n\+2\n-3\[\0\]\n\+4\n/);
  }, 60_000);

  it('console input reaches handle_debug_input: the next -N[c] line shows the character, count grows by its length', () => {
    const f = firmwareBoard(['debugprintfdemo.elf']);
    f.board.runUntilTime(50 * MS); // during the first Delay_Ms
    f.board.sendConsoleInput('chip0', 'x');
    f.board.runUntilTime(650 * MS);
    expect(f.text()).toMatch(/^\+0\n-2\[x\]\n\+3\n-4\[x\]\n\+5\n/);
    // the input is in the journal with the batch boundary it was given at (§7.1)
    expect(f.board.journal).toEqual([{ timeNs: 50 * MS, chipId: 'chip0', kind: 'console', bytes: Uint8Array.of(0x78) }]);
  }, 60_000);

  it('three characters go in one acknowledgement, more are delivered one acknowledgement at a time', () => {
    const f = firmwareBoard(['debugprintfdemo.elf']);
    f.board.runUntilTime(50 * MS);
    f.board.sendConsoleInput('chip0', 'abcdef');
    f.board.runUntilTime(350 * MS);
    // handle_debug_input(numbytes, data): last = data[0], count += numbytes: 'a' (+3), then 'd' (+3) on top of 1 after "+0"
    expect(f.text()).toMatch(/^\+0\n-7\[d\]\n\+8\n-9\[d\]\n/);
  }, 60_000);

  it('acknowledges 0x80 after SetupDebugPrintf: main passes DebugPrintfBufferFree within 1000 cycles of SystemInit', () => {
    const m = new Machine({ timing: { model: 'calibrated' } });
    m.loadElf(firmware('debugprintfdemo.elf'));
    const ret = returnFromSystemInit(m);
    m.cpu.addBreakpoint(ret);
    expect(m.runUntil(m.cpu.cycles + 5_000_000).reason).toBe('halted');
    expect(m.cpu.pc).toBe(ret);
    m.cpu.removeBreakpoint(ret);
    m.cpu.resume();
    const start = m.cpu.cycles;
    // the first RCC->APB2PCENR access after the wait loop proves that the loop was left
    let passedAt = -1;
    m.bus.watch = (addr, _w, write) => {
      if (write && addr === 0x40021018 && passedAt < 0) passedAt = m.cpu.cycles;
    };
    m.runUntil(start + 20_000);
    expect(passedAt).toBeGreaterThan(0);
    expect(passedAt - start).toBeLessThan(1000);
    expect(m.debugmod.dmdata0 & 0x80).toBe(0);
  });

  it('without a programmer the registers read one random word and ignore writes: bit 7 decides whether that loop ever ends (A-019)', () => {
    for (const bit of [0, 0x80]) {
      const m = pieceWith((w) => (w & 0x80) === bit, 'debugprintfdemo.elf');
      const word = m.bus.peek(0xe00000f4, 4);
      m.runUntil(m.cpu.cycles + 1_000_000);
      for (const a of [0xe00000f4, 0xe00000f8, 0xe00000fc]) expect(m.bus.peek(a, 4)).toBe(word); // SetupDebugPrintf wrote 0x80
      expect((m.bus.peek(0x40021018, 4) & 0x20) !== 0).toBe(bit === 0); // behind the loop main turns the clock of GPIOD on
    }
  });
});

describe('without a debugger (debuggerAttached = false)', () => {
  const progress = (f: ReturnType<typeof firmwareBoard>): number => {
    const chip = f.board.chips[0]!;
    return chip.bus.peek(chip.symbolAddress('progress')!, 4);
  };

  it('printf prints nothing; whether it waits depends on the random word: bits 7:6 = 10 wait for the whole timeout at every printf (ch32fun.c:1744–1767)', () => {
    const steps = (m: Machine): number => m.bus.peek(m.symbolAddress('progress')!, 4);
    for (const bits of [0x00, 0x40, 0xc0]) {
      const m = pieceWith((w) => (w & 0xc0) === bits, 'printf_probe.elf');
      m.runUntilNs(2 * MS);
      expect(steps(m), `bits ${bits}`).toBeGreaterThan(2); // past both printfs, counting
    }
    const slow = pieceWith((w) => (w & 0xc0) === 0x80, 'printf_probe.elf');
    slow.runUntilNs(50 * MS);
    expect(steps(slow)).toBe(0); // inside the first printf (FUNCONF_DEBUGPRINTF_TIMEOUT = 0x100000 iterations, ch32fun.h:111)
    slow.runUntilNs(1_500 * MS);
    expect(steps(slow)).toBeGreaterThan(2);
  }, 60_000);

  it('attached: the same firmware prints both lines without any wait', () => {
    const f = firmwareBoard(['printf_probe.elf']);
    f.board.runUntilTime(5 * MS);
    expect(f.text()).toBe('first\nsecond\n');
    expect(progress(f)).toBeGreaterThan(2);
  });
});

describe('examples/self_modify_code (ZADANI.md §5.6, §5.8)', () => {
  it('prints the non-zero CSRs of the model; warnings are de-duplicated', () => {
    const f = firmwareBoard(['self_modify_code.elf']);
    f.board.runUntilTime(100 * MS);
    // mstatus 0x1888 (MPP = 3, MPIE = 1 after the mret into main, MIE = 1: A-029), misa 0x40800014 (§5.8),
    // mepc = main (the last `csrw mepc` of handle_reset, ch32fun.c:1202), marchid 0xdc68d841 (§5.8),
    // mimpid 0xdc688001 (A-007)
    const main = f.board.chips[0]!.symbolAddress('main')!;
    expect(f.text()).toBe(
      // dcsr reads 0x400000c3 with a debugger (CH32V003, docs/CORE.md)
      ['Print all non-zero CSRs:', '300 = 00001888', '301 = 40800014', `341 = ${main.toString(16).padStart(8, '0')}`, '7b0 = 400000c3', 'f12 = dc68d841', 'f13 = dc688001', 'Done', ''].join('\n'),
    );
    const ws = f.board.chips[0]!.warnings.records;
    expect(ws.length).toBeLessThan(10); // not thousands of lines
    expect(ws.find((w) => w.id === 'A-003')!.count).toBe(4079); // 4096 CSRs read − the 17 known ones
    expect(ws.find((w) => w.id === 'A-022')!.count).toBe(4);
  });
});

describe('confirmed time (ZADANI.md §6.5)', () => {
  it('output after the confirmed time is withheld until a later batch confirms it', () => {
    const b = new Board({ chips: [{ timing: { model: 'instruction' } }] });
    b.runBatch();
    const chip = b.chips[0]!;
    chip.onDebugOutput!(500_000, Uint8Array.of(0x61)); // before the cut at 1 ms
    chip.onDebugOutput!(1_000_500, Uint8Array.of(0x62)); // the last instruction of the batch ran over the cut
    expect(b.takeConfirmedOutput().map((o) => utf8Decode(o.bytes))).toEqual(['a']);
    expect(b.takeConfirmedOutput()).toEqual([]);
    b.runBatch();
    expect(b.takeConfirmedOutput().map((o) => utf8Decode(o.bytes))).toEqual(['b']);
  });

  it('warnings are listed with the board time of their first occurrence, only when confirmed', () => {
    const f = firmwareBoard(['self_modify_code.elf']);
    f.board.runUntilTime(2 * MS);
    const w = f.board.warnings();
    expect(w.length).toBeGreaterThan(0); // the CSR scan starts almost at once (A-003)
    for (const rec of w) expect(rec.timeNs).toBeLessThan(2 * MS);
  });
});
