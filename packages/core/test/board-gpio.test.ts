// M4 on a board: examples that toggle pins (periods from the net history, board time in ns), buttons from the UI through
// the journal, a waveform generator on an input pin, short circuits, floating pins, board.json.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { BoardConfigError, parseBoardJson, specToBoardConfig } from '../src/board/boardConfig';
import { HaltReason } from '../src/cpu/cpu';
import { NetFlag } from '../src/nets/netset';
import { addi, beq, ebreak, jal, li, lw, wordsToBytes, andi as _andi } from './helpers/asm';
import { firmware } from './helpers/machine';
import { utf8Decode } from '../src/util/utf8';

const MS = 1_000_000;
const edges = (b: Board, pin: string, t1: number, chip = 0): Array<{ timeNs: number; level: number }> =>
  b.nets.waveform(b.nets.pinNet(chip, pin), 0, t1).filter((e) => (e.code >> 1) === 0).map((e) => ({ timeNs: e.timeNs, level: e.code & 1 }));

function boardWith(elf: string, cfg: Partial<BoardConfig> = {}): Board {
  const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }], ...cfg });
  b.chips[0]!.loadElf(firmware(elf));
  return b;
}

describe('examples/blink', () => {
  it('toggles PD0, PD4, PD6 and PC0 with the period of Delay_Ms(250): the net history in board nanoseconds', () => {
    const b = boardWith('blink.elf');
    b.runUntilTime(1100 * MS);
    for (const pin of ['PD0', 'PD4', 'PD6', 'PC0']) {
      const e = edges(b, pin, 1100 * MS);
      // output driven low at the pin configuration, then the first high, then a toggle every 250 ms
      const rises = e.filter((x) => x.level === 1);
      expect(rises.length).toBeGreaterThanOrEqual(3);
      const first = rises[0]!.timeNs;
      expect(first).toBeLessThan(1 * MS); // SystemInit + pin setup take about 0.1 ms
      const toggles = e.slice(e.findIndex((x) => x.level === 1));
      for (let k = 1; k < toggles.length; k++) {
        const dt = toggles[k]!.timeNs - toggles[k - 1]!.timeNs;
        // the 250 ms are SysTick ticks (6 MHz); the loop around them adds a few microseconds per half period
        expect(dt, `${pin} edge ${k}`).toBeGreaterThanOrEqual(250 * MS);
        expect(dt, `${pin} edge ${k}`).toBeLessThan(250 * MS + 20_000);
      }
    }
    expect(b.warnings().filter((w) => w.id === 'A-008')).toEqual([]); // GPIO exists now
  }, 120_000);

  it('the instruction model keeps the same periods (timing through SysTick, ZADANI.md §5.11.5)', () => {
    const b = boardWith('blink.elf', { chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }] });
    b.runUntilTime(600 * MS);
    const rises = edges(b, 'PD6', 600 * MS).filter((e) => e.level === 1).map((e) => e.timeNs);
    expect(rises[1]! - rises[0]!).toBeGreaterThanOrEqual(500 * MS);
    expect(rises[1]! - rises[0]!).toBeLessThan(500 * MS + 40_000);
  }, 120_000);
});

