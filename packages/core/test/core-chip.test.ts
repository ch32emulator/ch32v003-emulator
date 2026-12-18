// M16, docs/PRUZKUM-PERIFERII.md 8: the core, the exceptions, the PFIC, lockup and reset, the power-on and the debug module, against the chip. `firmware/probe_core_a` (three parts:
// instructions; exceptions and accesses outside the memory; PFIC) and `probe_core_b` (parts 1 and 3: lockup and resets; the debug module; part 2: the cold start) run in the emulator and
// their lines are compared with the captures of both boards (calibration/2026-12-18/, two runs each). Lines `val.…` are times and are compared loosely or listed with the reason.
// What the emulator does differently on purpose or cannot know is listed with its reason (docs/CORE.md, "Co emulátor nedělá").
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CpuState, HaltReason } from '../src/cpu/cpu';
import { utf8Decode } from '../src/util/utf8';
import { firmware } from './helpers/machine';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'] as const;
const PARTS = ['a1', 'a2', 'a3', 'b1', 'b3'] as const;
type Part = (typeof PARTS)[number];
type Cases = Map<string, string>;

/** The parts of a text, each up to its END: name → values; a name that comes again gets a `'`. */
function parts(text: string): Cases[] {
  return text.split('COREPROBE.END').slice(0, -1).map((part) => {
    const out: Cases = new Map();
    let last = '';
    for (const line of part.split(/\r?\n/)) {
      if (!line.startsWith('COREPROBE ') || line.includes('uid=')) continue;
      const rest = line.trim().slice('COREPROBE '.length);
      const space = rest.indexOf(' ');
      if (rest.startsWith('+')) { // the rest of a long line (print_log of core.h)
        out.set(last, `${out.get(last)!} ${rest.slice(1).trim()}`);
        continue;
      }
      let name = space < 0 ? rest : rest.slice(0, space);
      while (out.has(name)) name += "'";
      out.set(name, space < 0 ? '' : rest.slice(space + 1).trim());
      last = name;
    }
    return out;
  });
}
const files = new Map<string, Cases[]>();
/** The two runs of a part on a board: probe-core-a holds a1 a2 a3 a1 a2 a3, probe-core-b holds b1 b3 b1 b3. */
function capture(part: Part, uid: string): [Cases, Cases] {
  const key = `${part[0]}-${uid}`;
  let all = files.get(key);
  if (all === undefined) {
    all = parts(readFileSync(path.join(here, `../../../calibration/2026-12-18/probe-core-${key}.log`), 'utf8'));
    expect(all, key).toHaveLength(part[0] === 'a' ? 6 : 4);
    files.set(key, all);
  }
  const per = part[0] === 'a' ? 3 : 2;
  const i = part[0] === 'a' ? Number(part[1]) - 1 : part === 'b1' ? 0 : 1;
  return [all[i]!, all[i + per]!];
}

function boardWith(elf: string): { board: Board; text: () => string } {
  const board = new Board({ chips: [{ timing: { model: 'calibrated' } }] });
  const m = board.chips[0]!;
  m.loadElf(firmware(elf));
  const bytes: number[] = [];
  const text = (): string => {
    for (const o of board.takeConfirmedOutput()) bytes.push(...o.bytes);
    return utf8Decode(bytes);
  };
  return { board, text };
}

function runProbe(part: Part): Cases {
  const { board, text } = boardWith(`probe_core_${part}.elf`);
  // B3 (part a2): ebreak with the programmer raises exception 3 on the chip; the profile dev of the emulator halts the board there (ZADANI.md §5.9, expected difference 7, checked below)
  board.chips[0]!.cpu.haltOnEbreak = false;
  let ms = 0;
  while (!text().includes('COREPROBE.END')) {
    if (ms > 120_000 || /DIED|LOST/.test(text())) throw new Error(`probe_core_${part} did not finish:\n` + text().slice(-400));
    expect(board.runUntilTime((ms += 50) * MS).reason).toBe('batch');
  }
  return parts(text())[0]!;
}

