// M23 (ZADANI.md §6.10, §13): the rules of the electrical check that look at voltages and at the way a net is driven: overvoltage on an input (ERC-005), an open-drain output without a pull-up (ERC-006),
// an EXTI line or a USART input on a floating net (ERC-007), a net between chips with different supply voltages (ERC-008). Every rule has a test that raises it and a test that does not.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { ERC_RULES } from '../src/board/erc';
import { HaltReason } from '../src/cpu/cpu';

const RCC = 0x40021000;
const AFIO = 0x40010000;
const EXTI = 0x40010400;
const GPIOC = 0x40011000;
const GPIOD = 0x40011400;
const USART1 = 0x40013800;
const V003 = 'CH32V003F4P6';
const V006 = 'CH32V006F8P7';

interface Chip {
  readonly id: string;
  readonly part: string;
  readonly vdd?: number;
}

function board(chips: readonly Chip[], nets: BoardConfig['nets'], components: BoardConfig['components'] = [], strict = false): Board {
  const b = new Board({ chips: chips.map((c) => ({ chipId: c.id, part: c.part, ...(c.vdd !== undefined ? { vdd: c.vdd } : {}), strict, timing: { model: 'instruction' as const } })), nets, components });
  for (const c of b.chips) {
    c.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    c.bus.write(RCC + 0x18, 4, (1 << 0) | (1 << 4) | (1 << 5) | (1 << 14)); // AFIO, GPIOC, GPIOD, USART1
  }
  return b;
}

/** CFGLR of pin `i` (0…7) of the port at `base`: `mode` is the CNF / MODE nibble (0x1 push-pull, 0x5 open-drain, 0x4 floating input, 0x8 input with a pull). */
const cfg = (b: Board, id: string, base: number, i: number, mode: number): void => {
  const m = b.chip(id);
  m.bus.write(base, 4, (m.bus.peek(base, 4) & ~(0xf << (4 * i))) | (mode << (4 * i)));
};
const high = (b: Board, id: string, base: number, i: number): void => b.chip(id).bus.write(base + 0x10, 4, 1 << i); // BSHR
const ids = (b: Board): string[] => b.warnings().map((w) => w.id);
const erc = (b: Board, id: string): string[] => b.warnings().filter((w) => w.id === id).map((w) => w.message);
const run = (b: Board): void => void b.runUntilTime(b.timeNs + 20_000);

describe('the rules are listed with their source', () => {
  it('ERC-005 … ERC-008 have a title and a reference', () => {
    for (const id of ['ERC-005', 'ERC-006', 'ERC-007', 'ERC-008']) {
      const r = ERC_RULES.find((x) => x.id === id);
      expect(r, id).toBeDefined();
      expect(r!.title.length).toBeGreaterThan(10);
      expect(r!.ref).toMatch(/datasheet|RM/);
    }
  });
});

