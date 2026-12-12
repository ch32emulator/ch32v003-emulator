// M20: packages and the electrical rule check (ZADANI.md §5.13.2, §5.13.3, §6.10, A-049): GPIO that are not brought out, several GPIO bonded to
// one pin of the package, `board.json` 1 and 2, the part in snapshots and sessions, every rule, and that findings do not depend on the scheduler.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { parseBoardJson, specToBoardConfig } from '../src/board/boardConfig';
import { ERC_RULES, isErc } from '../src/board/erc';
import { partOf } from '../src/chips';
import type { WarningRecord } from '../src/assumptions';
import { HaltReason } from '../src/cpu/cpu';
import { Machine } from '../src/machine';
import { parseSession, sessionToText } from '../src/snapshot/session';
import { utf8Decode } from '../src/util/utf8';
import { describeBoard } from './helpers/compare';
import { firmware } from './helpers/machine';

const MS = 1_000_000;
const at = (name: string): number => partOf().chip.peripherals.find((p) => p.name === name)!.base;
const RCC = at('RCC');
const PP = 1, OD = 5, AF_PP = 9, AF_OD = 13, FLOATING = 4; // CNF:MODE nibbles of CFGLR (TRM 7.3.1.1)
const CFGLR = 0, INDR = 8, OUTDR = 0x0c, BSHR = 0x10;

/** A board whose chips stand in `j .`; the test writes the registers (like the firmware would) and lets the board run a little. */
function rig(parts: readonly (string | undefined)[], cfg: Partial<BoardConfig> = {}, chip: object = {}) {
  const board = new Board({ ...cfg, chips: parts.map((part, i) => ({ chipId: `c${i}`, timing: { model: 'instruction' as const }, ...(part !== undefined ? { part } : {}), ...chip })) });
  const w = (i: number, addr: number, v: number): void => board.chips[i]!.bus.write(addr, 4, v);
  const run = (): void => void board.runUntilTime(board.timeNs + 10_000);
  board.chips.forEach((c, i) => {
    c.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    w(i, RCC + 0x18, 0x7fff); // every APB2 clock
    w(i, RCC + 0x1c, 1 << 21); // I2C1
  });
  /** Configure pin `name`, e.g. `PD4`. */
  const pin = (i: number, name: string, nibble: number): void => {
    const base = at(`GPIO${name[1]}`) + CFGLR;
    const sh = 4 * Number(name[2]);
    w(i, base, (board.chips[i]!.bus.peek(base, 4) & ~(0xf << sh)) | (nibble << sh));
  };
  const level = (i: number, name: string, v: 0 | 1): void => w(i, at(`GPIO${name[1]}`) + BSHR, 1 << (Number(name[2]) + (v ? 0 : 16)));
  const read = (i: number, name: string): number => (board.chips[i]!.bus.peek(at(`GPIO${name[1]}`) + INDR, 4) >>> Number(name[2])) & 1;
  const erc = (): WarningRecord[] => {
    run();
    return board.warnings().filter((x) => isErc(x.id));
  };
  return { board, w, run, pin, level, read, erc };
}

describe('packages of the CH32V003 (datasheet V1.1 table 2-1)', () => {
  const missing = (part: string): string[] => ['PA1', 'PA2', ...Array.from({ length: 8 }, (_, i) => `PC${i}`), ...Array.from({ length: 8 }, (_, i) => `PD${i}`)].filter((g) => partOf(part).pinOf(g) === null);

  it('which GPIO are brought out', () => {
    expect(missing('CH32V003F4P6')).toEqual([]);
    expect(missing('CH32V003F4U6')).toEqual([]);
    expect(missing('CH32V003A4M6')).toEqual(['PC5', 'PD0', 'PD2', 'PD3']);
    expect(missing('CH32V003J4M6')).toEqual(['PC0', 'PC3', 'PC5', 'PC6', 'PC7', 'PD0', 'PD2', 'PD3', 'PD7']);
  });

  it('numbers of the pins, supplies and shared pins', () => {
    expect(partOf('CH32V003F4P6').package.pins).toHaveLength(20);
    expect(partOf('CH32V003A4M6').package.pins).toHaveLength(16);
    expect(partOf('CH32V003J4M6').package.pins).toHaveLength(8);
    expect(partOf('CH32V003F4P6').pinOf('PD4')!.number).toBe('1');
    expect(partOf('CH32V003F4U6').pinOf('PD4')!.number).toBe('18');
    expect(partOf('CH32V003A4M6').pinOf('PD4')!.number).toBe('8');
    expect(partOf('CH32V003J4M6').pinOf('PA1')).toEqual({ number: '1', gpio: ['PD6', 'PA1'], supply: null });
    expect(partOf('CH32V003J4M6').pinOf('PD4')).toEqual({ number: '8', gpio: ['PD1', 'PD4', 'PD5'], supply: null });
    expect(partOf('CH32V003J4M6').package.pins.filter((p) => p.supply !== null).map((p) => [p.number, p.supply])).toEqual([['2', 'VSS'], ['4', 'VDD']]);
  });
});

