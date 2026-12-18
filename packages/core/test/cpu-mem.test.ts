import { describe, expect, it } from 'vitest';
import { Op } from '../src/cpu/ops';
import { CpuState, HaltReason, StopReason } from '../src/cpu/cpu';
import { Cause } from '../src/cpu/csr';
import { addi, ebreak, encode, halvesToBytes, li, lw, sw, wordsToBytes } from './helpers/asm';
import { RAM_BASE, loadBytes, loadWords, makeRig, reg, runProgram } from './helpers/harness';
import { TestPeripheral } from './helpers/periph';

describe('loads and stores to SRAM', () => {
  it('store/load all widths with sign and zero extension', () => {
    // a5 = RAM base, a0 = 0xFEDCBA98
    const rig = runProgram([
      ...li(15, RAM_BASE),
      ...li(10, 0xfedcba98 | 0),
      sw(10, 15, 0),
      encode(Op.LW, 1, 15, 0, 0),
      encode(Op.LB, 2, 15, 0, 0), // 0x98 → -104
      encode(Op.LBU, 3, 15, 0, 0), // 0x98
      encode(Op.LB, 4, 15, 0, 3), // 0xFE → -2
      encode(Op.LH, 5, 15, 0, 0), // 0xBA98 → negative
      encode(Op.LHU, 6, 15, 0, 0),
      encode(Op.LH, 7, 15, 0, 2), // 0xFEDC → negative
      encode(Op.LHU, 8, 15, 0, 2),
      ebreak(),
    ]);
    expect(reg(rig, 1)).toBe(0xfedcba98 | 0);
    expect(reg(rig, 2)).toBe(-104);
    expect(reg(rig, 3)).toBe(0x98);
    expect(reg(rig, 4)).toBe(-2);
    expect(reg(rig, 5)).toBe((0xba98 << 16) >> 16);
    expect(reg(rig, 6)).toBe(0xba98);
    expect(reg(rig, 7)).toBe((0xfedc << 16) >> 16);
    expect(reg(rig, 8)).toBe(0xfedc);
  });

  it('sb and sh write only their lanes', () => {
    const rig = runProgram([
      ...li(15, RAM_BASE),
      ...li(10, 0x11223344),
      sw(10, 15, 0),
      ...li(11, 0xaabbccdd | 0),
      encode(Op.SB, 0, 15, 11, 1), // byte 1 ← 0xdd
      encode(Op.SH, 0, 15, 11, 2), // upper half ← 0xccdd
      lw(1, 15, 0),
      ebreak(),
    ]);
    expect(reg(rig, 1) >>> 0).toBe(0xccdd_dd44);
  });

  it('reads flash through both aliases (0x0 and 0x0800_0000)', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [
      ...li(15, 0x0800_0100),
      lw(1, 15, 0),
      encode(Op.LW, 2, 0, 0, 0x100), // via alias 0x0
      encode(Op.LBU, 3, 15, 0, 1),
      ebreak(),
    ]);
    loadBytes(rig.bus, 0x100, wordsToBytes([0xdeadbeef]));
    rig.cpu.runUntil(1000);
    expect(reg(rig, 1)).toBe(0xdeadbeef | 0);
    expect(reg(rig, 2)).toBe(0xdeadbeef | 0);
    expect(reg(rig, 3)).toBe(0xbe);
  });

  it('sub-word stores to flash are ignored with a warning (no FLASH controller)', () => {
    const rig = runProgram([addi(10, 0, 5), sw(10, 0, 0x100), lw(1, 0, 0x100), ebreak()]);
    expect(reg(rig, 1)).toBe(0);
    expect(rig.warnings.records.some((w) => w.id === 'W-FLASHWRITE')).toBe(true);
  });
});