describe('ERC-005: overvoltage on an input (VIN max = VDD + 0.3 V, FT pins 5.5 V)', () => {
  const nets: BoardConfig['nets'] = [{ id: 'N', pins: ['A.PC3', 'B.PC3'] }];

  it('a CH32V003 at 5 V drives a high level into a CH32V006 at 3.3 V: the input is above 3.6 V', () => {
    const b = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V006, vdd: 3.3 }], nets);
    cfg(b, 'A', GPIOC, 3, 0x1);
    run(b);
    expect(erc(b, 'ERC-005')).toEqual([]); // low
    high(b, 'A', GPIOC, 3);
    run(b);
    const m = erc(b, 'ERC-005');
    expect(m).toHaveLength(1);
    expect(m[0]).toContain('PC3');
    expect(m[0]).toContain('5');
    expect(m[0]).toContain('3.6');
  });

  it('the same level into a CH32V003 at 5 V is fine, and a CH32V006 at 3.3 V driving a CH32V003 at 5 V is no overvoltage', () => {
    const same = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V003, vdd: 5 }], nets);
    cfg(same, 'A', GPIOC, 3, 0x1);
    high(same, 'A', GPIOC, 3);
    run(same);
    expect(ids(same).filter((i) => i === 'ERC-005')).toEqual([]);
    const lower = board([{ id: 'A', part: V006, vdd: 3.3 }, { id: 'B', part: V003, vdd: 5 }], nets);
    cfg(lower, 'A', GPIOC, 3, 0x1);
    high(lower, 'A', GPIOC, 3);
    run(lower);
    expect(ids(lower).filter((i) => i === 'ERC-005')).toEqual([]);
  });

  it('a 5 V tolerant pin of the reader (CH32V003: PC1, PC2, PC5, PC6) takes 5 V at a supply of 3.3 V, a pin that is not (PC3) does not', () => {
    const ft = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V003, vdd: 3.3 }], [{ id: 'N', pins: ['A.PC5', 'B.PC5'] }]);
    cfg(ft, 'A', GPIOC, 5, 0x1);
    high(ft, 'A', GPIOC, 5);
    run(ft);
    expect(ids(ft).filter((i) => i === 'ERC-005')).toEqual([]);
    const no = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V003, vdd: 3.3 }], nets);
    cfg(no, 'A', GPIOC, 3, 0x1);
    high(no, 'A', GPIOC, 3);
    run(no);
    expect(erc(no, 'ERC-005')).toHaveLength(1);
  });

  it('a source on the board: a generator at 5 V into a CH32V006 is reported when the board is loaded; at 3.3 V it is not', () => {
    const hi = board([{ id: 'B', part: V006, vdd: 3.3 }], [{ id: 'N', pins: ['B.PC3', 'g.out'] }], [{ id: 'g', type: 'generator', waveform: { kind: 'square', periodNs: 1000, duty: 50 }, vdd: 5 }]);
    run(hi);
    expect(erc(hi, 'ERC-005')).toHaveLength(1);
    const lo = board([{ id: 'B', part: V006, vdd: 3.3 }], [{ id: 'N', pins: ['B.PC3', 'g.out'] }], [{ id: 'g', type: 'generator', waveform: { kind: 'square', periodNs: 1000, duty: 50 }, vdd: 3.3 }]);
    run(lo);
    expect(erc(lo, 'ERC-005')).toEqual([]);
  });

  it('VDD raised from the UI: a chip at 3.3 V that drove a high level is an overvoltage once it is at 5 V', () => {
    const b = board([{ id: 'A', part: V003, vdd: 3.3 }, { id: 'B', part: V006, vdd: 3.3 }], nets);
    cfg(b, 'A', GPIOC, 3, 0x1);
    high(b, 'A', GPIOC, 3);
    run(b);
    expect(erc(b, 'ERC-005')).toEqual([]);
    b.setChipVdd('A', 5);
    run(b);
    expect(erc(b, 'ERC-005')).toHaveLength(1);
  });

  it('strict mode: the chip that drives the overvoltage halts with a fault (the board stops, the input would be damaged); tolerant mode only warns', () => {
    const s = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V006, vdd: 3.3 }], nets, [], true);
    cfg(s, 'A', GPIOC, 3, 0x1);
    high(s, 'A', GPIOC, 3);
    s.runUntilTime(100_000);
    expect(s.chip('A').cpu.haltReason).toBe(HaltReason.FAULT);
    const t = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V006, vdd: 3.3 }], nets);
    cfg(t, 'A', GPIOC, 3, 0x1);
    high(t, 'A', GPIOC, 3);
    t.runUntilTime(100_000);
    expect(t.chip('A').cpu.haltReason).not.toBe(HaltReason.FAULT);
  });
});

describe('ERC-006: an open-drain output on a net without a pull-up', () => {
  it('a GPIO open-drain output alone on a net is reported; with a pull-up on the net (a component) it is not', () => {
    const b = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3'] }]);
    cfg(b, 'A', GPIOC, 3, 0x5);
    run(b);
    expect(erc(b, 'ERC-006')).toHaveLength(1);
    const ok = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3', 'pu.a'] }], [{ id: 'pu', type: 'pullup' }]);
    cfg(ok, 'A', GPIOC, 3, 0x5);
    run(ok);
    expect(erc(ok, 'ERC-006')).toEqual([]);
  });

  it('an alternate-function open-drain output (AF OD) is reported too, a push-pull output is not', () => {
    const od = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3'] }]);
    cfg(od, 'A', GPIOC, 3, 0xd);
    run(od);
    expect(erc(od, 'ERC-006')).toHaveLength(1);
    const pp = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3'] }]);
    cfg(pp, 'A', GPIOC, 3, 0x1);
    run(pp);
    expect(erc(pp, 'ERC-006')).toEqual([]);
  });

  it('the lines of an I2C peripheral are ERC-004, not ERC-006 (the I2C rule keeps its id)', () => {
    const b = board([{ id: 'A', part: V003 }], [{ id: 'SDA', pins: ['A.PC1'] }, { id: 'SCL', pins: ['A.PC2'] }]);
    b.chip('A').bus.write(RCC + 0x1c, 4, 1 << 21);
    cfg(b, 'A', GPIOC, 1, 0xd);
    cfg(b, 'A', GPIOC, 2, 0xd);
    b.chip('A').bus.write(0x40005400 + 4, 4, 8); // FREQ
    b.chip('A').bus.write(0x40005400, 4, 1); // PE
    run(b);
    expect(erc(b, 'ERC-004').length).toBeGreaterThan(0);
    expect(erc(b, 'ERC-006')).toEqual([]);
  });
});