describe('a net and the package', () => {
  const j4 = (pins: string[], more: object = {}): unknown => ({ formatVersion: 2, chips: [{ id: 'u', part: 'CH32V003J4M6' }], nets: [{ id: 'N', pins }], ...more });

  it('a net on a GPIO that is not brought out is an error of loading, in board.json and for a Board', () => {
    expect(() => parseBoardJson(j4(['u.PD0']))).toThrow(/net "N": PD0 is not brought out in the package SOP8 of the CH32V003J4M6 \(chip "u"\)/);
    expect(() => new Board({ chips: [{ chipId: 'u', part: 'CH32V003J4M6' }], nets: [{ id: 'N', pins: ['u.PD0'] }] })).toThrow(/PD0 .*not brought out in the package SOP8/);
    expect(() => parseBoardJson(j4(['u.PA5']))).toThrow(/chip "u" has no pin "PA5" \(PA1–PA2, PC0–PC7, PD0–PD7\)/);
  });

  it('one GPIO names the whole shared pin; two nets on one pin are an error, two GPIO of the pin on one net are not', () => {
    const b = new Board(specToBoardConfig(parseBoardJson(j4(['u.PD4', 'u.PD5']))));
    const net = b.nets.net('N')!;
    for (const g of ['PD1', 'PD4', 'PD5']) expect(b.nets.pinNet(0, g)).toBe(net);
    expect(b.netList().find((n) => n.name === 'N')!.members).toEqual(['u.PD1', 'u.PD4', 'u.PD5']);
    expect(b.nets.pinNet(0, 'PD6')).toBe(b.nets.pinNet(0, 'PA1')); // pin 1, on no net of the board: a net of its own
    expect(b.nets.pinNet(0, 'PD6').name).toBe('chip0.pin1');
    const two: BoardConfig = { chips: [{ chipId: 'u', part: 'CH32V003J4M6' }], nets: [{ id: 'A', pins: ['u.PD4'] }, { id: 'B', pins: ['u.PD5'] }] };
    expect(() => new Board(two)).toThrow(/net "B": u\.PD5 is on pin 8 \(PD1 \+ PD4 \+ PD5\) of the CH32V003J4M6, which is already on the net "A"/);
    expect(() => new Board({ ...two, chips: [{ chipId: 'u' }] })).not.toThrow(); // on a TSSOP20 they are two pins
  });

  it('the pins as the UI shows them: number, sharing, not brought out; a pin that is not brought out cannot be forced', () => {
    const b = new Board({ chips: [{ chipId: 'u', part: 'CH32V003J4M6' }] });
    const pins = new Map(b.pinsView().chips[0]!.pins.map((p) => [p.name, p]));
    expect(pins.size).toBe(18);
    expect(pins.get('PD4')).toMatchObject({ lead: '8', shared: ['PD1', 'PD5'] });
    expect(pins.get('PC4')).toMatchObject({ lead: '7', shared: [] });
    expect(pins.get('PD0')).toMatchObject({ lead: null, shared: [] });
    expect(() => b.forcePin('u', 'PD0', '1')).toThrow(/not brought out/);
    expect(b.netList().flatMap((n) => n.members)).not.toContain('u.PD0');
  });
});