const DEBUGGER = 'what the programmer leaves in the debug registers (DBGMCU_CR = 0x300, DMDATA0/1) is not emulated: the emulator is the debug host itself';
const STALE = 'an address without a register reads what was last on the bus of the chip; the emulator reads 0 (docs/CORE.md)';
const ROM = 'the debug module of the chip has a program memory at 0xe0000000 (code of the debugger); the emulator reads 0 there';
const BOOT = 'the system flash holds the boot loader of WCH, which the emulator has not (it reads 0xff there, W-BOOT)';
const TIMING = 'a count of cycles or instructions of the timing model; the order is the same (docs/ukoly/U2A-nalezy.md, "Vrátit se při změně časování")';
const OLD = 'P22 a: the chip executes the old instruction in the code word behind the store, the emulator the new one and warns (W-SMC)';
const MISALIGNED = 'HPE with a misaligned sp: the chip stacks the words aligned but takes back other values at the mret; the emulator restores them right and warns (W-HPE-SP)';
const TAIL = 'tail-chaining with HPE: the chip enters the second handler while the registers of the first come back, a0 still holds what the first left there; the emulator restores them all first';
/** The lines that stay different, with the reason and what the emulator prints. Everything else has to be equal. */
const DIFFERENT: Record<string, { why: string; emulator: string }> = {
  // a1: A3; the SysTick of the case before may match while this one is set up, depending on how long the printing took (the host of the emulator answers in 1 µs, minichlink in 2 ms)
  "a3''''''''''": { why: 'the SysTick of the previous case matches while this one is set up: it depends on how long its line took to print', emulator: '30230073 b:p9:1:-:0' },
  // a2
  'a4.0': { why: OLD, emulator: '11111111' },
  'a4.1': { why: OLD, emulator: '11111111' },
  'a4.2': { why: OLD, emulator: '11111111' },
  'a4.6': { why: OLD, emulator: '11111111' },
  'b1.sys': { why: BOOT, emulator: '1ffff780' },
  'b4.8': { why: 'the bytes in front of the electronic signature (factory data of WCH) are not emulated', emulator: '1ffff7c0 0' },
  'b4.15': { why: STALE, emulator: '30000000 0' },
  'b4.30': { why: ROM, emulator: 'e0000000 0' },
  'b4.34': { why: 'the registers of the SysTick show up again every 256 bytes on the chip; the emulator has them once', emulator: 'e000f100 0' },
  'b4.44': { why: BOOT, emulator: '1ffff000 ffffffff' },
  'b4.50': { why: STALE, emulator: '30000004 0' },
  'b4.51': { why: STALE, emulator: '3ffffffc 0' },
  'b4.59': { why: ROM, emulator: 'e0000100 0' },
  'b4.store': { why: STALE, emulator: '0 0 0 0 8000 !700 8000 !700 !700 !700' },
  'b6.4': { why: TIMING, emulator: '30453162 65493169 31493169 45316265 32493169 45316265' },
  'b6.5': { why: TIMING, emulator: '30453162 65493169 31493169 45316265 32493169 45316265' },
  'b7.1': { why: MISALIGNED, emulator: 'b 28 1 0 30' },
  'b7.regs.1': { why: MISALIGNED, emulator: '11 11 11 11 11 11 11 11 11 11' },
  'b7.regs.4': { why: `${STALE} (the frame of HPE below the SRAM)`, emulator: '1fffffd4 0 0 0 0 0 0 0 0 0' },
  // a3
  'c5.wfi.2': { why: `${TIMING}: the chip runs two more instructions behind the write that switches MIE on, so the wfi behind it sees the interrupt and does not sleep`, emulator: '51 49316953 3173' },
  'c6.mie': { why: TIMING, emulator: '400000fe 400000ff 100 ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff' },
  'c6.irer': { why: TIMING, emulator: '400000fe 400000ff 100 101 101 ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff' },
  'c6.stie': { why: TIMING, emulator: '400000fe 400000ff 100 101 101 102 ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff' },
  'c6.thr': { why: TIMING, emulator: '400000fe 400000ff 100 101 101 ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff' },
  'c6.on': { why: TIMING, emulator: '101 101 101 101 102 103 104 105 106 107 108 109 10a 10b 10c 10d 10e 10f 110 111 ff ff ff ff ff ff ff ff' },
  'c7.1': { why: TAIL, emulator: 'b 1111 4444 1111 4444' },
  'c7.3': { why: TIMING, emulator: '53317349 509 53317349 609 53317349 709 49336953 8ff 49336953 8ff 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909' },
  'c7.4': { why: TIMING, emulator: '53317349 509 53317349 609 53317349 709 53317349 808 53317349 808 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909 49316953 909' },
  // b1: D4, one instruction behind the write of SYSRESET
  'd4.0': { why: `${TIMING}: the chip runs one more instruction behind the store that resets it`, emulator: '0 0 0 0 0 0 0 0 0 0' },
  'd4.1': { why: `${TIMING}: the chip runs one more instruction behind the store that resets it`, emulator: '0 0 0 0 0 0 0 0 0 0' },
  'd4.2': { why: `${TIMING}: the chip runs one more instruction behind the store that resets it`, emulator: '0 0 0 0 0 0 0 0 0 77' },
  // b3
  'e3.dbgmcu': { why: DEBUGGER, emulator: '0' },
};
/** Lines whose values the chip decides by itself (the same on both boards and runs is not required). */
const FOUND = /^(start|e2\.scan|b4\.sysend|d6\.)/;
const NOT_EMULATED: ReadonlyArray<readonly [RegExp, string]> = [];

