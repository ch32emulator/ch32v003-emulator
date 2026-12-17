// M14: the user option bytes, write and read protection, the boot loader selection, the hardware IWDG (TRM chapter 16.5; ZADANI.md §5.3, §8.6, A-045).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CpuState } from '../src/cpu/cpu';
import type { Machine } from '../src/machine';
import type { OptionBytesConfig } from '../src/peripherals/optionbytes';

const FLASH = 0x40022000;
const RCC = 0x40021000;
const KEYR = FLASH + 4;
const OBKEYR = FLASH + 8;
const STATR = FLASH + 0x0c;
const CTLR = FLASH + 0x10;
const ADDR = FLASH + 0x14;
const OBR = FLASH + 0x1c;
const WPR = FLASH + 0x20;
const BOOT_MODEKEYR = FLASH + 0x28;
const OB = 0x1fff_f800;
const KEY1 = 0x45670123;
const KEY2 = 0xcdef89ab;
const OBWRE = 1 << 9;
const OBPG = 1 << 4;
const OBER = 1 << 5;
const STRT = 1 << 6;
const PG = 1;
const PER = 1 << 1;
const MER = 1 << 2;
const BSY = 1;
const WRPRTERR = 1 << 4;
const EOP = 1 << 5;
const MS = 1_000_000;

function chip(ob?: OptionBytesConfig): { board: Board; m: Machine; w(a: number, v: number): void; h(a: number, v: number): void; pk(a: number): number; run(ns: number): void } {
  const board = new Board({
    chips: [{ chipId: 'c', timing: { model: 'instruction' as const }, ramInit: { mode: 'zero' as const }, clock: { hsiHz: 20_000_000 }, ...(ob ? { optionBytes: ob } : {}) }],
  });
  const m = board.chips[0]!;
  m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  m.bus.write(RCC + 4, 4, 0);
  return {
    board,
    m,
    w: (a, v) => m.bus.write(a, 4, v),
    h: (a, v) => m.bus.write(a, 2, v),
    pk: (a) => m.bus.peek(a, 4) >>> 0,
    run: (ns) => void board.runUntilTime(Math.round(board.timeNs + ns)),
  };
}
type C = ReturnType<typeof chip>;

const unlockFlash = (c: C): void => {
  c.w(KEYR, KEY1);
  c.w(KEYR, KEY2);
};
const unlockOb = (c: C): void => {
  c.w(OBKEYR, KEY1);
  c.w(OBKEYR, KEY2);
};
/** Wait until the controller is idle (BSY clear) and clear EOP. */
const settle = (c: C): void => {
  c.run(12 * MS);
  expect(c.pk(STATR) & BSY).toBe(0);
  c.w(STATR, EOP);
};

describe('the option bytes in the memory map and in FLASH_OBR / FLASH_WPR (TRM 16.5, 16.3.7, 16.3.8)', () => {
  it('the factory state: not read protected, USER = 0xF5 (as read from the chip), data 0xFF, no write protection; every byte next to its inverse code', () => {
    const c = chip();
    expect(c.pk(OB) >>> 0).toBe(0x0af55aa5); // RDPR, nRDPR, USER, nUSER
    expect(c.pk(OB + 4)).toBe(0x00ff00ff); // Data0, nData0, Data1, nData1: 0xFF with the inverse 0x00
    expect(c.pk(OB + 8)).toBe(0x00ff00ff); // WRPR0, WRPR1
    expect(c.pk(OBR)).toBe(0x03ffffd4); // OBERR 0, RDPRT 0, USER[5:0] at 7:2, bits 9:8 = 11, DATA0, DATA1 = 0xFF
    expect(c.pk(WPR)).toBe(0xffffffff);
  });

  it('the board configuration sets the bytes; the registers show them', () => {
    const c = chip({ rdpr: 0, user: 0x3b, data0: 0x12, data1: 0x34, wrpr: 0xffff_fff0 });
    expect(c.pk(OBR) & 3).toBe(2); // RDPRT = 1 (read protected), OBERR = 0
    expect((c.pk(OBR) >>> 2) & 0x3f).toBe(0x3b);
    expect((c.pk(OBR) >>> 10) & 0xff).toBe(0x12);
    expect((c.pk(OBR) >>> 18) & 0xff).toBe(0x34);
    expect(c.pk(WPR)).toBe(0xffff_fff0);
    expect(c.m.bus.peek(OB, 2)).toBe(0xff00); // RDPR 0x00 and its inverse 0xFF
  });

  it('the system flash is read only and empty (0xFF); a store is ignored with a warning', () => {
    const c = chip();
    expect(c.m.bus.peek(0x1fff_f000, 4) >>> 0).toBe(0xffffffff);
    c.w(0x1fff_f000, 0x12345678);
    c.run(MS);
    expect(c.m.bus.peek(0x1fff_f000, 4) >>> 0).toBe(0xffffffff);
    expect(c.board.warnings().some((x) => x.id === 'W-SYSFLASH')).toBe(true);
  });
});

