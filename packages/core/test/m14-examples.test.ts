// M14: the examples of ch32fun for the power, option byte and clock parts (ZADANI.md §8.6, §13): standby_autowake, standby_btn, optionbytes, optiondata, external_crystal,
// mco_clock_output, hsitrim, sysclk_config; own firmwares multi/pin_pulser (a "button" on another chip), wdg_margin.
import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../src/board/board';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;
const one = (elf: string, nets: BoardConfig['nets'] = [], cfg: Partial<BoardConfig> = {}, chip: Record<string, unknown> = {}): MultiBoard => multiBoard([{ id: 'A', elf, cfg: chip as never }], nets, cfg);

/** Number of "awake" lines of the standby examples. */
const wakes = (text: string): number => (text.match(/awake, \d+/g) ?? []).length;

describe('examples/standby_autowake (auto-wakeup, standby)', () => {
  it('the chip goes to standby, wakes up on the AWU event (line 9 as an event), prints "awake, n" and sleeps again: every 32.8 ms with the prescaler 64 and the window 63', () => {
    const b = one('standby_autowake_fast.elf');
    b.board.runUntilTime(100 * MS);
    const t = b.text('A');
    expect(t).toContain('entering sleep loop');
    // 5 ms of delay, then the first counts: 64 counts of 64 / 128 kHz = 32 ms (+ the start-up of the program); wake-ups at ≈ 38, 71, 103 ms …
    expect(wakes(t)).toBe(2);
    expect(t).toMatch(/awake, 0[\s\S]*awake, 1/);
    b.board.runUntilTime(400 * MS);
    expect(wakes(b.text('A'))).toBeGreaterThanOrEqual(10);
  }, 120_000);

  // the original takes 5 s of emulated time for its delay alone (minutes of test time): only with EMU_SLOW=1
  it.skipIf(process.env['EMU_SLOW'] !== '1')('the original (prescaler 4096: a wake-up every 2.05 s, 5 s of delay first) wakes up too', () => {
    const b = one('standby_autowake.elf');
    b.board.runUntilTime(7_300 * MS);
    expect(wakes(b.text('A'))).toBe(1);
  }, 300_000);
});

describe('examples/standby_btn (wake-up by an EXTI event)', () => {
  it('the original writes PWR_CTLR without RCC_APB1PCENR.PWREN: PDDS is lost and the chip is reset at every wfe, also without a button (measured, PWRPROBE half.4)', () => {
    const b = one('standby_btn_fast.elf');
    b.board.runUntilTime(50 * MS);
    expect(wakes(b.text('A'))).toBe(0);
    expect(b.text('A').split('low power example').length - 1).toBeGreaterThan(4);
    expect(b.board.chip('A').resetCounts['lowpower']).toBeGreaterThan(4);
    const ids = b.board.warnings().map((w) => w.id);
    for (const id of ['W-CLK', 'W-PWR-RESET']) expect(ids).toContain(id);
  }, 120_000);

  it('with the clock of the PWR on a falling edge on PD2 wakes the chip; the 5 ms delay after the wake-up is part of the program', () => {
    const gen = { id: 'g', type: 'generator', waveform: { kind: 'edges', initial: 1, edges: [{ tNs: 60 * MS, level: 0 }, { tNs: 61 * MS, level: 1 }, { tNs: 90 * MS, level: 0 }, { tNs: 91 * MS, level: 1 }] } };
    const b = one('standby_btn_clock.elf', [{ id: 'BTN', pins: ['A.PD2', 'g.out'] }], { components: [gen] });
    b.board.runUntilTime(50 * MS);
    expect(wakes(b.text('A'))).toBe(0); // asleep (standby): nothing happens without an edge
    b.board.runUntilTime(80 * MS);
    expect(wakes(b.text('A'))).toBe(1);
    b.board.runUntilTime(200 * MS);
    expect(wakes(b.text('A'))).toBe(2);
  }, 120_000);

  it('another chip as the button (multi/pin_pulser): the sleeping chip wakes at every falling edge; causal = lockstep for any batch length and with variations', () => {
    const mk = (cfg: Partial<BoardConfig>): MultiBoard => multiBoard([{ id: 'A', elf: 'standby_btn_clock.elf' }, { id: 'B', elf: 'pin_pulser.elf' }], [{ id: 'BTN', pins: ['A.PD2', 'B.PD2'] }], cfg);
    const l = mk({ scheduler: 'lockstep' });
    l.board.runUntilTime(55 * MS);
    expect(wakes(l.text('A'))).toBe(2); // falling edges at ≈ 22 and 44 ms (the first one comes after A has settled into standby)
    for (const cfg of [{ scheduler: 'causal' as const, batchNs: 173_000 }, { scheduler: 'causal' as const, profile: 'standalone' as const, seed: 4 }]) {
      const ref = mk({ scheduler: 'lockstep', ...(cfg.profile ? { profile: cfg.profile, seed: cfg.seed } : {}) });
      const c = mk(cfg);
      ref.board.runUntilTime(55 * MS);
      c.board.runUntilTime(55 * MS);
      expect(diffBoards(ref.board, c.board)).toBeNull();
    }
  }, 300_000);
});