describe('firmware/probe_core_a and probe_core_b: both boards', () => {
  it('both runs of a board print the same, the boards print the same', () => {
    for (const part of PARTS) {
      const first = capture(part, BOARDS[0])[0];
      for (const b of BOARDS) {
        const [one, two] = capture(part, b);
        for (const c of [one, two]) expect([...c.keys()], `${part} ${b}`).toEqual([...first.keys()]);
        for (const [name, v] of one) {
          if (name.startsWith('val.') || FOUND.test(name)) continue;
          expect(two.get(name), `${part} ${b} ${name}`).toBe(v);
          expect(v, `${part} ${b} ${name}: board A ${first.get(name)}`).toBe(first.get(name));
        }
      }
    }
  });
});

for (const part of PARTS) {
  describe(`firmware/probe_core_${part}: the emulator against the chip`, () => {
    it('the same lines, except for those listed with their reason', { timeout: 900_000 }, () => {
      const got = runProbe(part);
      const wrong: string[] = [];
      for (const b of BOARDS) for (const chip of capture(part, b)) {
        expect([...got.keys()]).toEqual([...chip.keys()]);
        for (const [name, v] of chip) {
          const mine = got.get(name)!;
          if (name.startsWith('val.') || FOUND.test(name)) continue;
          const d = DIFFERENT[name];
          if (d !== undefined) {
            if (mine !== d.emulator) wrong.push(`${name}: the emulator prints ${mine}, listed ${d.emulator}`);
            if (v === d.emulator) wrong.push(`${name} is equal now: take it off the list`);
            continue;
          }
          if (NOT_EMULATED.some(([p]) => p.test(name))) continue;
          if (mine !== v) wrong.push(`${name}: chip ${v} | emulator ${mine}`);
        }
      }
      expect([...new Set(wrong)]).toEqual([]);
    });
  });
}

describe('the order that P20 a transfers (probe_core_a c6)', () => {
  it('a handler may still start behind a store to IRER or ITHRESDR that switched its interrupt off, never behind csrc mstatus', { timeout: 300_000 }, () => {
    const got = runProbe('a3');
    const after = (name: string): boolean => got.get(name)!.split(' ').some((x) => x !== 'ff' && Number.parseInt(x, 16) >= 0x101 && Number.parseInt(x, 16) < 0x200);
    expect(after('c6.irer')).toBe(true);
    expect(after('c6.thr')).toBe(true);
    expect(after('c6.stie')).toBe(true);
    expect(after('c6.mie')).toBe(false);
    for (const uid of BOARDS) for (const chip of capture('a3', uid)) {
      for (const n of ['c6.irer', 'c6.thr', 'c6.stie']) expect(chip.get(n)!.split(' ').some((x) => x === '101'), `${uid} ${n}`).toBe(true);
      expect(chip.get('c6.mie')!.split(' ').some((x) => x === '101')).toBe(false);
    }
  });
});