describe('several GPIO on one pin are one net', () => {
  it('all inputs read the level one output drives; two outputs with different levels are a short circuit explained by ERC-002', () => {
    const r = rig(['CH32V003J4M6']);
    r.pin(0, 'PD5', PP);
    r.level(0, 'PD5', 1);
    r.run();
    expect([r.read(0, 'PD4'), r.read(0, 'PD1')]).toEqual([1, 1]);
    r.level(0, 'PD5', 0);
    r.run();
    expect(r.read(0, 'PD4')).toBe(0);
    expect(r.board.warnings().some((w) => w.id === 'A-016')).toBe(false);
    r.level(0, 'PD5', 1);
    r.pin(0, 'PD4', PP);
    const found = r.erc().find((w) => w.id === 'ERC-002')!;
    expect(found.message).toContain('pin 8 of the package SOP8 of the CH32V003J4M6 is PD1 + PD4 + PD5: PD4 drives 0, PD5 drives 1');
    expect(r.board.warnings().some((w) => w.id === 'A-016' && w.message.includes('short circuit on net "chip0.pin8"'))).toBe(true);
  });

  it('the firmware of docs/boards/j4m6-conflict.json is reported, strict mode stops; the same program is clean on a TSSOP20', () => {
    const run = (part: string, strict = false): { b: Board; halt: number | null } => {
      const b = new Board({ chips: [{ chipId: 'u', part, strict }] });
      b.loadElf('u', firmware('j4m6_conflict.elf'));
      const r = b.runUntilTime(30 * MS);
      return { b, halt: r.reason === 'halted' ? r.haltReason : null };
    };
    const ids = (b: Board): string[] => [...new Set(b.warnings().map((w) => w.id))].filter((x) => isErc(x) || x === 'A-016').sort();
    expect(ids(run('CH32V003J4M6').b)).toEqual(['A-016', 'ERC-002', 'ERC-003']);
    expect(ids(run('CH32V003F4P6').b)).toEqual([]);
    expect(run('CH32V003J4M6', true).halt).toBe(HaltReason.FAULT); // the short circuit (A-016), not the rule check
  });

  it('the firmware without a conflict reads the button through both GPIO and has no finding', () => {
    const file = path.resolve(import.meta.dirname, '../../../docs/boards/j4m6-shared-pins.json');
    const b = new Board(specToBoardConfig(parseBoardJson(readFileSync(file, 'utf8'))));
    b.loadElf('chip0', firmware('j4m6_pins.elf'));
    b.runUntilTime(20 * MS);
    b.setButton('sw1', true);
    b.runUntilTime(50 * MS);
    expect(utf8Decode(b.takeConfirmedOutput().flatMap((o) => [...o.bytes]))).toBe('pin 8: PD4=1 PD5=1\npin 8: PD4=0 PD5=0\n');
    expect(b.warnings().filter((w) => isErc(w.id))).toEqual([]);
  });

  it('one write that swaps two GPIO of a pin is no conflict in between', () => {
    const r = rig(['CH32V003J4M6']);
    r.w(0, at('GPIOD') + OUTDR, (1 << 4) | (1 << 5));
    r.w(0, at('GPIOD') + CFGLR, (0x44444444 & ~(0xff << 16)) | (PP << 16) | (PP << 20));
    r.w(0, at('GPIOD') + OUTDR, 0); // both fall at once
    expect(r.erc().map((w) => w.id)).toEqual(['ERC-003']);
    expect(r.board.warnings().some((w) => w.id === 'A-016')).toBe(false);
  });
});