describe('misaligned accesses raise exceptions 4 / 6 (A-001)', () => {
  const trapRig = (insns: number[]) => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [...li(14, 0x400), encode(Op.CSRRW, 0, 14, 0, 0x305), ...li(15, RAM_BASE + 2), ...insns, ebreak()]);
    loadWords(rig.bus, 0x400, [ebreak()]); // handler
    rig.cpu.runUntil(1000);
    return rig;
  };
  it.each([
    ['lw', encode(Op.LW, 1, 15, 0, 0), Cause.LOAD_MISALIGNED],
    ['lh', encode(Op.LH, 1, 15, 0, 1), Cause.LOAD_MISALIGNED],
    ['lhu', encode(Op.LHU, 1, 15, 0, 1), Cause.LOAD_MISALIGNED],
    ['sw', encode(Op.SW, 0, 15, 1, 0), Cause.STORE_MISALIGNED],
    ['sh', encode(Op.SH, 0, 15, 1, 1), Cause.STORE_MISALIGNED],
  ])('%s', (_n, insn, cause) => {
    const rig = trapRig([insn]);
    const faultPc = 4 * 4; // li (1 word) + csrrw + li (lui + addi)
    expect(rig.cpu.mcause).toBe(cause);
    expect(rig.cpu.mepc).toBe(faultPc);
    expect(rig.cpu.faultValue).toBe(RAM_BASE + (_n === 'lh' || _n === 'lhu' || _n === 'sh' ? 3 : 2));
    expect(rig.cpu.pc).toBe(0x400); // MODE0 = 0: unified entry
    expect(rig.cpu.haltReason).toBe(HaltReason.EBREAK);
  });
  it('byte accesses are never misaligned', () => {
    const rig = trapRig([encode(Op.LB, 1, 15, 0, 1), encode(Op.SB, 0, 15, 1, 3)]);
    expect(rig.cpu.mcause).toBe(0); // no exception
  });
});

describe('peripheral access and rd = x0 (ZADANI.md §5.5)', () => {
  it('a load with rd = x0 still performs the bus read including side effects', () => {
    const rig = makeRig({ haltOnEbreak: true });
    const p = new TestPeripheral(0x4000_0000);
    rig.bus.addPeripheral(p);
    p.regs[0] = 0x1234;
    loadWords(rig.bus, 0, [...li(15, 0x4000_0000), encode(Op.LW, 0, 15, 0, 0), encode(Op.LW, 1, 15, 0, 0), ebreak()]);
    rig.cpu.runUntil(1000);
    expect(p.reads).toBe(2);
    expect(reg(rig, 0)).toBe(0);
    expect(reg(rig, 1)).toBe(0x1234);
  });

  it('8/16-bit peripheral accesses are composed from 32-bit registers; peek has no side effects', () => {
    const rig = makeRig({ haltOnEbreak: true });
    const p = new TestPeripheral(0x4000_0000);
    rig.bus.addPeripheral(p);
    loadWords(rig.bus, 0, [
      ...li(15, 0x4000_0000),
      ...li(10, 0x11223344),
      sw(10, 15, 4),
      encode(Op.LBU, 1, 15, 0, 5), // byte 1 of reg 1
      encode(Op.LHU, 2, 15, 0, 6),
      addi(11, 0, 0x7f),
      encode(Op.SB, 0, 15, 11, 4), // low byte of reg 1
      encode(Op.SH, 0, 15, 11, 6), // high half of reg 1
      ebreak(),
    ]);
    rig.cpu.runUntil(1000);
    expect(reg(rig, 1)).toBe(0x33);
    expect(reg(rig, 2)).toBe(0x1122);
    expect(p.regs[1]).toBe(0x007f_337f);
    const readsBefore = p.reads;
    expect(rig.bus.peek(0x4000_0004, 4)).toBe(0x007f_337f);
    expect(rig.bus.peek(0x4000_0005, 1)).toBe(0x33);
    expect(p.reads).toBe(readsBefore);
  });

  it('overlapping peripherals are rejected', () => {
    const rig = makeRig();
    rig.bus.addPeripheral(new TestPeripheral(0x4000_0000));
    expect(() => rig.bus.addPeripheral(new TestPeripheral(0x4000_0080))).toThrow(/overlaps/);
  });
});

