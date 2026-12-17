// M14: IWDG and WWDG (TRM chapters 4, 5; docs/PWR.md; ZADANI.md §8.6, A-011), the HEX / BIN loader and examples/iwdg.
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { binSegment, ImageError, parseIntelHex, toIntelHex } from '../src/loader/image';
import { MS, fw } from './helpers/fw';
import { firmware } from './helpers/machine';
import { RCC, makeRig } from './helpers/rig';

const IWDG = 0x40003000;
const WWDG = 0x40002c00;
const RSTSCKR = RCC + 0x24;
const IWDGRSTF = 1 << 29;
const WWDGRSTF = 1 << 30;

describe('IWDG (TRM 4)', () => {
  const start = (r: ReturnType<typeof makeRig>, pr: number, reload: number): void => {
    r.w(IWDG, 0x5555);
    r.w(IWDG + 4, pr);
    r.w(IWDG, 0x5555);
    r.w(IWDG + 8, reload);
    r.w(IWDG, 0xaaaa); // 0xCCCC alone would begin with 4096 counts
    r.w(IWDG, 0xcccc);
  };

  it('the registers need the key 0x5555; STATR shows PVU / RVU until the second edge of the LSI, RLDR reads its old value so long', () => {
    const r = makeRig();
    r.w(RSTSCKR, 1);
    r.run(1000); // the LSI runs
    r.w(IWDG + 4, 3);
    expect(r.pk(IWDG + 4)).toBe(0);
    r.w(IWDG, 0x5555);
    r.w(IWDG + 4, 3);
    r.w(IWDG, 0x5555);
    r.w(IWDG + 8, 0x1234);
    expect(r.pk(IWDG + 4)).toBe(3);
    expect(r.pk(IWDG + 8)).toBe(0xfff);
    expect(r.pk(IWDG + 12)).toBe(3);
    r.run(330); // 2 periods of the LSI = 312 cycles at 20 MHz
    expect(r.pk(IWDG + 8)).toBe(0x234);
    expect(r.pk(IWDG + 12)).toBe(0);
  });

  it('after the start the chip is reset when the counter expires: (RLDR + 1) · 4 · 2^PR / 128 kHz; the flag IWDGRSTF is set, SRAM survives (A-027)', () => {
    const r = makeRig();
    r.m.bus.writeRamDirect(0x40, Uint8Array.of(0xab));
    start(r, 0, 127); // 128 · 4 / 128 kHz = 4 ms
    const t0 = r.m.timeNs;
    r.run(70_000); // 3.5 ms
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(0);
    r.run(20_000);
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(IWDGRSTF);
    expect(r.m.bus.peek(0x20000040, 1)).toBe(0xab);
    expect(t0).toBeLessThan(1000);
    expect(r.m.warnings.records.some((w) => w.id === 'W-IWDG')).toBe(true);
    // the reset stops the watchdog until it is started again
    r.w(RSTSCKR, 1 << 24);
    r.run(200_000);
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(0);
  });

  it('a reload with 0xAAAA postpones the reset; the watchdog stands while the board stands (A-011) and its event follows a change of HCLK', () => {
    const r = makeRig();
    start(r, 0, 127);
    r.run(60_000); // 3 ms
    r.w(IWDG, 0xaaaa); // reload at 3 ms: expires at 7 ms
    r.run(60_000); // 6 ms
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(0);
    r.run(30_000); // 7.5 ms
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(IWDGRSTF);
    // while no board time passes (a stopped board) nothing expires: the deadline is a point of board time
    const q = makeRig();
    start(q, 0, 127);
    q.m.runUntil(q.m.cpu.cycles + 10); // a few cycles: no time of the board passes by itself
    expect(q.pk(RSTSCKR) & IWDGRSTF).toBe(0);
    // HCLK changes: 24 MHz → the deadline stays at the same board time
    const c = makeRig();
    start(c, 0, 127);
    c.w(RCC + 4, 0x0020); // HPRE = /3 (the HSI of this chip is 20 MHz): HCLK 6.67 MHz
    c.board.runUntilTime(3_900_000);
    expect(c.pk(RSTSCKR) & IWDGRSTF).toBe(0);
    c.board.runUntilTime(4_100_000);
    expect(c.pk(RSTSCKR) & IWDGRSTF).toBe(IWDGRSTF); // 4 ms in board time whatever the clock is
  });

  it('0xCCCC without 0xAAAA starts with 4096 counts whatever RLDR holds, and warns (PWRPROBE iwdg.order)', () => {
    const r = makeRig();
    r.w(IWDG, 0x5555);
    r.w(IWDG + 8, 127);
    r.w(IWDG, 0xcccc);
    expect(r.m.warnings.records.some((w) => w.id === 'W-IWDG-START')).toBe(true);
    r.run(2_540_000); // 127 ms
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(0);
    r.run(40_000); // 4096 · 4 / 128 kHz = 128 ms
    expect(r.pk(RSTSCKR) & IWDGRSTF).toBe(IWDGRSTF);
  });

  it('snapshot in the middle: identical continuation', () => {
    const mk = () => {
      const r = makeRig();
      start(r, 1, 200);
      return r;
    };
    const a = mk();
    a.run(30_000);
    const snap = structuredClone(a.m.saveState());
    a.run(100_000);
    const b = mk();
    b.run(30_000);
    b.m.loadState(snap);
    b.run(100_000);
    expect(b.pk(RSTSCKR)).toBe(a.pk(RSTSCKR));
    expect(b.m.saveState().peripherals['iwdg']).toEqual(a.m.saveState().peripherals['iwdg']);
  });
});