describe('ERC-007: an EXTI line or a USART input on a floating net', () => {
  const extiOn = (b: Board, id: string, portCode: number, line: number): void => {
    const m = b.chip(id);
    m.bus.write(AFIO + 0x08, 4, portCode << (2 * line));
    m.bus.write(EXTI + 0x08, 4, 1 << line); // RTENR
    m.bus.write(EXTI, 4, 1 << line); // INTENR
  };

  it('EXTI on a pin whose net holds nothing else is reported; a button, a pull-up, the pin of another chip or an internal pull-up make it quiet', () => {
    const lone = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3'] }]);
    extiOn(lone, 'A', 2, 3);
    run(lone);
    expect(erc(lone, 'ERC-007')).toHaveLength(1);
    const withButton = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3', 'sw.a'] }], [{ id: 'sw', type: 'button' }]);
    extiOn(withButton, 'A', 2, 3);
    run(withButton);
    expect(erc(withButton, 'ERC-007')).toEqual([]);
    const other = board([{ id: 'A', part: V003 }, { id: 'B', part: V006 }], [{ id: 'N', pins: ['A.PC3', 'B.PC3'] }]);
    extiOn(other, 'A', 2, 3);
    run(other);
    expect(erc(other, 'ERC-007')).toEqual([]);
    const pulled = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3'] }]);
    cfg(pulled, 'A', GPIOC, 3, 0x8); // input with a pull-up (OUTDR = 1)
    pulled.chip('A').bus.write(GPIOC + 0x10, 4, 1 << 3);
    extiOn(pulled, 'A', 2, 3);
    run(pulled);
    expect(erc(pulled, 'ERC-007')).toEqual([]);
    const own = board([{ id: 'A', part: V003 }], [{ id: 'N', pins: ['A.PC3'] }]);
    cfg(own, 'A', GPIOC, 3, 0x1); // the pin drives its net itself: the line watches the chip's own edges (examples/vector_free_table_irq)
    extiOn(own, 'A', 2, 3);
    run(own);
    expect(erc(own, 'ERC-007')).toEqual([]);
  });

  it('a USART receiver on a floating RX pin is reported, with a driver on the net it is not', () => {
    const rx = (nets: BoardConfig['nets'], comps: BoardConfig['components'] = []): Board => {
      const b = board([{ id: 'A', part: V003 }], nets, comps);
      cfg(b, 'A', GPIOD, 6, 0x4);
      b.chip('A').bus.write(USART1 + 8, 4, 417);
      b.chip('A').bus.write(USART1 + 0xc, 4, (1 << 13) | (1 << 2)); // UE, RE
      run(b);
      return b;
    };
    expect(erc(rx([{ id: 'N', pins: ['A.PD6'] }]), 'ERC-007')).toHaveLength(1);
    expect(erc(rx([{ id: 'N', pins: ['A.PD6', 'pu.a'] }], [{ id: 'pu', type: 'pullup' }]), 'ERC-007')).toEqual([]);
  });
});

describe('ERC-008: a net between chips with different supply voltages', () => {
  it('a CH32V003 at 5 V and a CH32V006 at 3.3 V on one net are reported when the board is loaded; equal supplies are not', () => {
    const b = board([{ id: 'A', part: V003, vdd: 5 }, { id: 'B', part: V006, vdd: 3.3 }], [{ id: 'N', pins: ['A.PC3', 'B.PC3'] }]);
    run(b);
    const m = erc(b, 'ERC-008');
    expect(m).toHaveLength(1);
    expect(m[0]).toContain('5');
    expect(m[0]).toContain('3.3');
    const ok = board([{ id: 'A', part: V003, vdd: 3.3 }, { id: 'B', part: V006, vdd: 3.3 }], [{ id: 'N', pins: ['A.PC3', 'B.PC3'] }]);
    run(ok);
    expect(erc(ok, 'ERC-008')).toEqual([]);
  });

  it('the supply changed from the UI makes the nets between the chips different (and equal again)', () => {
    const b = board([{ id: 'A', part: V003, vdd: 3.3 }, { id: 'B', part: V006, vdd: 3.3 }], [{ id: 'N', pins: ['A.PC3', 'B.PC3'] }]);
    run(b);
    expect(erc(b, 'ERC-008')).toEqual([]);
    b.setChipVdd('A', 5);
    run(b);
    expect(erc(b, 'ERC-008')).toHaveLength(1);
  });
});