describe('unmapped addresses (A-008)', () => {
  it('tolerant mode: read returns 0, write ignored, one warning with a count', () => {
    const rig = runProgram([...li(15, 0x5000_0000), lw(1, 15, 0), lw(2, 15, 0), sw(1, 15, 4), ebreak()]);
    expect(reg(rig, 1)).toBe(0);
    const recs = rig.warnings.records.filter((w) => w.id === 'A-008');
    expect(recs.length).toBeGreaterThanOrEqual(1);
    // two reads at the same pc are different pcs → separate records; dedup is per (id, chip, pc)
    expect(recs.reduce((n, r) => n + r.count, 0)).toBe(3);
  });

  it('the same instruction executed repeatedly produces one record with an increasing count', () => {
    const rig = makeRig({ haltOnEbreak: true });
    // loop: lw a1, 0(a5) ; addi a2, a2, -1 ; bne a2, x0, loop ; ebreak
    loadWords(rig.bus, 0, [...li(15, 0x5000_0000), addi(12, 0, 10), lw(1, 15, 0), addi(12, 12, -1), encode(Op.BNE, 0, 12, 0, -8), ebreak()]);
    rig.cpu.runUntil(10000);
    const recs = rig.warnings.records.filter((w) => w.id === 'A-008');
    expect(recs).toHaveLength(1);
    expect(recs[0]!.count).toBe(10);
  });

  it('strict mode: access fault 5 / 7 with the address in faultValue', () => {
    const rig = makeRig({ strict: true, haltOnEbreak: true });
    loadWords(rig.bus, 0, [...li(14, 0x400), encode(Op.CSRRW, 0, 14, 0, 0x305), ...li(15, 0x5000_0000), lw(1, 15, 8), ebreak()]);
    loadWords(rig.bus, 0x400, [ebreak()]);
    rig.cpu.runUntil(1000);
    expect(rig.cpu.mcause).toBe(Cause.LOAD_ACCESS);
    expect(rig.cpu.faultValue >>> 0).toBe(0x5000_0008);
    rig.cpu.resume();
    // store variant
    const rig2 = makeRig({ strict: true, haltOnEbreak: true });
    loadWords(rig2.bus, 0, [...li(14, 0x400), encode(Op.CSRRW, 0, 14, 0, 0x305), ...li(15, 0x5000_0000), sw(1, 15, 8), ebreak()]);
    loadWords(rig2.bus, 0x400, [ebreak()]);
    rig2.cpu.runUntil(1000);
    expect(rig2.cpu.mcause).toBe(Cause.STORE_ACCESS);
  });

  it('fetch where the bus faults raises instruction access fault; elsewhere the CH32V003 executes what it reads (A-030, docs/CORE.md)', () => {
    for (const [to, cause] of [[0x2000_0800, Cause.INSN_ACCESS], [0x0000_4000, Cause.INSN_ACCESS], [0x5000_0000, Cause.ILLEGAL]] as const) {
      const rig = makeRig({ haltOnEbreak: true });
      loadWords(rig.bus, 0, [...li(14, 0x400), encode(Op.CSRRW, 0, 14, 0, 0x305), ...li(15, to), encode(Op.JALR, 0, 15, 0, 0)]);
      loadWords(rig.bus, 0x400, [ebreak()]);
      rig.cpu.runUntil(1000);
      expect(rig.cpu.mcause, to.toString(16)).toBe(cause); // 0x50000000 reads 0: an illegal instruction there
      expect(rig.cpu.mepc).toBe(to);
    }
  });
});