describe('electrical rules', () => {
  it('ERC-001: an output on a GPIO that is not brought out (PC5 of the A4M6); the chip itself still sees its pad', () => {
    const r = rig(['CH32V003A4M6']);
    r.pin(0, 'PC5', PP);
    r.level(0, 'PC5', 1);
    const e = r.erc();
    expect(e.map((w) => [w.id, w.chipId])).toEqual([['ERC-001', 'c0']]);
    expect(e[0]!.message).toBe('PC5 is configured as an output, but it is not brought out in the package SOP16 of the CH32V003A4M6: it drives nothing outside the chip');
    expect(r.read(0, 'PC5')).toBe(1);
    const full = rig([undefined]);
    full.pin(0, 'PC5', PP);
    expect(full.erc()).toEqual([]);
  });

  it('ERC-001: EXTI on a GPIO that is not brought out, when the line is really enabled', () => {
    const r = rig(['CH32V003A4M6']);
    r.w(0, at('AFIO') + 8, 3 << (2 * 2)); // EXTI2 = PD2
    r.w(0, at('EXTI') + 8, 1 << 2); // rising edge
    expect(r.erc()).toEqual([]);
    r.w(0, at('EXTI') + 0, 1 << 2); // interrupt enabled
    expect(r.erc().map((w) => w.message)).toEqual(['EXTI line 2 listens to PD2, which is not brought out in the package SOP16 of the CH32V003A4M6: nothing outside the chip can trigger it']);
  });

  it('findings are de-duplicated by the pin, not by the instruction', () => {
    const r = rig(['CH32V003J4M6']);
    for (const p of ['PD2', 'PC7', 'PD2', 'PC7']) {
      r.pin(0, p, PP);
      r.pin(0, p, FLOATING);
    }
    expect(r.erc().map((w) => [w.subject, w.count])).toEqual([['PD2 output', 2], ['PC7 output', 2]]);
  });

  it('ERC-003: an output on the pin of SWIO, only where the pin is shared', () => {
    const r = rig(['CH32V003J4M6', 'CH32V003F4P6']);
    r.pin(0, 'PD5', AF_PP);
    r.pin(1, 'PD5', AF_PP);
    r.pin(1, 'PD1', PP);
    expect(r.erc().map((w) => [w.id, w.chipId])).toEqual([['ERC-003', 'c0']]);
  });

  const I2C_PINS = { SCL: 'PC2', SDA: 'PC1' };
  const i2cOn = (r: ReturnType<typeof rig>, i: number, order: 'pins first' | 'peripheral first'): void => {
    const pins = (): void => {
      r.pin(i, I2C_PINS.SCL, AF_OD);
      r.pin(i, I2C_PINS.SDA, AF_OD);
    };
    if (order === 'pins first') pins();
    r.w(i, at('I2C1'), 1); // PE
    if (order !== 'pins first') pins();
  };

  it.each(['pins first', 'peripheral first'] as const)('ERC-004: the lines of an enabled I2C1 without a pull-up (%s)', (order) => {
    const r = rig([undefined], { nets: [{ id: 'SCL', pins: ['c0.PC2'] }, { id: 'SDA', pins: ['c0.PC1', 'pu.a'] }], components: [{ id: 'pu', type: 'pullup' }] });
    expect(r.erc()).toEqual([]); // the pins can be anything until the peripheral uses them
    i2cOn(r, 0, order);
    const e = r.erc();
    expect(e.map((w) => w.id)).toEqual(['ERC-004']);
    expect(e[0]!.message).toContain('SCL (PC2, net "SCL") has no pull-up');
    r.pin(0, 'PC3', OD); // an open-drain output that is no I2C line: the rule of M23 (ERC-006), not this one
    expect(r.erc().map((w) => w.id)).toEqual(['ERC-004', 'ERC-006']);
  });

  it('ERC-004: an I2C device on a net without a pull-up is found from the board file alone, once per net', () => {
    const dev = { id: 'ee', type: 'i2c-eeprom' };
    const nets = [{ id: 'SCL', pins: ['c0.PC2', 'ee.scl'] }, { id: 'SDA', pins: ['c0.PC1', 'ee.sda'] }];
    const spec = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../docs/boards/i2c-eeprom.json'), 'utf8')) as { components: Array<{ id: string; type: string }> };
    dev.type = spec.components.find((c) => c.type.includes('24c') || c.type.includes('eeprom'))!.type;
    const r = rig([undefined], { nets, components: [dev] });
    expect(r.erc().map((w) => [w.id, w.chipId, w.subject])).toEqual([['ERC-004', undefined, 'net SCL'], ['ERC-004', undefined, 'net SDA']]);
    i2cOn(r, 0, 'pins first');
    expect(r.erc()).toHaveLength(2);
  });

  it('every rule has an id, a title and a source, and an example board has no finding', () => {
    expect(new Set(ERC_RULES.map((x) => x.id)).size).toBe(ERC_RULES.length);
    for (const x of ERC_RULES) {
      expect(x.id).toMatch(/^ERC-\d{3}$/);
      expect(x.title.length * x.ref.length).toBeGreaterThan(0);
    }
    const file = path.resolve(import.meta.dirname, '../../../docs/boards/i2c-sensor.json');
    const spec = parseBoardJson(readFileSync(file, 'utf8'));
    const b = new Board(specToBoardConfig(spec));
    spec.chips.forEach((c) => b.loadElf(c.id, firmware(path.basename(c.firmware!))));
    b.runUntilTime(10 * MS);
    expect(b.warnings().filter((w) => isErc(w.id))).toEqual([]);
  });
});