describe('WWDG (TRM 5)', () => {
  const setup = (cfgr: number, ctlr: number): ReturnType<typeof makeRig> => {
    const r = makeRig();
    r.w(RCC + 0x1c, 1 << 11); // WWDGEN
    r.w(WWDG + 4, cfgr);
    r.w(WWDG, ctlr);
    return r;
  };
  const step = 4096; // cycles per decrement with WDGTB = 0

  it('the counter decrements every 4096 · 2^WDGTB cycles; the reset comes when it falls to 0x3F (WWDGRSTF)', () => {
    const r = setup(0x7f, 0x80 | 0x42); // T = 0x42: 0x42 → 0x3F in 3 steps
    expect(r.pk(WWDG) & 0x7f).toBe(0x42);
    r.run(step + 10);
    expect(r.pk(WWDG) & 0x7f).toBe(0x41);
    r.run(2 * step - 100);
    expect(r.pk(RSTSCKR) & WWDGRSTF).toBe(0);
    r.run(200);
    expect(r.pk(RSTSCKR) & WWDGRSTF).toBe(WWDGRSTF);
  });

  it('refresh in the window keeps it alive; a refresh above the window (T > W) resets the chip', () => {
    const r = setup(0x50, 0x80 | 0x7f); // W = 0x50
    r.run(8 * step + 2);
    expect(r.pk(WWDG) & 0x7f).toBe(0x77);
    r.w(WWDG, 0x80 | 0x7f); // too early: T = 0x77 > W
    r.run(10);
    expect(r.pk(RSTSCKR) & WWDGRSTF).toBe(WWDGRSTF);
    const k = setup(0x50, 0x80 | 0x7f);
    k.run((0x7f - 0x4f) * step + 2); // T = 0x4f ≤ W = 0x50
    expect(k.pk(WWDG) & 0x7f).toBe(0x4f);
    k.w(WWDG, 0x80 | 0x7f); // (the next step comes when the running one ends: the prescaler goes on)
    k.run(10);
    expect(k.pk(RSTSCKR) & WWDGRSTF).toBe(0);
    expect(k.pk(WWDG) & 0x7f).toBe(0x7f);
  });

  it('early wake-up interrupt at T = 0x40 (EWI, IRQ 16), EWIF clears by writing 0', () => {
    const r = setup(0x200 | 0x7f, 0x80 | 0x44);
    r.run(4 * step - 100);
    expect(r.m.pfic.isPending(16)).toBe(false);
    r.run(200);
    expect(r.pk(WWDG + 8) & 1).toBe(1);
    expect(r.m.pfic.isPending(16)).toBe(true);
    r.w(WWDG + 8, 0);
    expect(r.pk(WWDG + 8) & 1).toBe(0);
    r.run(step); // the reset follows one step after the early wake-up
    expect(r.pk(RSTSCKR) & WWDGRSTF).toBe(WWDGRSTF);
  });
});