describe('decode cache invalidation by stores (ZADANI.md §5.6)', () => {
  it('self-modifying code in SRAM takes effect at the very next instruction', () => {
    const rig = makeRig({ haltOnEbreak: true });
    const patch = addi(10, 0, 7);
    // li a5 (2 words), li a4 (2 words), sw a4,0(a5) → patches the next word (offset 20); then ebreak
    const prog = [...li(15, RAM_BASE + 20), ...li(14, patch | 0), sw(14, 15, 0), addi(10, 0, 2), ebreak()];
    expect(prog.length * 4 - 8 /* patched word + ebreak */).toBe(20);
    loadWords(rig.bus, RAM_BASE, prog);
    rig.cpu.reset();
    rig.cpu.pc = RAM_BASE;
    rig.cpu.runUntil(1000);
    expect(reg(rig, 10)).toBe(7);
  });

  it('a halfword store overlapping the upper half of a decoded 32-bit instruction invalidates it', () => {
    const rig = makeRig({ haltOnEbreak: true });
    const cache = rig.bus.cache;
    // decode a 32-bit instruction at RAM+8 by running it once
    loadWords(rig.bus, RAM_BASE, [addi(0, 0, 0), addi(0, 0, 0), addi(10, 0, 1), ebreak()]);
    rig.cpu.pc = RAM_BASE;
    rig.cpu.runUntil(1000);
    const idx = rig.cpu.cacheIndex(RAM_BASE + 8);
    expect(cache.op[idx]).not.toBe(0);
    // store 16 bits at RAM+10 (upper half of the addi) from the CPU
    const rig2 = rig;
    rig2.cpu.resume();
    loadWords(rig2.bus, RAM_BASE + 64, [...li(15, RAM_BASE + 10), encode(Op.SH, 0, 15, 0, 0), ebreak()]);
    rig2.cpu.pc = RAM_BASE + 64;
    rig2.cpu.runUntil(10_000);
    expect(cache.op[idx]).toBe(0);
    // and not a neighbour that does not overlap
    expect(cache.op[rig.cpu.cacheIndex(RAM_BASE)]).not.toBe(0);
  });

  it.each([
    // [store width, store offset, entry offsets that must be invalidated, offsets that must survive]
    [1, 8, [6, 8], [4, 10]],
    [2, 8, [6, 8], [4, 10]],
    [4, 8, [6, 8, 10], [4, 12]],
    [4, 0, [0, 2], [4]],
    [1, 1, [0], [2, 4]],
  ])('Bus.invalidateRam: width %i at +%i', (width, off, gone, kept) => {
    const rig = makeRig();
    const cache = rig.bus.cache;
    for (let o = 0; o < 16; o += 2) cache.op[1024 * 8 + (o >> 1)] = 1; // fake decoded entries in SRAM
    cache.invalidateRam(off, width);
    for (const o of gone) expect(cache.op[8192 + (o >> 1)], `offset ${o} dropped`).toBe(0);
    for (const o of kept) expect(cache.op[8192 + (o >> 1)], `offset ${o} kept`).toBe(1);
  });

  it('store at SRAM offset 0 does not clear the last flash entry', () => {
    const rig = makeRig();
    const cache = rig.bus.cache;
    cache.op[8191] = 5;
    cache.invalidateRam(0, 4);
    expect(cache.op[8191]).toBe(5);
  });

  it('debugger flash write invalidates the cache and bumps the generation', () => {
    const rig = makeRig();
    rig.bus.cache.op[10] = 3;
    const g = rig.bus.flashGeneration;
    rig.bus.writeFlashDirect(20, Uint8Array.of(1, 2, 3, 4));
    expect(rig.bus.cache.op[10]).toBe(0);
    expect(rig.bus.flashGeneration).toBe(g + 1);
  });
});

describe('misc', () => {
  it('state is reported through StopReason / CpuState', () => {
    const rig = runProgram([ebreak()]);
    expect(rig.cpu.state).toBe(CpuState.HALTED);
    expect(rig.cpu.runUntil(10)).toBe(StopReason.HALTED);
  });
  it('compressed stack-pointer relative accesses', () => {
    // c.li sp-based: use 32-bit li for sp then compressed lwsp/swsp: c.swsp a0,0(sp) = 0xc02a ; c.lwsp a1,0(sp) = 0x4582
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [...li(2, RAM_BASE + 0x100), addi(10, 0, 77)]);
    loadBytes(rig.bus, 12, halvesToBytes([0xc02a, 0x4582, 0x9002]));
    rig.cpu.runUntil(1000);
    expect(reg(rig, 11)).toBe(77);
  });
});