describe('erasing and programming the option bytes (TRM 16.5.1–16.5.3)', () => {
  it('without the OBKEYR unlock a store to the option bytes and OBER do nothing (warning); OBWRE is set by OBKEYR and cleared by software', () => {
    const c = chip();
    unlockFlash(c);
    expect(c.pk(CTLR) & OBWRE).toBe(0);
    c.w(CTLR, OBPG);
    c.h(OB + 4, 0x55);
    c.w(CTLR, OBER);
    c.w(CTLR, OBER | STRT);
    c.run(12 * MS);
    expect(c.pk(OB + 4)).toBe(0x00ff00ff);
    expect(c.pk(OB) >>> 0).toBe(0x0af55aa5);
    expect(c.board.warnings().filter((x) => x.id === 'W-FLASH').length).toBeGreaterThan(0);
    unlockOb(c);
    expect(c.pk(CTLR) & OBWRE).toBe(OBWRE);
    c.w(CTLR, 0); // OBWRE cleared by writing 0
    expect(c.pk(CTLR) & OBWRE).toBe(0);
  });

  it('OBER + STRT erases the 64 B block (all 0xFF); OBPG programs a halfword: the low byte, the controller writes the inverse; a reset loads the new values', () => {
    const c = chip();
    unlockFlash(c);
    unlockOb(c);
    c.w(CTLR, OBWRE | OBER);
    c.w(CTLR, OBWRE | OBER | STRT);
    expect(c.pk(STATR) & BSY).toBe(BSY);
    settle(c);
    for (let i = 0; i < 16; i++) expect(c.m.optionBytes.byte(i)).toBe(0xff);
    c.w(CTLR, OBWRE); // the erase ends
    // the settings take effect at the reset only
    expect(c.pk(OBR) & 1).toBe(0);
    c.w(CTLR, OBWRE | OBPG);
    c.h(OB, 0xa5); // RDPR
    settle(c);
    c.h(OB + 2, 0x2f); // USER
    settle(c);
    c.h(OB + 4, 0x77); // Data0
    settle(c);
    c.h(OB + 6, 0x88); // Data1
    settle(c);
    c.h(OB + 8, 0xfd); // WRPR0: sector 1 protected
    settle(c);
    expect(c.m.bus.peek(OB + 2, 2)).toBe(0xd02f); // USER with the inverse code in the high byte
    expect(c.pk(OBR) & 1).toBe(0); // still the loaded copy of the last reset
    expect((c.pk(OBR) >>> 10) & 0xff).toBe(0xff);
    c.m.resetChip();
    // WRPR1..3 were left erased: 0xFF with 0xFF counts as 0xFF and is no error (FLASHPROBE ob.pair)
    expect(c.pk(OBR) & 1).toBe(0);
    expect((c.pk(OBR) >>> 2) & 0x3f).toBe(0x2f);
    expect((c.pk(OBR) >>> 10) & 0xff).toBe(0x77);
    expect((c.pk(OBR) >>> 18) & 0xff).toBe(0x88);
    expect(c.pk(WPR) & 0xff).toBe(0xfd);
  });

  it('a programmed cell only goes from 1 to 0 (new = old AND data); a word store is not allowed', () => {
    const c = chip();
    unlockFlash(c);
    unlockOb(c);
    c.w(CTLR, OBWRE | OBPG);
    c.h(OB + 4, 0x0f); // Data0 0xFF → 0x0F
    settle(c);
    c.h(OB + 4, 0xf3); // 0x0F AND 0xF3 = 0x03
    settle(c);
    expect(c.m.optionBytes.byte(4)).toBe(0x03);
    expect(c.m.optionBytes.byte(5)).toBe(0x00); // the inverse 0xFF AND 0xF0 AND 0x0C = 0x00
    c.w(OB + 4, 0x11);
    c.run(MS);
    expect(c.m.optionBytes.byte(4)).toBe(0x03);
    expect(c.board.warnings().some((x) => x.id === 'W-FLASH' && /halfword/.test(x.message))).toBe(true);
  });

  it('a pair that does not match its inverse gives the default and OBERR, which stays until the power is switched off, also behind a right block (measured, ob.twice.reset)', () => {
    const c = chip();
    unlockFlash(c);
    unlockOb(c);
    c.w(CTLR, OBWRE | OBPG);
    c.h(OB + 4, 0x0f); // the factory has 0xFF, 0x00 there: 0x0F with the inverse 0x00
    settle(c);
    c.m.resetChip();
    expect(c.pk(OBR) & 1).toBe(1);
    expect((c.pk(OBR) >>> 10) & 0xff).toBe(0xff);
    c.m.optionBytes.factory();
    c.m.resetChip();
    expect(c.pk(OBR) & 1).toBe(1);
    c.m.powerOn();
    expect(c.pk(OBR)).toBe(0x03ffffd4);
  });

  it('the option bytes are non-volatile: they survive a reset, a power cycle and a snapshot', () => {
    const c = chip({ data0: 0x42 });
    c.m.resetChip();
    expect(c.m.optionBytes.byte(4)).toBe(0x42);
    c.m.powerOn();
    expect(c.m.optionBytes.byte(4)).toBe(0x42);
    expect((c.pk(OBR) >>> 10) & 0xff).toBe(0x42);
    unlockFlash(c);
    unlockOb(c);
    c.w(CTLR, OBWRE | OBPG);
    c.h(OB + 6, 0x21);
    settle(c);
    const snap = structuredClone(c.m.saveState());
    const d = chip();
    d.m.loadState(snap);
    expect(d.m.optionBytes.byte(6)).toBe(0x21);
    expect(d.m.optionBytes.byte(4)).toBe(0x42);
  });
});