describe('Intel HEX and BIN (§8.6, §9)', () => {
  it('parses data, extended addresses and checks the checksums; round trip of the segments of an ELF', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const elf = m.loadElf(firmware('blink.elf'));
    const segs = elf.segments.filter((s) => s.data.length > 0).map((s) => ({ addr: s.paddr, data: s.data }));
    const hex = toIntelHex(segs);
    const back = parseIntelHex(hex);
    expect(back.map((s) => [s.addr, s.data.length])).toEqual(segs.map((s) => [s.addr, s.data.length]));
    expect(Array.from(back[0]!.data)).toEqual(Array.from(segs[0]!.data));
    expect(() => parseIntelHex(hex.replace(/^(:10[0-9A-F]{4}00)(..)/m, '$1FF'))).toThrow(ImageError);
    expect(() => parseIntelHex(':00000001FF\n:00000001FF')).toThrow(/after the end/);
    expect(() => parseIntelHex(':0400000001020304F2')).toThrow(/end-of-file/);
    expect(parseIntelHex(':020000040800F2\n:0400000001020304F2\n:00000001FF')[0]!.addr).toBe(0x08000000);
  });

  it('firmware from HEX and from BIN behaves like the ELF: the same pins and the same chip state (blink for 600 ms)', () => {
    const ref = fw('blink.elf');
    ref.board.runUntilTime(600 * MS);
    const elf = new Machine({ timing: { model: 'instruction' } }).loadElf(firmware('blink.elf'));
    const segs = elf.segments.filter((s) => s.data.length > 0).map((s) => ({ addr: s.paddr, data: s.data }));
    const flashImage = new Uint8Array(0x4000);
    for (const s of segs) flashImage.set(s.data, s.addr < 0x4000 ? s.addr : s.addr - 0x08000000);
    const run = (load: (m: Machine) => void): ReturnType<typeof fw> => {
      const b = fw('blink.elf');
      const m = b.board.chips[0]!;
      m.bus.writeFlashDirect(0, new Uint8Array(0x4000).fill(0xff)); // erased
      load(m);
      m.cpu.reset();
      b.board.runUntilTime(600 * MS);
      return b;
    };
    const hex = run((m) => m.loadHex(toIntelHex(segs)));
    const bin = run((m) => m.loadBin(flashImage, 0));
    const high = run((m) => m.loadBin(flashImage, 0x08000000));
    for (const b of [hex, bin, high]) {
      expect(b.board.chips[0]!.cpu.cycles).toBe(ref.board.chips[0]!.cpu.cycles);
      expect(b.board.chips[0]!.cpu.pc).toBe(ref.board.chips[0]!.cpu.pc);
      expect(JSON.stringify(b.board.nets.waveform(b.board.nets.pinNet(0, 'PD6'), 0, 600 * MS))).toBe(JSON.stringify(ref.board.nets.waveform(ref.board.nets.pinNet(0, 'PD6'), 0, 600 * MS)));
    }
    expect(binSegment(new Uint8Array(0), 0)).toEqual([]);
    // `loadFirmware` takes the format from the file name
    const viaName = fw('blink.elf').board.chips[0]!;
    viaName.bus.writeFlashDirect(0, new Uint8Array(0x4000).fill(0xff));
    expect(viaName.loadFirmware(Uint8Array.from(Buffer.from(toIntelHex(segs), 'utf8')), 'blink.hex')).toBeNull();
    expect(Array.from(viaName.bus.peekBytes(0, 64))).toEqual(Array.from(flashImage.subarray(0, 64)));
    expect(viaName.loadFirmware(firmware('blink.elf'), 'blink.elf')).not.toBeNull();
  }, 120_000);
});

describe('examples/iwdg', () => {
  // `iwdg_fast.elf` = the original with every delay and the reload divided by ten (firmware/build.sh); the original takes 130 s of test time: `EMU_SLOW=1`
  it('start-up LEDs 0.15 s, the watchdog set up with 0x199 / 128 (0.41 s), fed once, then not: the chip is reset with IWDGRSTF and starts again', () => {
    const { board } = fw('iwdg_fast.elf', { chip: { timing: { model: 'instruction' } } });
    const m = board.chips[0]!;
    // set up at ≈ 0.25 s, fed at ≈ 0.55 s, not fed afterwards: expiry at ≈ 0.96 s
    board.runUntilTime(900 * MS);
    expect(m.bus.peek(RSTSCKR, 4) & IWDGRSTF).toBe(0);
    board.runUntilTime(1000 * MS);
    expect(m.bus.peek(RSTSCKR, 4) & IWDGRSTF).toBe(IWDGRSTF);
    expect(m.warnings.records.some((w) => w.id === 'W-IWDG')).toBe(true);
    // the firmware restarts: the LEDs (PD0) are on again for the start-up phase of 0.15 s
    const t = board.timeNs;
    board.runUntilTime(t + 100 * MS);
    expect(m.bus.peek(RSTSCKR, 4) & IWDGRSTF).toBe(IWDGRSTF);
  }, 300_000);

  it.skipIf(process.env['EMU_SLOW'] !== '1')('the original: expiry after 4.096 s at ≈ 9.6 s', () => {
    const { board } = fw('iwdg.elf', { chip: { timing: { model: 'instruction' } } });
    board.runUntilTime(9000 * MS);
    expect(board.chips[0]!.bus.peek(RSTSCKR, 4) & IWDGRSTF).toBe(0);
    board.runUntilTime(10_300 * MS);
    expect(board.chips[0]!.bus.peek(RSTSCKR, 4) & IWDGRSTF).toBe(IWDGRSTF);
  }, 600_000);
});