describe('ebreak with a debugger (B3, expected difference 7)', () => {
  it('the profile dev halts the board at the ebreak; the chip raises exception 3 (b3 of the capture)', { timeout: 300_000 }, () => {
    for (const uid of BOARDS) for (const chip of capture('a2', uid)) expect(chip.get('b3')).toBe('3 0 3 0 3 0 3 0');
    const { board } = boardWith('probe_core_a2.elf');
    const m = board.chips[0]!;
    let ms = 0;
    while (m.cpu.state !== CpuState.HALTED && ms < 60_000) board.runUntilTime((ms += 50) * MS);
    expect(m.cpu.state).toBe(CpuState.HALTED);
    expect(m.cpu.haltReason).toBe(HaltReason.EBREAK);
  });
});

describe('firmware/probe_core_b2: the cold start (D6)', () => {
  const cold = (uid: string): Cases[] => parts(readFileSync(path.join(here, `../../../calibration/2026-12-18/probe-core-b2-${uid}.log`), 'utf8'));
  /** The fields that do not depend on what the boot loader and the power-on leave: RSTSCKR, EXTEN_CTR, mstatus, mtvec, INTSYSCR, DBGMCU_CR, dcsr, ebreak and c.ebreak. */
  const fixed = (c: Cases, n: string): string => {
    const csr = c.get(`d6.${n}.csr`)!.split(' ');
    const regs = c.get(`d6.${n}.regs`)!.split(' ');
    const more = c.get(`d6.${n}.more`)!.split(' ');
    return [regs[0], regs[1], csr[0], csr[1], csr[5], csr[6], csr[7]!.replace(/^40000083$/, '40000003'), more[0], more[1], more[8]].join(' ');
  };
  it('both boards: five cold starts and the attached ones', () => {
    for (const uid of BOARDS) {
      const c = cold(uid);
      expect(c).toHaveLength(2);
      for (let i = 0; i < 5; i++) expect(fixed(c[1]!, `cold${i}`), `${uid} cold${i}`).toBe('10000000 40 1800 0 0 0 40000003 300 300 1');
      expect(fixed(c[1]!, 'attached')).toBe('10000000 40 1800 0 0 300 400000c3 300 300 0');
    }
  });
  it('the emulator: the same fields behind a power-on without the debugger', { timeout: 300_000 }, () => {
    const { board, text } = boardWith('probe_core_b2.elf');
    const m = board.chips[0]!;
    m.cpu.haltOnEbreak = false;
    let ms = 0;
    const go = (until: () => boolean): void => {
      while (!until()) {
        if (ms > 120_000) throw new Error('probe_core_b2 did not finish:\n' + text().slice(-400));
        board.runUntilTime((ms += 20) * MS);
      }
    };
    go(() => text().includes('COREPROBE.END'));
    // the last word of a record is written last (the bench waits 3 s behind the power-on)
    const kept = (n: number): boolean => m.bus.peek(0x08003800 + 192 * n + 4 * 47, 4) !== 0xffffffff;
    for (let i = 0; i < 5; i++) {
      m.powerOn();
      m.setDebuggerAttached(false);
      m.cpu.haltOnEbreak = false;
      go(() => kept(i));
    }
    m.setDebuggerAttached(true);
    m.cpu.haltOnEbreak = false;
    m.resetChip('software');
    const before = text().length;
    go(() => text().slice(before).includes('COREPROBE.END'));
    const got = parts(text().slice(before))[0]!;
    for (let i = 0; i < 5; i++) expect(fixed(got, `cold${i}`), `cold${i}`).toBe('10000000 40 1800 0 0 0 40000003 300 300 1');
  });
});