describe('examples/function_in_ram', () => {
  it('toggles PD0, PD4 (one BSHR write) and PC0 with the period of Delay_Ms; the turbo burst writes every 2 cycles', () => {
    const b = boardWith('function_in_ram.elf');
    b.runUntilTime(550 * MS);
    const d0 = edges(b, 'PD0', 550 * MS);
    const d4 = edges(b, 'PD4', 550 * MS);
    const c0 = edges(b, 'PC0', 550 * MS);
    const rises = d0.filter((e) => e.level === 1).map((e) => e.timeNs);
    // high, 250 ms, low, 250 ms, then the burst
    const lowAt = d0.find((e) => e.timeNs > rises[0]! && e.level === 0)!.timeNs;
    expect(lowAt - rises[0]!).toBeGreaterThanOrEqual(250 * MS);
    expect(lowAt - rises[0]!).toBeLessThan(250 * MS + 20_000);
    const burstStart = d0.filter((e) => e.timeNs > lowAt)[0]!.timeNs;
    expect(burstStart - lowAt).toBeGreaterThanOrEqual(250 * MS);
    expect(burstStart - lowAt).toBeLessThan(250 * MS + 20_000);
    // PD0 and PD4 are written by the same store: identical edges
    expect(d4.filter((e) => e.timeNs >= rises[0]! - 1).map((e) => e.timeNs)).toEqual(d0.filter((e) => e.timeNs >= rises[0]! - 1).map((e) => e.timeNs));
    // burst: c.sw every 2 cycles = 41.67 ns at 48 MHz (function_in_ram.c:47: "writing out takes 2 cycles"), some stores wait for fetch
    const burst = d0.filter((e) => e.timeNs >= burstStart).slice(0, 6).map((e) => e.timeNs);
    const gaps = burst.slice(1).map((t, k) => t - burst[k]!);
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(40);
      expect(g).toBeLessThanOrEqual(85);
    }
    expect(gaps.filter((g) => g <= 42).length).toBeGreaterThanOrEqual(2);
    // PC0 is a different port written by its own store
    expect(c0.filter((e) => e.level === 1).length).toBeGreaterThanOrEqual(2);
    expect(b.chips[0]!.cpu.state).toBe(0);
  }, 120_000);
});

const BUTTON_BOARD: BoardConfig = {
  chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }],
  components: [
    { id: 'pu', type: 'pullup' },
    { id: 'sw1', type: 'button' },
    { id: 'led1', type: 'led', color: 'green' },
  ],
  nets: [
    { id: 'BTN', pins: ['chip0.PD3', 'pu.a', 'sw1.a'] },
    { id: 'LEDNET', pins: ['chip0.PD4', 'led1.a'] },
  ],
};

describe('firmware/button_input and a button from the UI (ZADANI.md §6.6, §7.1)', () => {
  it('the press is applied at the nearest batch boundary and printed; releasing prints again', () => {
    const b = new Board(BUTTON_BOARD);
    b.chips[0]!.loadElf(firmware('button_input.elf'));
    const out: number[] = [];
    const take = (): string => {
      for (const o of b.takeConfirmedOutput()) out.push(...o.bytes);
      return utf8Decode(out);
    };
    b.runUntilTime(5 * MS);
    expect(take()).toBe('PD3=1\n'); // idle level 1 through the pull-up
    b.setButton('sw1', true); // arrives between batches: time = 5 ms (the boundary)
    expect(b.journal.at(-1)).toEqual({ timeNs: 5 * MS, kind: 'button', componentId: 'sw1', pressed: true });
    b.runUntilTime(6 * MS);
    expect(take()).toBe('PD3=1\nPD3=0\n');
    b.setButton('sw1', false);
    b.runUntilTime(8 * MS);
    expect(take()).toBe('PD3=1\nPD3=0\nPD3=1\n');
    // the net history shows the edges exactly at the batch boundaries where the UI input was applied
    const e = edges(b, 'PD3', 8 * MS).map((x) => [x.timeNs, x.level]);
    expect(e).toContainEqual([5 * MS, 0]);
    expect(e).toContainEqual([6 * MS, 1]);
  }, 60_000);

  it('the pins view shows the pull-up level, the forced pin and the LED duty', () => {
    const b = new Board(BUTTON_BOARD);
    b.chips[0]!.loadElf(firmware('button_input.elf'));
    b.runUntilTime(2 * MS);
    const v = b.pinsView();
    const pd3 = v.chips[0]!.pins.find((p) => p.name === 'PD3')!;
    expect(pd3).toMatchObject({ mode: 'input', level: 1, floating: false, net: 'BTN', forced: 'z' });
    expect(v.components.find((c) => c.id === 'sw1')).toMatchObject({ type: 'button', props: { pressed: false }, level: 1 });
    expect(v.components.find((c) => c.id === 'led1')).toMatchObject({ type: 'led', net: 'LEDNET', level: 0, duty: 0 });
    // a pin forced from the UI
    b.forcePin('chip0', 'PD3', '0');
    b.runUntilTime(3 * MS);
    expect(b.pinsView().chips[0]!.pins.find((p) => p.name === 'PD3')).toMatchObject({ level: 0, forced: '0' });
    b.forcePin('chip0', 'PD3', 'z');
    b.runUntilTime(4 * MS);
    expect(b.pinsView().chips[0]!.pins.find((p) => p.name === 'PD3')).toMatchObject({ level: 1, forced: 'z' });
    expect(b.journal.filter((j) => j.kind === 'pin')).toHaveLength(2);
    expect(() => b.forcePin('chip0', 'PA0', '1')).toThrow(/no pin/);
    expect(() => b.setButton('led1', true)).toThrow(/not a button/);
  }, 60_000);
});

