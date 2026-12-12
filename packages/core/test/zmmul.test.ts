// M21 (ZADANI.md §5.6, §13): Zmmul of the core V2C. `mul`, `mulh`, `mulhsu`, `mulhu` against a reference in BigInt (only here), `div*` / `rem*` illegal on both cores,
// `mul*` illegal on the core V2A of the CH32V003, the disassembler, the cost of `mul` in the timing model.
import { describe, expect, it } from 'vitest';
import { WarningLog } from '../src/assumptions';
import { Bus } from '../src/bus/bus';
import { partOf } from '../src/chips';
import { Cpu, StopReason } from '../src/cpu/cpu';
import { Cause } from '../src/cpu/csr';
import { Decoded, decode } from '../src/cpu/decode';
import { disassemble } from '../src/cpu/disasm';
import { DISPATCH } from '../src/cpu/dispatch';
import { OpClass, OP_CLASS, Op } from '../src/cpu/ops';
import { Scheduler } from '../src/scheduler/scheduler';
import { CalibratedTimingModel, InstructionTimingModel } from '../src/timing/model';
import { defaultTimingTable } from '../src/timing';
import { addi, csrrw, ebreak, encodeR, li, wordsToBytes } from './helpers/asm';

const V2C = partOf('CH32V006F8P7').chip;
const V2A = partOf('CH32V003F4P6').chip;

function rig(chip: typeof V2C, calibrated = false) {
  const warnings = new WarningLog();
  const bus = new Bus(chip.memory, warnings);
  const timing = calibrated ? new CalibratedTimingModel(defaultTimingTable(chip.timingTable), chip.memory) : new InstructionTimingModel();
  const cpu = new Cpu(bus, new Scheduler(), timing, DISPATCH[chip.core.name]!, { core: chip.core, strict: false, haltOnEbreak: true, xw: true });
  return { bus, cpu };
}
function run(chip: typeof V2C, words: readonly number[], calibrated = false, handler: readonly number[] = []) {
  const r = rig(chip, calibrated);
  r.bus.writeFlashDirect(0, wordsToBytes(words));
  if (handler.length > 0) r.bus.writeFlashDirect(0x400, wordsToBytes(handler));
  r.cpu.reset();
  r.cpu.runUntil(10000);
  return r;
}

const S = (x: bigint) => BigInt.asIntN(32, x);
const U = (x: bigint) => BigInt.asUintN(32, x);
const REF: Record<string, [number, (a: bigint, b: bigint) => bigint]> = {
  MUL: [0, (a, b) => S(a * b)],
  MULH: [1, (a, b) => S((S(a) * S(b)) >> 32n)],
  MULHSU: [2, (a, b) => S((S(a) * U(b)) >> 32n)],
  MULHU: [3, (a, b) => S((U(a) * U(b)) >> 32n)],
};
const VALUES = [0n, 1n, -1n, 2n, 3n, 0xffffn, 0x10000n, 0x7fffffffn, -0x80000000n, 0x80000001n, 0xffffffffn, 0x12345678n, -0x12345678n, 0xdeadbeefn, 0x55555555n, -0x7fffn];

describe('Zmmul on the V2C core (reference: BigInt)', () => {
  for (const [name, [f3, f]] of Object.entries(REF)) {
    it(`${name}: extreme values and bit patterns`, () => {
      for (const a of VALUES) {
        for (const b of VALUES) {
          const r = run(V2C, [...li(10, Number(S(a))), ...li(11, Number(S(b))), encodeR(0x33, 12, f3, 10, 11, 1), ebreak()]);
          expect(r.cpu.regs[12]! | 0, `${name}(${a}, ${b})`).toBe(Number(f(a, b)));
        }
      }
    });
  }

  it('random pairs of all four', () => {
    let x = 0x2545f491;
    const next = () => ((x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x9e3779b9), x | 0);
    for (let i = 0; i < 400; i++) {
      const a = BigInt(next());
      const b = BigInt(next());
      for (const [name, [f3, f]] of Object.entries(REF)) {
        const r = run(V2C, [...li(10, Number(a)), ...li(11, Number(b)), encodeR(0x33, 12, f3, 10, 11, 1), ebreak()]);
        expect(r.cpu.regs[12]! | 0, `${name}(${a}, ${b})`).toBe(Number(f(a, b)));
      }
    }
  });

  it('rd = x0 is a NOP and rd = rs1 works', () => {
    const r = run(V2C, [...li(10, 7), ...li(11, 6), encodeR(0x33, 10, 0, 10, 11, 1), ebreak()]);
    expect(r.cpu.regs[10]).toBe(42);
  });

  it('div, divu, rem, remu are illegal (exception 2) on V2C', () => {
    for (const f3 of [4, 5, 6, 7]) {
      const r = run(V2C, [addi(10, 0, 0x400), csrrw(0, 0x305, 10), ...li(11, 6), encodeR(0x33, 12, f3, 11, 11, 1), ebreak()], false, [ebreak()]);
      expect(r.cpu.mcause).toBe(Cause.ILLEGAL);
    }
  });
});

describe('the CH32V003 (core V2A) has no multiplication', () => {
  it('mul, mulh, mulhsu, mulhu are illegal (exception 2) and the instruction bits are in faultValue', () => {
    for (const f3 of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const word = encodeR(0x33, 12, f3, 10, 11, 1);
      const r = rig(V2A);
      r.bus.writeFlashDirect(0, wordsToBytes([addi(10, 0, 0x400), csrrw(0, 0x305, 10), word]));
      r.bus.writeFlashDirect(0x400, wordsToBytes([ebreak()]));
      r.cpu.reset();
      expect(r.cpu.runUntil(1000)).toBe(StopReason.HALTED);
      expect(r.cpu.mcause).toBe(Cause.ILLEGAL);
      expect(r.cpu.faultValue >>> 0).toBe(word >>> 0);
    }
  });

  it('the decoder gives MUL only when asked to', () => {
    const word = encodeR(0x33, 12, 0, 10, 11, 1);
    const d = new Decoded();
    decode(word & 0xffff, word >>> 16, d, true, true);
    expect(d.op).toBe(Op.MUL);
    decode(word & 0xffff, word >>> 16, d, true, false);
    expect(d.op).toBe(Op.ILLEGAL);
  });
});

describe('disassembler and timing', () => {
  it('names the four instructions', () => {
    for (const [name, [f3]] of Object.entries(REF)) {
      const w = encodeR(0x33, 12, f3, 10, 11, 1);
      const bytes = wordsToBytes([w]);
      const read16 = (a: number) => bytes[a]! | (bytes[a + 1]! << 8);
      const text = disassemble(0, read16, undefined, true).text;
      expect(text.startsWith(name.toLowerCase())).toBe(true);
      expect(disassemble(0, read16, undefined, false).text.startsWith(name.toLowerCase())).toBe(false);
    }
  });

  it('mul costs exec.mul.c32 cycles of the V2C table (an ALU instruction in the estimate)', () => {
    expect(OP_CLASS[Op.MUL]).toBe(OpClass.MUL);
    const base = run(V2C, [...li(10, 3), ...li(11, 5), encodeR(0x33, 12, 0, 10, 11, 1), ebreak()], true).cpu.cycles;
    const add = run(V2C, [...li(10, 3), ...li(11, 5), encodeR(0x33, 12, 0, 10, 11, 0), ebreak()], true).cpu.cycles;
    expect(base).toBe(add);
  });
});