describe('examples/optionbytes and optiondata', () => {
  it('optionbytes: erases the option bytes, writes RDPR and USER (boot loader, NRST on PD7): the registers and the memory show it', () => {
    const b = one('optionbytes.elf');
    b.board.runUntilTime(500 * MS);
    expect(b.text('A')).toBe('Option bytes started as:0af5\nAfter Clear:ffff\nAfter Write:10ef\n');
    const m = b.board.chip('A');
    expect([m.optionBytes.byte(0), m.optionBytes.byte(1), m.optionBytes.byte(2), m.optionBytes.byte(3)]).toEqual([0xa5, 0x5a, 0xef, 0x10]);
  }, 120_000);

  it('optiondata: counts the boots in Data0; the value survives a reset and the next boot reads it', () => {
    const b = one('optiondata.elf');
    b.board.runUntilTime(500 * MS);
    const m = b.board.chip('A');
    expect(b.text('A')).toBe('Boot count is 0\n'); // Data0 was 0xFF: 0xFF + 1 = 0 (8 bit)
    expect(m.optionBytes.byte(4)).toBe(0);
    m.resetChip('software');
    b.board.runUntilTime(1_000 * MS);
    expect(b.text('A')).toBe('Boot count is 0\nBoot count is 1\n'); // (the console text is cumulative)
    expect(m.optionBytes.byte(4)).toBe(1);
    expect(m.optionBytes.byte(8)).toBe(0xff); // WRPR0 and its inverse survived the rewrite
    expect(m.optionBytes.byte(9)).toBe(0x00);
  }, 120_000);
});