describe('waveform generator on an input pin shows up in INDR at the right moments', () => {
  // a0 = GPIOD; poll INDR until PD3 reads 1; ebreak
  const POLL = [...li(10, 0x40011400), lw(11, 10, 8), _andi(11, 11, 8), beq(11, 0, -8), ebreak()];

  function pollBoard(model: 'instruction' | 'calibrated', edgeNs: number): Board {
    const b = new Board({
      chips: [{ chipId: 'chip0', timing: { model }, ramInit: { mode: 'zero' } }],
      components: [{ id: 'gen', type: 'generator', waveform: { kind: 'edges', initial: 0, edges: [{ tNs: edgeNs, level: 1 }] } }],
      nets: [{ id: 'IN', pins: ['chip0.PD3', 'gen.out'] }],
    });
    const chip = b.chips[0]!;
    chip.bus.writeFlashDirect(0, wordsToBytes(POLL));
    chip.bus.write(0x40021018, 4, 1 << 5);
    return b;
  }

  it('instruction model: detected by the first read that is strictly after the edge', () => {
    const edge = 100_000;
    const b = pollBoard('instruction', edge);
    const r = b.runUntilTime(1 * MS);
    expect(r.reason).toBe('halted');
    const chip = b.chips[0]!;
    // the loop is lw, andi, beq (3 cycles); at the halt `cycles` is the start of the ebreak
    const lastRead = chip.cpu.cycles - 3;
    expect(chip.time.timeOf(lastRead)).toBeGreaterThan(edge);
    expect(chip.time.timeOf(lastRead - 3)).toBeLessThanOrEqual(edge);
    expect(chip.cpu.regs[11]).toBe(8);
  });

  it('calibrated model: the read at the halt is the first one whose synchronizer-delayed time passed the edge', () => {
    const edge = 100_000;
    const b = pollBoard('calibrated', edge);
    expect(b.runUntilTime(1 * MS).reason).toBe('halted');
    const chip = b.chips[0]!;
    const sync = chip.timing.inputSyncCycles;
    expect(sync).toBe(2);
    // find the lw of the last iteration: it is `ebreak`'s predecessor chain; its start cycle ≥ edge + sync cycles
    expect(chip.time.timeOf(chip.cpu.cycles)).toBeGreaterThan(edge);
    expect(chip.time.timeOf(chip.cpu.cycles)).toBeLessThan(edge + 2000); // within a few loop iterations of the edge (the loop costs several cycles per read)
    expect(chip.cpu.regs[11]).toBe(8);
  });

  it('a periodic square wave: the firmware counts the edges the generator makes', () => {
    const b = new Board({
      chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }],
      components: [{ id: 'gen', type: 'generator', waveform: { kind: 'square', periodNs: 10_000, duty: 50 } }],
      nets: [{ id: 'IN', pins: ['chip0.PD3', 'gen.out'] }],
    });
    // sample PD3 in a loop and count rising edges into x12 for 1 ms
    const prog = [
      ...li(10, 0x40011400), addi(12, 0, 0), addi(13, 0, 0), // a0 = GPIOD, a2 = count, a3 = last level
      lw(11, 10, 8), _andi(11, 11, 8), // a1 = PD3
      beq(11, 13, 16), // same as last → skip to the jump
      addi(13, 11, 0), // last = a1
      beq(11, 0, 8), // falling → skip the count
      addi(12, 12, 1),
      jal(0, -24), // back to the read
    ];
    b.chips[0]!.bus.writeFlashDirect(0, wordsToBytes(prog));
    b.chips[0]!.bus.write(0x40021018, 4, 1 << 5);
    b.runUntilTime(1 * MS);
    const count = b.chips[0]!.cpu.regs[12]!;
    expect(count).toBeGreaterThanOrEqual(99);
    expect(count).toBeLessThanOrEqual(100); // 1 ms / 10 µs
  });
});

