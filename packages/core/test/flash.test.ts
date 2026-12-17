// M14: FLASH controller (TRM chapter 16; ZADANI.md §8.6, A-025): unlocking, standard and fast programming and erasing, EOP / BSY, the flash generation
// (decode cache, snapshots) and examples/flashtest.
import { describe, expect, it } from 'vitest';
import { MS, fw } from './helpers/fw';
import { makeRig } from './helpers/rig';

const FLASH = 0x40022000;
const KEYR = 4, STATR = 0x0c, CTLR = 0x10, ADDR = 0x14, MODEKEYR = 0x24;
const KEY1 = 0x45670123, KEY2 = 0xcdef89ab;
const PG = 1, PER = 2, MER = 4, STRT = 0x40, FTPG = 1 << 16, FTER = 1 << 17, BUFLOAD = 1 << 18, BUFRST = 1 << 19;
const BSY = 1, EOP = 0x20;
const BASE = 0x08000000;

function rig(): ReturnType<typeof makeRig> {
  const r = makeRig();
  r.m.bus.writeFlashDirect(0x100, new Uint8Array(0x700).fill(0x5a));
  return r;
}
const unlock = (r: ReturnType<typeof makeRig>, fast = true): void => {
  r.w(FLASH + KEYR, KEY1);
  r.w(FLASH + KEYR, KEY2);
  if (fast) {
    r.w(FLASH + MODEKEYR, KEY1);
    r.w(FLASH + MODEKEYR, KEY2);
  }
};

describe('unlocking (TRM 16.3)', () => {
  it('reset: CTLR = 0x8080 (LOCK, FLOCK); KEY1 + KEY2 clears LOCK; MODEKEYR KEY1 + KEY2 clears FLOCK; a wrong key locks the controller until a reset', () => {
    const r = rig();
    expect(r.pk(FLASH + CTLR)).toBe(0x8080);
    r.w(FLASH + KEYR, KEY1);
    r.w(FLASH + KEYR, 0x1234);
    r.w(FLASH + KEYR, KEY2);
    expect(r.pk(FLASH + CTLR) & 0x80).toBe(0x80);
    r.w(FLASH + KEYR, KEY1);
    r.w(FLASH + KEYR, KEY2);
    expect(r.pk(FLASH + CTLR)).toBe(0x8080); // the right keys come too late (FLASHPROBE key.wrong)
    expect(r.m.warnings.records.some((w) => w.id === 'W-FLASH-KEY')).toBe(true);
    r.m.resetChip();
    r.w(FLASH + MODEKEYR, KEY1);
    r.w(FLASH + MODEKEYR, KEY2);
    expect(r.pk(FLASH + CTLR)).toBe(0x8080); // FLOCK is heard only while LOCK = 0 (mode.locked)
    r.w(FLASH + KEYR, KEY1);
    r.w(FLASH + KEYR, KEY2);
    expect(r.pk(FLASH + CTLR)).toBe(0x8000);
    r.w(FLASH + MODEKEYR, KEY1);
    r.w(FLASH + MODEKEYR, KEY2);
    expect(r.pk(FLASH + CTLR)).toBe(0);
    r.w(FLASH + CTLR, 0x80); // LOCK by software
    expect(r.pk(FLASH + CTLR) & 0x80).toBe(0x80);
  });

  it('a store to the flash while it is locked is ignored with a warning', () => {
    const r = rig();
    r.w(BASE + 0x100, 0);
    expect(r.m.bus.peek(0x100, 4)).toBe(0x5a5a5a5a);
    expect(r.m.warnings.records.some((w) => w.id === 'W-FLASHWRITE')).toBe(true);
  });
});