describe('write and read protection (TRM 16.2.2, 16.5.4, A-045)', () => {
  const FLASH_PG = (c: C, off: number, v: number): void => {
    c.w(CTLR, PG);
    c.h(0x0800_0000 + off, v);
    c.run(4 * MS);
  };

  it('a write protected 1 KB sector rejects programming and page erase with WRPRTERR; the other sectors and the mass erase work', () => {
    const c = chip({ wrpr: 0xffff_fffe }); // sector 0 protected
    c.m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0, 0xff, 0xff, 0xff, 0xff));
    c.m.bus.writeFlashDirect(0x400, Uint8Array.of(0xff, 0xff, 0xff, 0xff));
    unlockFlash(c);
    FLASH_PG(c, 4, 0x1234);
    expect(c.pk(STATR) & WRPRTERR).toBe(WRPRTERR);
    expect(c.m.bus.peek(0x0800_0004, 2)).toBe(0xffff);
    c.w(STATR, WRPRTERR); // cleared by writing 1
    expect(c.pk(STATR) & WRPRTERR).toBe(0);
    FLASH_PG(c, 0x400, 0x1234); // sector 1
    expect(c.pk(STATR) & WRPRTERR).toBe(0);
    expect(c.m.bus.peek(0x0800_0400, 2)).toBe(0x1234);
    c.w(CTLR, PER);
    c.w(ADDR, 0x0800_0000);
    c.w(CTLR, PER | STRT);
    c.run(12 * MS);
    expect(c.pk(STATR) & WRPRTERR).toBe(WRPRTERR);
    expect(c.m.bus.peek(0x0800_0000, 4)).toBe(0x6f);
    c.w(STATR, WRPRTERR | EOP);
    c.w(CTLR, MER);
    c.w(CTLR, MER | STRT);
    c.run(12 * MS);
    expect(c.m.bus.peek(0x0800_0000, 4) >>> 0).toBe(0xffffffff); // the mass erase is always possible
  });

  it('a read protected chip (RDPR ≠ 0xA5) protects its first 2 KB; the unprotect code in RDPR erases the whole main flash first', () => {
    const c = chip({ rdpr: 0x00 });
    c.m.bus.writeFlashDirect(0x900, Uint8Array.of(0xff, 0xff, 0x12, 0x34));
    c.m.bus.writeFlashDirect(0x100, Uint8Array.of(0xff, 0xff));
    expect(c.pk(OBR) & 2).toBe(2);
    unlockFlash(c);
    FLASH_PG(c, 0x100, 0x1111);
    expect(c.pk(STATR) & WRPRTERR).toBe(WRPRTERR);
    c.w(STATR, WRPRTERR);
    FLASH_PG(c, 0x900, 0x2222); // above 2 KB: allowed
    expect(c.pk(STATR) & WRPRTERR).toBe(0);
    const gen = c.m.bus.flashGeneration;
    // erase the option bytes, then program the code 0xA5 into RDPR (TRM 16.5.4)
    unlockOb(c);
    c.w(CTLR, OBWRE | OBER);
    c.w(CTLR, OBWRE | OBER | STRT);
    settle(c);
    c.w(CTLR, OBWRE | OBPG);
    c.h(OB, 0xa5);
    settle(c);
    expect(c.m.bus.flashGeneration).toBeGreaterThan(gen);
    expect(c.m.bus.peek(0x0800_0900, 4) >>> 0).toBe(0xffffffff); // the main flash is erased
    expect(c.board.warnings().some((x) => x.id === 'W-FLASH' && /read protection is removed/.test(x.message))).toBe(true);
    c.m.resetChip();
    expect(c.pk(OBR) & 2).toBe(0); // no longer read protected after the reset
  });
});