describe('examples/external_crystal, mco_clock_output, hsitrim, sysclk_config', () => {
  const edgesIn = (b: MultiBoard, net: string, t: number, len: number): number => b.board.nets.waveform(b.board.nets.net(net)!, t, t + len).length - 1;

  it('external_crystal: the HSE from the board configuration is the system clock (24 MHz, SWS = HSE), the LEDs blink every 250 ms', () => {
    const b = one('external_crystal.elf', [{ id: 'L', pins: ['A.PD0', 'led.a'] }], { components: [{ id: 'led', type: 'led' }] }, { clock: { hseAvailable: true } });
    b.board.runUntilTime(700 * MS);
    const m = b.board.chip('A');
    expect(m.rcc.peek32(4) & 0xc).toBe(0x4);
    expect(m.rcc.hclkHz()).toBe(24_000_000);
    const w = b.board.nets.waveform(b.board.nets.net('L')!, 0, 700 * MS).filter((x) => x.timeNs > 0);
    const times = w.map((x) => x.timeNs / MS);
    expect(times[times.length - 1]! - times[times.length - 2]!).toBeCloseTo(250, 0);
  }, 120_000);

  it('external_crystal on a board without an oscillator never gets past SystemInit (HSERDY never comes, §8.1)', () => {
    const b = one('external_crystal.elf', [{ id: 'L', pins: ['A.PD0', 'led.a'] }], { components: [{ id: 'led', type: 'led' }] });
    b.board.runUntilTime(300 * MS);
    expect(b.board.nets.waveform(b.board.nets.net('L')!, 0, 300 * MS).length).toBe(1);
  }, 120_000);

  it('mco_clock_output: the frequency on PC4 follows MCO[2:0]: nothing, SYSCLK 48 MHz, HSI 24 MHz, HSE 24 MHz, PLL 48 MHz (HSI doubled), nothing', () => {
    const b = one('mco_clock_output_fast.elf', [{ id: 'MCO', pins: ['A.PC4', 'pu.a'] }], { components: [{ id: 'pu', type: 'pullup' }] }, { clock: { hseAvailable: true } });
    const out: number[] = [];
    // the program shows every setting for 20 ms; the first one starts after the HSE (2 ms) and 50 ms of delay
    for (const t of [72, 92, 112, 132, 152, 172]) {
      b.board.runUntilTime((t + 1) * MS);
      out.push((edgesIn(b, 'MCO', t * MS, 1000) / 2) * 1e6); // edges in 1 µs → Hz
    }
    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(48e6, -6);
    expect(out[2]).toBeCloseTo(24e6, -6);
    expect(out[3]).toBeCloseTo(24e6, -6);
    expect(out[4]).toBeCloseTo(48e6, -6);
    expect(out[5]).toBe(0);
    expect(b.text('A')).toContain('PLLCLK signal on MCO');
  }, 120_000);

  it('hsitrim: "." and "," from the console change HSITRIM; the HSI on PC4 follows by 60 kHz per step', () => {
    const b = one('hsitrim.elf', [{ id: 'MCO', pins: ['A.PC4', 'pu.a'] }], { components: [{ id: 'pu', type: 'pullup' }] });
    b.board.runUntilTime(120 * MS);
    expect(b.text('A')).toContain('HSITRIM: 0x10');
    const f = (): number => (edgesIn(b, 'MCO', b.board.timeNs - 2 * MS, 100_000) / 2) * 1e4; // edges in 100 µs → Hz (resolution 10 kHz)
    expect(f()).toBeCloseTo(24e6, -5);
    b.board.sendConsoleInput('A', '.');
    b.board.runUntilTime(b.board.timeNs + 20 * MS);
    expect(b.text('A')).toContain('Setting HSITRIM to: 0x11');
    expect(Math.abs(f() - 24.06e6)).toBeLessThan(20_000);
    b.board.sendConsoleInput('A', ',');
    b.board.runUntilTime(b.board.timeNs + 20 * MS);
    b.board.sendConsoleInput('A', ',');
    b.board.runUntilTime(b.board.timeNs + 20 * MS);
    expect(b.text('A')).toContain('Setting HSITRIM to: 0x0F');
    expect(Math.abs(f() - 23.94e6)).toBeLessThan(20_000);
  }, 120_000);

  it('sysclk_config: HSE + PLL (48 MHz) with the clock security system and the MCO; when the HSE fails the system goes on with the HSI and the example reports it', () => {
    const b = one('sysclk_config.elf', [{ id: 'MCO', pins: ['A.PC4', 'pu.a'] }], { components: [{ id: 'pu', type: 'pullup' }] }, { clock: { hseAvailable: true } });
    b.board.runUntilTime(500 * MS);
    const m = b.board.chip('A');
    expect(m.rcc.hclkHz()).toBe(48_000_000);
    expect(b.text('A')).toContain('Sysclk source = PLL');
    expect(b.text('A')).toContain('Clk Security Enabled');
    expect(b.text('A')).not.toContain('HSE Fail, switched');
    b.board.failHse('A');
    b.board.runUntilTime(900 * MS);
    expect(m.rcc.hclkHz()).toBe(24_000_000);
    expect(b.text('A')).toContain('HSE Fail, switched to HSI, no PLL');
    expect(m.rcc.peek32(4) & 0xc).toBe(0); // SWS = HSI
    expect(m.rcc.peek32(8) & (1 << 7)).toBe(0); // the NMI handler of ch32fun cleared CSSF
  }, 180_000);
});

describe('multi/wdg_margin: the feeding of the IWDG has almost no margin', () => {
  it('with the nominal HSI (dev profile) the chip is never reset; an HSI slower than −1 % makes it late (standalone, seeds): the reset counter says so', () => {
    const nominal = one('wdg_margin.elf');
    nominal.board.runUntilTime(400 * MS);
    expect(nominal.board.chip('A').resetCounts['watchdog']).toBe(0);
    expect(nominal.word('A', 'g_loops')).toBeGreaterThanOrEqual(3);
    const slow = one('wdg_margin.elf', [], {}, { clock: { hsiHz: 23_700_000 } }); // −1.25 %: 99 ms of the program are 100.3 ms of the LSI
    slow.board.runUntilTime(400 * MS);
    expect(slow.board.chip('A').resetCounts['watchdog']).toBeGreaterThanOrEqual(2);
    const fast = one('wdg_margin.elf', [], {}, { clock: { hsiHz: 24_300_000 } });
    fast.board.runUntilTime(400 * MS);
    expect(fast.board.chip('A').resetCounts['watchdog']).toBe(0);
  }, 180_000);
});