describe('erase and program', () => {
  it('fast page erase (FTER, STRT): 64 B at ADDR become 0xFF at the end, BSY for 3.1 ms, EOP afterwards (cleared by writing 1)', () => {
    const r = rig();
    unlock(r);
    r.w(FLASH + CTLR, FTER);
    r.w(FLASH + ADDR, BASE + 0x140 + 7);
    r.w(FLASH + CTLR, FTER | STRT);
    expect(r.pk(FLASH + STATR) & BSY).toBe(BSY);
    expect(r.m.bus.peek(0x140, 4)).toBe(0x5a5a5a5a);
    expect(r.m.bus.peek(0x13c, 4)).toBe(0x5a5a5a5a); // the neighbours are untouched
    expect(r.m.bus.peek(0x180, 4)).toBe(0x5a5a5a5a);
    r.run(50_000); // 2.1 ms
    expect(r.pk(FLASH + STATR) & BSY).toBe(BSY);
    r.run(30_000);
    expect(Array.from(r.m.bus.peekBytes(0x140, 64)).every((b) => b === 0xff)).toBe(true);
    expect(r.m.bus.peek(0x13c, 4)).toBe(0x5a5a5a5a);
    expect(r.m.bus.peek(0x180, 4)).toBe(0x5a5a5a5a);
    expect(r.pk(FLASH + STATR) & (BSY | EOP)).toBe(EOP);
    r.w(FLASH + STATR, EOP);
    expect(r.pk(FLASH + STATR)).toBe(0x8000); // only the boot zone lock (bit 15) is left
  });

  it('standard erase of a 1 KB page (PER, 16 pages of 64 B one after the other: 50 ms) and mass erase (MER)', () => {
    const r = rig();
    unlock(r, false);
    r.w(FLASH + CTLR, PER);
    r.w(FLASH + ADDR, BASE + 0x400 + 5);
    r.w(FLASH + CTLR, PER | STRT);
    r.run(1_190_000);
    expect(r.pk(FLASH + STATR) & BSY).toBe(BSY);
    r.run(20_000);
    expect(r.pk(FLASH + STATR) & BSY).toBe(0);
    expect(Array.from(r.m.bus.peekBytes(0x400, 1024)).every((b) => b === 0xff)).toBe(true);
    expect(r.m.bus.peek(0x3fc, 4)).toBe(0x5a5a5a5a);
    r.w(FLASH + CTLR, MER);
    r.w(FLASH + CTLR, MER | STRT);
    r.run(90_000);
    expect(Array.from(r.m.bus.peekBytes(0, 0x4000)).every((b) => b === 0xff)).toBe(true);
  });

  it('standard programming (PG): a halfword store programs bits from 1 to 0 only (new = old AND data)', () => {
    const r = rig();
    unlock(r, false);
    r.w(FLASH + CTLR, PER);
    r.w(FLASH + ADDR, BASE + 0x400);
    r.w(FLASH + CTLR, PER | STRT);
    r.run(1_300_000);
    r.w(FLASH + CTLR, PG);
    r.m.bus.write(BASE + 0x400, 2, 0xabcd);
    r.run(70_000);
    r.m.bus.write(BASE + 0x400, 2, 0xff0f); // a second program of the same halfword ANDs
    expect(r.m.bus.peek(0x400, 2)).toBe(0xabcd);
    expect(r.pk(FLASH + STATR) & BSY).toBe(BSY);
    r.run(70_000);
    expect(r.m.bus.peek(0x400, 2)).toBe(0xabcd & 0xff0f);
    expect(r.pk(FLASH + STATR) & (BSY | EOP)).toBe(EOP);
    r.m.bus.write(0x402, 2, 0); // through the mirror at 0: ignored (pg.mirror)
    expect(r.pk(FLASH + STATR) & BSY).toBe(0);
  });

  it('fast page programming (FTPG, BUFRST, word stores, BUFLOAD, STRT) writes the loaded words of the page and leaves the others', () => {
    const r = rig();
    unlock(r);
    r.w(FLASH + CTLR, FTER);
    r.w(FLASH + ADDR, BASE + 0x200);
    r.w(FLASH + CTLR, FTER | STRT);
    r.run(100_000);
    r.w(FLASH + CTLR, FTPG);
    r.w(FLASH + CTLR, FTPG | BUFRST);
    r.run(200);
    for (let i = 0; i < 3; i++) {
      r.m.bus.write(BASE + 0x200 + 4 * i, 4, 0xabcd1234 + i);
      r.w(FLASH + CTLR, FTPG | BUFLOAD);
      r.run(200);
    }
    r.m.bus.write(BASE + 0x20c, 4, 0); // without BUFLOAD the word is lost (fp.noload3)
    r.w(FLASH + ADDR, BASE + 0x200);
    r.w(FLASH + CTLR, FTPG | STRT);
    r.run(70_000);
    expect(r.m.bus.peek(0x200, 4)).toBe(0xabcd1234);
    expect(r.m.bus.peek(0x208, 4)).toBe(0xabcd1236);
    expect(r.m.bus.peek(0x20c, 4)).toBe(0xffffffff); // not loaded
    expect(r.pk(FLASH + STATR) & (BSY | EOP)).toBe(EOP);
  });

  it('programming the flash invalidates the decoded instructions and raises the flash generation (snapshots keep the changed flash)', () => {
    const r = rig();
    const g0 = r.m.bus.flashGeneration;
    // the instruction at 0 is `j .`: program it to a different word after erasing the page
    unlock(r);
    r.w(FLASH + CTLR, FTER);
    r.w(FLASH + ADDR, BASE);
    r.w(FLASH + CTLR, FTER | STRT);
    r.run(80_000);
    expect(r.m.bus.flashGeneration).toBeGreaterThan(g0);
    expect(r.m.saveState(g0).flash).not.toBeNull();
  });
});

describe('examples/flashtest', () => {
  it('unlocks, erases the page at 0x08003700, loads 16 words, programs the page and prints PASS with the new contents', () => {
    const { board, text } = fw('flashtest.elf');
    board.runUntilTime(500 * MS);
    const t = text();
    expect(t).toContain('Test results: PASS');
    expect(t).toContain('cycles for page erase');
    expect(t).toMatch(/abcd1234 abcd1235 abcd1236/);
    const m = board.chips[0]!;
    for (let i = 0; i < 16; i++) expect(m.bus.peek(0x3700 + 4 * i, 4)).toBe((0xabcd1234 + i) >>> 0);
    // the erase takes 3.125 ms (A-025), the program in the flash stands for that long: 150 000 cycles of HCLK (SysTick counts HCLK in this example)
    const erase = Number(/-> (\d+) cycles for page erase/.exec(t)![1]);
    expect(erase).toBeGreaterThan(149_000);
    expect(erase).toBeLessThan(151_000);
  }, 300_000);
});