describe('the settings of USER: IWDG_SW, START_MODE', () => {
  it('IWDG_SW = 0: the independent watchdog starts by itself at every reset and forces the LSI on; the chip is reset after (RLDR + 1) · 4 / 128 kHz = 128 ms', () => {
    const c = chip({ user: 0x1e });
    c.run(100 * MS);
    expect(c.pk(RCC + 0x24) & 3).toBe(2); // LSIRDY: the oscillator is forced on; LSION shows only what the program wrote (measured, RCCPROBE hold.rstsckr)
    expect(c.m.resetCounts['watchdog']).toBe(0);
    c.run(60 * MS);
    expect(c.m.resetCounts['watchdog']).toBeGreaterThanOrEqual(1);
    expect(c.pk(RCC + 0x24) & (1 << 29)).toBe(1 << 29); // IWDGRSTF
    c.w(RCC + 0x24, 0); // the LSI cannot be turned off while the IWDG runs
    c.run(MS);
    expect(c.pk(RCC + 0x24) & 2).toBe(2);
    const d = chip(); // the default: IWDG_SW = 1, the watchdog is started by the software only
    d.run(200 * MS);
    expect(d.m.resetCounts['watchdog']).toBe(0);
  });

  it('START_MODE = 1 (factory): a power-on goes through the boot loader, the user program finds SFTRSTF alone; other resets do not (measured, A-045)', () => {
    const c = chip();
    expect((c.pk(OBR) >>> 2) & 0x20).toBe(0x20); // OBR bit 7 = START_MODE
    expect(c.pk(RCC + 0x24) >>> 24).toBe(0x10);
    c.run(MS);
    expect(c.m.cpu.state).toBe(CpuState.RUNNING);
    expect(c.board.warnings().some((x) => x.id === 'W-BOOT')).toBe(false);
    c.m.resetChip('watchdog');
    expect(c.pk(RCC + 0x24) >>> 24).toBe(0x30); // the flags add up
    expect(c.m.cpu.state).toBe(CpuState.RUNNING);
    const d = chip({ user: 0xd5 }); // START_MODE = 0
    expect(d.pk(RCC + 0x24) >>> 24).toBe(0x08); // PORRSTF alone (power.mode0)
  });

  it('FLASH_STATR.MODE chooses the boot loader for the next SOFTWARE reset once BOOT_MODEKEYR unlocked the zone; a power-on clears it', () => {
    const c = chip();
    expect(c.pk(STATR) & 0xc000).toBe(0x8000); // the boot zone is locked
    c.w(STATR, 0x4000 | 0x8000); // MODE is ignored while locked (the write also locks)
    expect(c.pk(STATR) & 0x4000).toBe(0);
    c.w(BOOT_MODEKEYR, KEY1);
    c.w(BOOT_MODEKEYR, KEY2);
    expect(c.pk(STATR) & 0x8000).toBe(0);
    c.w(STATR, 0x4000);
    expect(c.pk(STATR) & 0x4000).toBe(0x4000);
    c.m.resetChip('watchdog'); // another kind of reset: the user flash
    expect(c.m.cpu.state).toBe(CpuState.RUNNING);
    c.m.resetChip('software');
    expect(c.m.cpu.state).toBe(CpuState.SLEEP);
    c.run(MS);
    expect(c.board.warnings().some((x) => x.id === 'W-BOOT')).toBe(true);
    c.m.powerOn();
    expect(c.pk(STATR) & 0x4000).toBe(0);
    expect(c.m.cpu.state).toBe(CpuState.RUNNING);
  });
});