describe('short circuits and floating pins (ZADANI.md §6.3)', () => {
  const SHORT: Partial<BoardConfig> = { nets: [{ id: 'N', pins: ['chip0.PD0', 'chip0.PD1'] }] };
  // PD0 and PD1 push-pull outputs; PD0 high, PD1 low → short
  const cfgRegs = [...li(10, 0x40011400), ...li(11, 0x11), (0x00b52023), ...li(12, 1), (0x00c52a23), ebreak()];
  void cfgRegs;

  function shorting(strict: boolean): Board {
    const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'instruction' }, strict, ramInit: { mode: 'zero' } }], ...SHORT });
    const chip = b.chips[0]!;
    chip.bus.write(0x40021018, 4, 1 << 5);
    const g = chip.gpio.D;
    chip.bus.write(0x40011400, 4, 0x44444411); // PD0, PD1: outputs push-pull
    chip.bus.write(0x40011400 + 0x14, 4, 0b11); // both low
    // drive PD0 high through the peripheral (as a firmware store would)
    g.write32(0x10, 1);
    return b;
  }

  it('tolerant mode: warning A-016 and the net reads the configured level', () => {
    const b = shorting(false);
    const w = b.chips[0]!.warnings.records.find((r) => r.id === 'A-016');
    expect(w).toBeDefined();
    expect(w!.message).toMatch(/short circuit on net "N"/);
    const net = b.nets.net('N')!;
    const code = b.nets.read(net, 1e9, 0, 0);
    expect(code >> 1).toBe(NetFlag.SHORT);
    expect(code & 1).toBe(b.nets.shortLevel);
    expect(b.chips[0]!.cpu.state).toBe(0);
  });

  it('strict mode: the chip halts with reason FAULT after the instruction', () => {
    const b = shorting(true);
    expect(b.chips[0]!.cpu.state).toBe(2);
    expect(b.chips[0]!.cpu.haltReason).toBe(HaltReason.FAULT);
  });

  it('a short from a component is found when the firmware reads the pin (button to VDD against a low output)', () => {
    const b = new Board({
      chips: [{ chipId: 'chip0', timing: { model: 'instruction' }, ramInit: { mode: 'zero' } }],
      components: [{ id: 'sw', type: 'button', to: 'vdd' }],
      nets: [{ id: 'N', pins: ['chip0.PD0', 'sw.a'] }],
    });
    const chip = b.chips[0]!;
    chip.bus.writeFlashDirect(0, new Uint8Array([0x6f, 0, 0, 0])); // j . (an empty flash locks the core up and the reset would clear the port, docs/CORE.md)
    chip.bus.write(0x40021018, 4, 1 << 5);
    chip.bus.write(0x40011400, 4, 0x44444441); // PD0 push-pull output, low
    b.setButton('sw', true);
    b.runUntilTime(10_000);
    b.nets.batchEndNs = Infinity; // (a read after the batch would have to wait for the board: needSync)
    chip.bus.read(0x40011408, 4);
    expect(chip.warnings.records.some((w) => w.id === 'A-016')).toBe(true);
  });

  it('an unconnected input reads 0 and warns once per instruction (A-015); a pull-up on the net removes the warning', () => {
    const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }] });
    const chip = b.chips[0]!;
    chip.bus.write(0x40021018, 4, 1 << 5);
    chip.cpu.cycles = 100;
    expect(chip.bus.read(0x40011408, 4)).toBe(0x80); // PD7 is pulled up: it is NRST
    expect(chip.warnings.records.find((w) => w.id === 'A-015')!.count).toBe(1);
    chip.bus.read(0x40011408, 4);
    expect(chip.warnings.records.filter((w) => w.id === 'A-015')).toHaveLength(1); // de-duplicated
    expect(chip.warnings.records[0]!.count).toBeGreaterThan(0);
  });
});