describe('findings and the schedulers', () => {
  it('causal = lockstep, with stops and the way back: the same boards, the same warnings', () => {
    const run = (scheduler: 'causal' | 'lockstep', batchNs: number): { b: Board; w: unknown } => {
      const b = new Board({
        scheduler, batchNs, reverse: { intervalNs: MS },
        chips: [{ chipId: 'A', part: 'CH32V003J4M6' }, { chipId: 'B', part: 'CH32V003A4M6' }, { chipId: 'C', part: 'CH32V003J4M6' }],
        nets: [{ id: 'X', pins: ['A.PD4', 'B.PD4'] }, { id: 'Y', pins: ['B.PC4', 'C.PC4'] }],
      });
      b.loadElf('A', firmware('j4m6_conflict.elf'));
      b.loadElf('B', firmware('tim2_pwm.elf'));
      b.loadElf('C', firmware('j4m6_pins.elf'));
      b.runUntilTime(12 * MS);
      return { b, w: b.warnings().filter((x) => isErc(x.id)) };
    };
    const a = run('causal', MS);
    const l = run('lockstep', MS);
    const c = run('causal', 333_000);
    expect((a.w as WarningRecord[]).length).toBeGreaterThanOrEqual(2);
    expect(l.w).toEqual(a.w);
    expect(c.w).toEqual(a.w);
    expect(describeBoard(l.b)).toEqual(describeBoard(a.b));
    // back before the first finding there is none, forward again there are the same ones
    a.b.halt();
    a.b.seek(0);
    expect(a.b.chips.flatMap((x) => x.warnings.records.filter((y) => isErc(y.id)))).toEqual([]);
    a.b.resume();
    a.b.runUntilTime(12 * MS);
    expect(a.b.warnings().filter((x) => isErc(x.id))).toEqual(a.w);
  }, 120_000);
});

describe('the part in files and snapshots', () => {
  it('board.json 1 is read as before: the default part, the same run as version 2', () => {
    const data = { chips: [{ id: 'a' }], nets: [{ id: 'L', pins: ['a.PD0', 'led.a'] }], components: [{ id: 'led', type: 'led' }] };
    const run = (d: object): Board => {
      const b = new Board(specToBoardConfig(parseBoardJson(d)));
      b.loadElf('a', firmware('lesson_blink.elf'));
      b.runUntilTime(5 * MS);
      return b;
    };
    const one = run({ formatVersion: 1, ...data });
    expect(one.chips[0]!.part.name).toBe('CH32V003F4P6');
    expect(describeBoard(run({ formatVersion: 2, ...data }))).toEqual(describeBoard(one));
    expect(describeBoard(run({ formatVersion: 2, ...data, chips: [{ id: 'a', part: 'CH32V003F4P6' }] }))).toEqual(describeBoard(one));
    expect(() => parseBoardJson({ formatVersion: 1, chips: [{ id: 'a', part: 'CH32V003J4M6' }] })).toThrow(/"part" needs formatVersion 2/);
    expect(() => parseBoardJson({ formatVersion: 2, chips: [{ id: 'a', part: 'ATtiny85' }] })).toThrow(/chip "a": unknown part "ATtiny85" \(known: CH32V003F4P6, /);
  });

  it('a snapshot and a session belong to a part', () => {
    const j = new Machine({ part: 'CH32V003J4M6' });
    expect(() => new Machine().loadState(j.saveState())).toThrow(/the snapshot belongs to a CH32V003J4M6, this chip is a CH32V003F4P6/);
    const b = new Board({ chips: [{ chipId: 'u', part: 'CH32V003J4M6' }], reverse: true });
    b.loadElf('u', firmware('j4m6_pins.elf'));
    b.runUntilTime(5 * MS);
    const s = parseSession(sessionToText(b.exportSession({ embedFirmware: true })));
    expect(s.chips[0]!.part).toBe('CH32V003J4M6');
    const again = Board.fromSession(s);
    expect(again.chips[0]!.part.name).toBe('CH32V003J4M6');
    again.runUntilTime(5 * MS);
    expect(describeBoard(again)).toEqual(describeBoard(b));
    expect(() => Board.fromSession({ ...s, chips: s.chips.map((c) => ({ ...c, part: 'CH32V003A4M6' })) })).toThrow(/recorded with a CH32V003A4M6, this board has a CH32V003J4M6/);
    expect(() => Board.fromSession({ ...s, chips: s.chips.map((c) => ({ ...c, part: 'CH32V006F8P6' })) })).toThrow(/this build does not know the part "CH32V006F8P6"/);
  });
});