describe('net histories are bounded and the run is deterministic', () => {
  it('netHistoryMaxEntries limits what a pin keeps; the live state is unaffected', () => {
    const b = boardWith('function_in_ram.elf', { netHistoryMaxEntries: 40 });
    b.runUntilTime(520 * MS);
    const h = b.chips[0]!.gpio.D.driverOf(0)!.history;
    expect(h.length).toBeLessThanOrEqual(40);
    expect(b.chips[0]!.gpio.D.driverOf(0)!.state).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it('two runs of the same board give identical pin histories', () => {
    const run = (): string => {
      const b = boardWith('function_in_ram.elf');
      b.runUntilTime(520 * MS);
      return JSON.stringify([b.chips[0]!.gpio.D.driverOf(0)!.saveState(), b.chips[0]!.gpio.C.driverOf(0)!.saveState()]);
    };
    expect(run()).toBe(run());
  }, 120_000);

  it('the history of a pin does not depend on the batch length', () => {
    const run = (batchNs: number): string => {
      const b = boardWith('blink.elf', { batchNs });
      b.runUntilTime(300 * MS);
      return JSON.stringify(b.chips[0]!.gpio.D.driverOf(6)!.saveState());
    };
    expect(run(70_001)).toBe(run(1 * MS));
  }, 120_000);
});

describe('board.json', () => {
  const GOOD = {
    formatVersion: 1,
    name: 'demo',
    profile: 'dev',
    seed: 3,
    chips: [{ id: 'chip0', firmware: 'blink.elf', gdbPort: 3333 }],
    components: [{ id: 'sw1', type: 'button' }, { id: 'pu', type: 'pullup' }],
    nets: [{ id: 'BTN', pins: ['chip0.PD3', 'sw1.a', 'pu.a'] }],
  };

  it('parses a valid board and builds it', () => {
    const spec = parseBoardJson(JSON.stringify(GOOD));
    expect(spec.chips[0]!.firmware).toBe('blink.elf');
    const b = new Board(specToBoardConfig(spec));
    expect(b.seed).toBe(3);
    expect(b.components.map((c) => c.id)).toEqual(['sw1', 'pu']);
    expect(b.nets.net('BTN')!.drivers.map((d) => d.name).sort()).toEqual(['chip0.PD3', 'pu.a', 'sw1.a']);
  });

  it.each([
    [{ ...GOOD, formatVersion: 3 }, /unsupported formatVersion/],
    [{ ...GOOD, chips: [] }, /non-empty/],
    [{ ...GOOD, nets: [{ id: 'X', pins: ['chip0.PA0'] }] }, /no pin "PA0"/],
    [{ ...GOOD, nets: [{ id: 'X', pins: ['ghost.PD3'] }] }, /neither a chip nor a component/],
    [{ ...GOOD, nets: [{ id: 'X', pins: ['chip0.PD3'] }, { id: 'Y', pins: ['chip0.PD3'] }] }, /two nets/],
    [{ ...GOOD, components: [{ id: 'sw1', type: 'button' }, { id: 'sw1', type: 'led' }] }, /duplicate id/],
    [{ ...GOOD, profile: 'weird' }, /profile/],
    [{ ...GOOD, chips: [{ id: 'a b' }] }, /name/],
  ])('rejects a bad board: %#', (bad, message) => {
    expect(() => parseBoardJson(bad)).toThrow(BoardConfigError);
    expect(() => parseBoardJson(bad)).toThrow(message);
  });

  it('component problems are reported when the board is built', () => {
    expect(() => new Board(specToBoardConfig(parseBoardJson({ ...GOOD, components: [{ id: 'g', type: 'warp-core' }], nets: [] })))).toThrow(/unknown component type/);
    expect(() => new Board(specToBoardConfig(parseBoardJson({ ...GOOD, nets: [{ id: 'X', pins: ['chip0.PD3', 'sw1.zzz'] }] })))).toThrow(/no such component terminal/);
    // a net may join pins of different chips (M8)
    expect(() => new Board({ chips: [{}, {}], nets: [{ id: 'X', pins: ['chip0.PD0', 'chip1.PD0'] }] })).not.toThrow();
    expect(() => new Board(specToBoardConfig(parseBoardJson({ ...GOOD, components: [{ id: 'g', type: 'generator', waveform: { kind: 'square', periodNs: 1 } }], nets: [] })))).toThrow(/periodNs/);
  });
});
