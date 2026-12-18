import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { partOf } from '../src/chips';
import { advance, r32, w32 } from './helpers/machine';

const irq = partOf().chip.irq;
const Irq = { SYSTICK: irq['SysTick']!, SWI: irq['Software']! } as const;

const RCC = 0x40021000;
const FLASH = 0x40022000;
const PFIC = 0xe000e000;
const STK = 0xe000f000;

const mk = (cfg = {}) => new Machine({ timing: { model: 'instruction' }, ...cfg });

describe('RCC (ZADANI.md §8.1, TRM chapter 3)', () => {
  it('reset values: CTLR 0x0000xx83, CFGR0, AHBPCENR 4, RSTSCKR 0x10000000 (the boot loader ran first)', () => {
    const m = mk();
    expect(r32(m, RCC) & 0xff).toBe(0x83);
    expect(r32(m, RCC) >>> 16).toBe(0);
    expect(r32(m, RCC + 0x04)).toBe(0x20);
    expect(r32(m, RCC + 0x14)).toBe(4); // measured, the TRM says 0x14 (Q-034)
    expect(r32(m, RCC + 0x24) >>> 0).toBe(0x10000000);
    const direct = new Machine({ optionBytes: { user: 0xd5 } }); // START_MODE = 0: straight into the user flash
    expect(r32(direct, RCC + 0x24) >>> 0).toBe(0x08000000); // PORRSTF alone (measured, FLASHPROBE power.mode0)
    expect(m.rcc.hclkHz()).toBe(8_000_000);
  });

  it('HPRE table (TRM 3.4.2) and SYSCLK sources', () => {
    const m = mk();
    const div = [1, 2, 3, 4, 5, 6, 7, 8, 2, 4, 8, 16, 32, 64, 128, 256];
    for (let h = 0; h < 16; h++) {
      w32(m, RCC + 4, h << 4);
      expect(m.rcc.hclkHz(), `HPRE ${h}`).toBe(Math.floor(24_000_000 / div[h]!));
    }
  });

  it('PLLRDY follows PLLON after the PLL start-up time (not at once); SWS follows SW only when the source is ready, then by itself', () => {
    const m = mk({ clock: { pllStartupNs: 100_000 } });
    w32(m, RCC + 4, 0);
    w32(m, RCC, r32(m, RCC) | (1 << 24)); // PLLON
    expect(r32(m, RCC) & (1 << 25)).toBe(0);
    // switching to the PLL before it is ready waits for it (RCCPROBE sw.early)
    w32(m, RCC + 4, 2);
    advance(m, 10);
    expect((r32(m, RCC + 4) >>> 2) & 3).toBe(0);
    expect(m.rcc.hclkHz()).toBe(24_000_000);
    expect(m.warnings.records.some((w) => w.id === 'W-RCC-SW')).toBe(true);
    advance(m, 2_400 + 24); // 100 µs at 24 MHz
    expect(r32(m, RCC) & (1 << 25)).not.toBe(0);
    expect((r32(m, RCC + 4) >>> 2) & 3).toBe(2); // SWS = PLL without another write
    expect(m.rcc.hclkHz()).toBe(48_000_000);
    w32(m, RCC + 4, 3); // SW = 3 does not exist: nothing changes (sw.3-pll)
    expect(r32(m, RCC + 4)).toBe(0xa);
    w32(m, RCC + 4, 0);
    expect((r32(m, RCC + 4) >>> 2) & 3).toBe(2); // the read right behind the write still shows the old source (sw.down.sws)
    advance(m, 3);
    expect((r32(m, RCC + 4) >>> 2) & 3).toBe(0);
  });

  it('the PLL of the CH32V003 is ready 5 cycles of the HSI behind PLLON, read two cycles of HCLK later (RCCPROBE pll.on*); the CH32V00x keeps the estimate of 100 µs', () => {
    const m = mk();
    w32(m, RCC + 4, 0);
    w32(m, RCC, r32(m, RCC) | (1 << 24));
    advance(m, 6);
    expect(r32(m, RCC) & (1 << 25)).toBe(0);
    advance(m, 1);
    expect(r32(m, RCC) & (1 << 25)).not.toBe(0);
    const x = mk({ part: 'CH32V006K8U7' });
    w32(x, RCC + 4, 0);
    w32(x, RCC, r32(x, RCC) | (1 << 24));
    advance(x, 2_300);
    expect(r32(x, RCC) & (1 << 25)).toBe(0);
    advance(x, 200);
    expect(r32(x, RCC) & (1 << 25)).not.toBe(0);
  });

  it('the ready flags are kept only when their interrupt is enabled at that moment; the interrupt 19 is a level', () => {
    const m = mk();
    w32(m, RCC + 4, 0);
    w32(m, RCC, r32(m, RCC) | (1 << 24));
    advance(m, 20);
    w32(m, RCC + 8, 1 << 12); // PLLRDYIE comes too late (flag.ie)
    expect(r32(m, RCC + 8)).toBe(1 << 12);
    expect(m.pfic.isPending(19)).toBe(false);
    w32(m, RCC, r32(m, RCC) & ~(1 << 24));
    w32(m, RCC, r32(m, RCC) | (1 << 24));
    advance(m, 20);
    expect(r32(m, RCC + 8)).toBe((1 << 12) | (1 << 4));
    expect(m.pfic.isPending(19)).toBe(true);
    w32(m, PFIC + 0x280, 1 << 19); // IPRR: the flag stands, so it is pending again (flag.pend)
    expect(m.pfic.isPending(19)).toBe(true);
    w32(m, RCC + 8, (1 << 12) | (1 << 20)); // PLLRDYC
    expect(r32(m, RCC + 8)).toBe(1 << 12);
    expect(m.pfic.isPending(19)).toBe(true); // once pending it stays so
    w32(m, PFIC + 0x280, 1 << 19);
    expect(m.pfic.isPending(19)).toBe(false);
  });

  it('RMVF keeps its value until a reset; a reset keeps CNT and CMP of the SysTick and clears CTLR and SR (RCCPROBE rmvf, reset.*)', () => {
    const m = mk();
    w32(m, RCC + 0x24, 1 << 24);
    expect(r32(m, RCC + 0x24)).toBe(1 << 24);
    w32(m, STK + 0x10, 1234);
    w32(m, STK, 5);
    advance(m, 100);
    m.resetChip('software');
    expect(r32(m, RCC + 0x24) >>> 0).toBe(0x10000000);
    expect(r32(m, STK)).toBe(0);
    expect(r32(m, STK + 8)).toBe(99);
    expect(r32(m, STK + 0x10)).toBe(1234);
    const power = new Machine({ timing: { model: 'instruction' }, ramInit: { mode: 'random' } });
    expect(r32(power, STK + 8)).not.toBe(0); // no defined value after power-on (val.first)
  });

  it('RCC_APB1PRSTR.PWRRST stops the clock of the chip: core, SysTick and timers stand until the watchdog resets it (RCCPROBE pwrrst.*, P12 a)', () => {
    const m = mk();
    m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    w32(m, RCC + 0x1c, 1); // TIM2
    w32(m, 0x4000_002c, 0xffff);
    w32(m, 0x4000_0000, 1);
    w32(m, STK, 5);
    w32(m, RCC + 0x10, 1 << 28);
    m.runUntilNs(m.timeNs + 250); // 2 cycles of 8 MHz
    w32(m, RCC + 0x10, 0); // in time
    m.runUntilNs(m.timeNs + 100_000);
    expect(m.rcc.stopped).toBe(false);
    w32(m, 0x4000_3000, 0x5555);
    w32(m, 0x4000_3008, 99); // 100 · 4 / 128 kHz = 3.1 ms
    w32(m, 0x4000_3000, 0xaaaa);
    w32(m, 0x4000_3000, 0xcccc);
    w32(m, RCC + 0x10, 1 << 28);
    m.runUntilNs(m.timeNs + 10_000);
    expect(m.rcc.stopped).toBe(true);
    expect(m.warnings.records.some((x) => x.id === 'W-RCC-STOP')).toBe(true);
    const cnt = r32(m, STK + 8);
    const t = m.timeNs;
    m.runUntilNs(t + 2_000_000);
    expect(r32(m, STK + 8)).toBe(cnt);
    const copy = mk();
    copy.loadState(m.saveState(-1));
    for (const x of [m, copy]) {
      x.runUntilNs(t + 2_000_000 + 2_000_000);
      expect(x.rcc.stopped).toBe(false);
      expect(x.resetCounts['watchdog']).toBe(1);
      expect(r32(x, RCC + 0x24) >>> 29).toBe(1); // IWDGRSTF
    }
  });

  it('PLL lock time is a real-time delay: it does not stretch when HCLK changes', () => {
    const m = mk({ clock: { pllStartupNs: 100_000 } });
    w32(m, RCC + 4, 0); // HCLK 24 MHz
    const t0 = m.timeNs;
    w32(m, RCC, r32(m, RCC) | (1 << 24));
    advance(m, 24 * 90); // 90 µs
    expect(r32(m, RCC) & (1 << 25)).toBe(0);
    advance(m, 24 * 12); // 102 µs total
    expect(r32(m, RCC) & (1 << 25)).not.toBe(0);
    expect(m.timeNs - t0).toBeGreaterThanOrEqual(100_000);
    w32(m, RCC + 4, 2); // switch to PLL: 48 MHz
    advance(m, 3);
    expect((r32(m, RCC + 4) >>> 2) & 3).toBe(2);
    expect(m.rcc.hclkHz()).toBe(48_000_000);
    expect(m.time.freqHz).toBe(48_000_000);
  });

  it('a clock-frequency change while a start-up is pending keeps the real-time delay', () => {
    const m = mk({ clock: { pllStartupNs: 200_000, hseAvailable: true, hseStartupNs: 100_000 } });
    w32(m, RCC + 4, 0); // 24 MHz
    w32(m, RCC, r32(m, RCC) | (1 << 24)); // PLLON, expect ready at 200 µs
    w32(m, RCC + 4, 0x70); // HPRE /8 → 3 MHz
    expect(m.rcc.hclkHz()).toBe(3_000_000);
    advance(m, 3 * 190);
    expect(r32(m, RCC) & (1 << 25)).toBe(0);
    advance(m, 3 * 15);
    expect(r32(m, RCC) & (1 << 25)).not.toBe(0);
  });

  it('HSE that does not oscillate never becomes ready; one that does becomes ready after its start-up time', () => {
    const off = mk();
    w32(off, RCC, r32(off, RCC) | (1 << 16));
    advance(off, 24_000 * 10);
    expect(r32(off, RCC) & (1 << 17)).toBe(0);
    const on = mk({ clock: { hseAvailable: true, hseStartupNs: 2_000_000, hseHz: 12_000_000 } });
    w32(on, RCC + 4, 0); // 24 MHz so that 2 ms = 48000 cycles
    w32(on, RCC + 8, 1 << 11); // HSERDYIE
    w32(on, RCC, r32(on, RCC) | (1 << 16));
    advance(on, 47_000);
    expect(r32(on, RCC) & (1 << 17)).toBe(0);
    advance(on, 2_000);
    expect(r32(on, RCC) & (1 << 17)).not.toBe(0);
    expect((r32(on, RCC + 8) >>> 3) & 1).toBe(1); // HSERDYF
    w32(on, RCC + 8, 1 << 19); // HSERDYC
    expect((r32(on, RCC + 8) >>> 3) & 1).toBe(0);
    w32(on, RCC + 4, 1); // SYSCLK = HSE 12 MHz
    expect(on.rcc.hclkHz()).toBe(12_000_000);
  });

  it('HSITRIM shifts the HSI frequency by about 60 kHz per step (TRM 3.4.1)', () => {
    const m = mk();
    w32(m, RCC + 4, 0);
    expect(m.rcc.hclkHz()).toBe(24_000_000);
    w32(m, RCC, (r32(m, RCC) & ~(0x1f << 3)) | (20 << 3));
    expect(m.rcc.hclkHz()).toBe(24_000_000 + 4 * 60_000);
    expect(m.time.freqHz).toBe(24_240_000);
  });

  it('per-chip actual HSI frequency (variation mode input), integer Hz', () => {
    const m = mk({ clock: { hsiHz: 23_819_873 } });
    w32(m, RCC + 4, 0);
    expect(m.time.freqHz).toBe(23_819_873);
  });

  it('PLLSRC cannot change while the PLL is on; HSION cannot be cleared while the HSI is the system clock', () => {
    const m = mk();
    w32(m, RCC, r32(m, RCC) | (1 << 24));
    w32(m, RCC + 4, 1 << 16);
    expect((r32(m, RCC + 4) >>> 16) & 1).toBe(0);
    w32(m, RCC, r32(m, RCC) & ~1);
    expect(r32(m, RCC) & 1).toBe(1);
  });

  it('peripheral clock enable registers keep their value; reset flags: RMVF clears them, SYSRESET sets SFTRSTF', () => {
    const m = mk();
    w32(m, RCC + 0x18, 0x00005a35);
    expect(r32(m, RCC + 0x18)).toBe(0x5a35);
    w32(m, RCC + 0x24, 1 << 24);
    expect(r32(m, RCC + 0x24) >>> 26).toBe(0);
    m.resetChip('software');
    expect(r32(m, RCC + 0x24) >>> 0).toBe(0x10000000);
    expect(r32(m, RCC + 0x18)).toBe(0); // registers back to reset values
    m.resetChip('watchdog');
    expect((r32(m, RCC + 0x24) >>> 29) & 1).toBe(1);
  });
});

describe('FLASH registers', () => {
  it('ACTLR stores the latency (other values invalid, warned)', () => {
    const m = mk();
    expect(r32(m, FLASH)).toBe(0);
    w32(m, FLASH, 1);
    expect(r32(m, FLASH)).toBe(1);
    w32(m, FLASH, 3);
    expect(m.warnings.records.some((w) => w.id === 'W-FLASH-LATENCY')).toBe(true);
    expect(r32(m, FLASH + 0x10)).toBe(0x8080);
    // the factory option bytes (A-045): not read protected, USER = 0xF5 (START_MODE 1), data bytes 0xFF → OBR = 0x03FFFFD4 as on the chip
    expect(r32(m, FLASH + 0x1c) >>> 0).toBe(0x03ffffd4);
  });
});

describe('PFIC (QingKe V2 manual chapter 3)', () => {
  it('reset: ISR0 = 0xC (NMI and EXC enabled), nothing pending', () => {
    const m = mk();
    expect(r32(m, PFIC)).toBe(0xc);
    expect(r32(m, PFIC + 0x20)).toBe(0);
    expect(m.cpu.irqPending).toBe(false);
  });

  it('IENR sets and IRER clears enable bits; NMI/EXC cannot be disabled; both are write-only', () => {
    const m = mk();
    w32(m, PFIC + 0x100, 1 << 12 | 1 << 14);
    expect(r32(m, PFIC)).toBe(0xc | 1 << 12 | 1 << 14);
    expect(r32(m, PFIC + 0x100)).toBe(0);
    w32(m, PFIC + 0x180, 0xffffffff);
    expect(r32(m, PFIC)).toBe(0xc);
    w32(m, PFIC + 0x104, 1 << 6); // interrupt 38 (TIM2)
    expect(r32(m, PFIC + 4)).toBe(1 << 6);
  });

  it('IPSR sets and IPRR clears pending; the CPU gets the interrupt only when it is enabled', () => {
    const m = mk();
    w32(m, PFIC + 0x200, 1 << Irq.SYSTICK);
    expect(r32(m, PFIC + 0x20)).toBe(1 << Irq.SYSTICK);
    expect(m.cpu.irqPending).toBe(false); // not enabled
    w32(m, PFIC + 0x100, 1 << Irq.SYSTICK);
    expect(m.cpu.irqPending).toBe(true);
    expect(m.cpu.irqNumber).toBe(Irq.SYSTICK);
    w32(m, PFIC + 0x280, 1 << Irq.SYSTICK);
    expect(m.cpu.irqPending).toBe(false);
  });

  it('SEVONPEND (SCTLR bit 4): a NEW pending signal of a disabled interrupt registers an event (manual 5.2), it is not a wake-up of its own', () => {
    const m = mk();
    w32(m, PFIC + 0xd10, 1 << 4);
    w32(m, PFIC + 0x200, 1 << 14);
    expect(m.cpu.eventLatch).toBe(true);
    expect(m.cpu.irqPending).toBe(false); // not enabled
  });

  it('priority: the smaller value wins; ITHRESDR masks interrupts with priority ≥ threshold; IPRIOR is a byte array', () => {
    const m = mk();
    m.bus.write(PFIC + 0x400 + 12, 1, 0x80); // SysTick priority 2 (bits 7:6)
    m.bus.write(PFIC + 0x400 + 14, 1, 0x40); // SW priority 1
    expect(m.bus.read(PFIC + 0x400 + 12, 1)).toBe(0x80);
    expect(m.bus.read(PFIC + 0x400 + 12, 4) >>> 0).toBe(0x00400080); // bytes 12..15: SysTick 0x80, SW 0x40
    m.bus.write(PFIC + 0x400 + 16, 1, 0xff); // [5:0] fixed to 0
    expect(m.bus.read(PFIC + 0x400 + 16, 1)).toBe(0xc0);
    m.bus.write(PFIC + 0x400 + 13, 1, 0xff); // interrupt 13 does not exist on the CH32V003 (probe_core_a c1)
    expect(m.bus.read(PFIC + 0x400 + 13, 1)).toBe(0);
    w32(m, PFIC + 0x100, 1 << 12 | 1 << 14);
    w32(m, PFIC + 0x200, 1 << 12 | 1 << 14);
    expect(m.cpu.irqNumber).toBe(14);
    w32(m, PFIC + 0x40, 0x40); // threshold: priority ≥ 1 does not run
    expect(m.cpu.irqPending).toBe(false);
  });

  it('VTFIDR is a byte-addressable pair; VTFADDRR stores the address and the enable bit', () => {
    const m = mk();
    m.bus.write(PFIC + 0x50, 1, 12);
    m.bus.write(PFIC + 0x51, 1, 38);
    expect(r32(m, PFIC + 0x50)).toBe(12 | 38 << 8);
    w32(m, PFIC + 0x60, 0x00000801);
    expect(r32(m, PFIC + 0x60)).toBe(0x801);
  });

  it('read-only registers ignore writes (ISR, IPR, IACTR)', () => {
    const m = mk();
    w32(m, PFIC, 0xffffffff);
    w32(m, PFIC + 0x20, 0xffffffff);
    w32(m, PFIC + 0x300, 0xffffffff);
    expect(r32(m, PFIC)).toBe(0xc);
    expect(r32(m, PFIC + 0x20)).toBe(0);
    expect(r32(m, PFIC + 0x300)).toBe(0);
  });

  it('peek has no side effects and equals read for all register types', () => {
    const m = mk();
    for (const off of [0, 0x20, 0x40, 0x48, 0x4c, 0x50, 0x60, 0x100, 0x180, 0x200, 0x280, 0x300, 0x400, 0xd10]) {
      expect(m.bus.peek(PFIC + off, 4)).toBe(m.bus.read(PFIC + off, 4));
    }
  });

  describe('chip reset (other chips on the board keep running)', () => {
    const resetProgram = (word: number) => {
      // lui a5, 0xE000E ; lui a4, <hi> ; addi a4, a4, <lo> ; sw a4, off(a5) ; loop: j loop
      const m = mk();
      return { m, word };
    };
    it('PFIC_CFGR with key 0xBEEF and SYSRESET resets the chip after the writing instruction; no key → no reset', () => {
      void resetProgram;
      const m = mk();
      m.bus.ram8[7] = 0x77;
      m.cpu.mtvec = 0x400; // fetches from empty flash trap to here
      m.cpu.pc = 0x120;
      w32(m, PFIC + 0x48, 0x00000080); // no key
      m.runUntil(m.cpu.cycles + 1);
      expect(m.cpu.pc).not.toBe(0);
      w32(m, PFIC + 0x48, 0xbeef0080);
      m.cpu.state = 0;
      m.runUntil(m.cpu.cycles + 1);
      expect(m.cpu.pc).toBe(0);
      expect(m.bus.ram8[7]).toBe(0x77);
      expect((r32(m, RCC + 0x24) >>> 28) & 1).toBe(1);
    });
    it('PFIC_SCTLR bit 31 resets without a key', () => {
      const m = mk();
      m.cpu.mtvec = 0x400;
      m.cpu.pc = 0x200;
      w32(m, PFIC + 0xd10, 0x80000000);
      m.runUntil(m.cpu.cycles + 1);
      expect(m.cpu.pc).toBe(0);
    });
  });
});

describe('SysTick (TRM 6.5.4, ZADANI.md §8.1), as measured (RCCPROBE stk.*, div8.*, irq.*)', () => {
  it('CNT is derived from the cycle counter: a store counts from the next cycle on; HCLK/8 has a prescaler that runs freely', () => {
    const m = mk();
    w32(m, STK + 0, 5); // STE | STCLK: HCLK
    advance(m, 1);
    expect(r32(m, STK + 8)).toBe(0);
    advance(m, 33);
    expect(r32(m, STK + 8)).toBe(33);
    w32(m, STK + 8, 1000);
    advance(m, 5);
    expect(r32(m, STK + 8)).toBe(1004);
    w32(m, STK + 0, 0); // the tick of this cycle still counts (stk.stop)
    advance(m, 500);
    expect(r32(m, STK + 8)).toBe(1005);
    w32(m, STK + 8, 0);
    advance(m, 8 - (m.cpu.cycles % 8) + 2); // 2 cycles behind a tick of the prescaler
    w32(m, STK + 0, 1);
    advance(m, 8 + 5);
    expect(r32(m, STK + 8)).toBe(1); // the first tick of the prescaler behind the start
    w32(m, STK + 0x10, 500); // no store moves the prescaler
    advance(m, 1);
    expect(r32(m, STK + 8)).toBe(2);
    advance(m, 80);
    expect(r32(m, STK + 8)).toBe(12);
  });

  it('CNTIF is set by the tick that finds CNT = CMP, so it is read one cycle later; writing 0 clears it, also in the cycle of that tick; the counter keeps counting without STRE', () => {
    const m = mk();
    w32(m, STK + 0x10, 100);
    w32(m, STK + 0, 5);
    advance(m, 101);
    expect(r32(m, STK + 8)).toBe(100);
    expect(r32(m, STK + 4)).toBe(0);
    advance(m, 1);
    expect(r32(m, STK + 4)).toBe(1);
    w32(m, STK + 4, 1); // writing 1 has no effect
    expect(r32(m, STK + 4)).toBe(1);
    w32(m, STK + 4, 0);
    expect(r32(m, STK + 4)).toBe(0);
    advance(m, 50);
    expect(r32(m, STK + 8)).toBe(151);
    expect(r32(m, STK + 4)).toBe(0);
    w32(m, STK + 0x10, 200);
    advance(m, 1);
    advance(m, 200 - r32(m, STK + 8));
    expect(r32(m, STK + 8)).toBe(200);
    w32(m, STK + 4, 0); // the store wins (stk.clear)
    advance(m, 3);
    expect(r32(m, STK + 4)).toBe(0);
  });

  it('STRE: the period is CMP + 1 ticks, also for CMP = 0; a start with CNT = CMP sets CNTIF at once; CNT above CMP counts on to 2^32', () => {
    const m = mk();
    w32(m, PFIC + 0x100, 1 << Irq.SYSTICK);
    w32(m, STK + 0x10, 9);
    w32(m, STK + 0, 1 | 2 | 4 | 8); // STE | STIE | STCLK | STRE
    advance(m, 10);
    expect(r32(m, STK + 8)).toBe(9);
    expect(m.cpu.irqPending).toBe(true);
    advance(m, 1);
    expect(r32(m, STK + 4)).toBe(1);
    expect(r32(m, STK + 8)).toBe(0); // restarted
    w32(m, STK + 4, 0);
    advance(m, 9);
    expect(r32(m, STK + 4)).toBe(0);
    advance(m, 1);
    expect(r32(m, STK + 4)).toBe(1); // 10 ticks after the first match
    const z = mk();
    w32(z, STK, 0xd); // CNT = CMP = 0
    advance(z, 2);
    expect(r32(z, STK + 4)).toBe(1);
    expect(r32(z, STK + 8)).toBe(0);
    w32(z, STK + 4, 0);
    advance(z, 2);
    expect(r32(z, STK + 4)).toBe(1);
    const a = mk();
    w32(a, STK + 0x10, 5);
    w32(a, STK + 8, 0xffff_fffa);
    w32(a, STK, 0xd);
    advance(a, 12);
    expect(r32(a, STK + 8)).toBe(5);
    advance(a, 1);
    expect(r32(a, STK + 8)).toBe(0);
  });

  it('the interrupt 12 is a level: STIE set behind the match requests it, a handler that keeps CNTIF is entered again, IPRR does not help, clearing CNTIF leaves it pending', () => {
    const m = mk();
    w32(m, STK + 0x10, 10);
    w32(m, STK, 5);
    advance(m, 20);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(false);
    w32(m, STK, 7);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(true);
    w32(m, PFIC + 0x280, 1 << Irq.SYSTICK);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(true);
    m.pfic.onInterruptTaken(Irq.SYSTICK);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(false);
    m.cpu.mretHook!(Irq.SYSTICK);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(true);
    w32(m, STK + 4, 0);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(true);
    w32(m, PFIC + 0x280, 1 << Irq.SYSTICK);
    expect(m.pfic.isPending(Irq.SYSTICK)).toBe(false);
  });

  it('events fire at the exact cycle also when CNT is rewritten', () => {
    const m = mk();
    w32(m, STK + 0x10, 50);
    w32(m, STK + 0, 5);
    w32(m, STK + 8, 40); // 10 ticks to go
    advance(m, 11);
    expect(r32(m, STK + 4)).toBe(0);
    advance(m, 1);
    expect(r32(m, STK + 4)).toBe(1);
  });

  it('save/load: a restored SysTick matches at the same cycle, also in the cycle between the event and the flag', () => {
    const a = mk();
    w32(a, STK + 0x10, 1000);
    w32(a, STK + 0, 5);
    advance(a, 400);
    const snap = a.saveState();
    advance(a, 601);
    expect(r32(a, STK + 4)).toBe(0);
    const between = a.saveState();
    const b = mk();
    b.loadState(snap);
    advance(b, 601);
    expect(r32(b, STK + 4)).toBe(0);
    const c = mk();
    c.loadState(between);
    for (const m of [a, b, c]) {
      advance(m, 1);
      expect(r32(m, STK + 4)).toBe(1);
    }
  });

  it('bytes and half words can be read, a write of them does nothing (warning); the CH32V00x keeps the former model', () => {
    const m = mk();
    w32(m, STK + 0x10, 0x11223344);
    expect(m.bus.read(STK + 0x10, 1)).toBe(0x44);
    expect(m.bus.read(STK + 0x12, 2)).toBe(0x1122);
    m.bus.write(STK + 0x11, 1, 0xaa);
    m.bus.write(STK + 0x12, 2, 0xaa);
    expect(r32(m, STK + 0x10) >>> 0).toBe(0x11223344);
    expect(m.warnings.records.some((w) => w.id === 'W-SYSTICK')).toBe(true);
    const x = mk({ part: 'CH32V006K8U7' });
    w32(x, STK + 0x10, 0x11223344);
    x.bus.write(STK + 0x11, 1, 0xaa);
    expect(r32(x, STK + 0x10) >>> 0).toBe(0x1122aa44);
    w32(x, STK + 0x10, 100);
    w32(x, STK, 5);
    advance(x, 100);
    expect(r32(x, STK + 8)).toBe(100);
    expect(r32(x, STK + 4)).toBe(1);
    x.resetChip('software');
    expect(r32(x, STK + 8)).toBe(0);
  });
});

describe('ESIG and debug module', () => {
  it('ESIG: flash capacity and a per-chip UID derived from the chip index', () => {
    const a = new Machine({ index: 0 });
    const b = new Machine({ index: 1 });
    expect(a.bus.read(0x1ffff7e0, 2)).toBe(16);
    expect(a.bus.read(0x1ffff7e8, 4)).not.toBe(b.bus.read(0x1ffff7e8, 4));
    const c = new Machine({ uid: [1, 2, 3] });
    expect([c.bus.read(0x1ffff7e8, 4), c.bus.read(0x1ffff7ec, 4), c.bus.read(0x1ffff7f0, 4)]).toEqual([1, 2, 3]);
    c.bus.write(0x1ffff7e8, 4, 99);
    expect(c.bus.read(0x1ffff7e8, 4)).toBe(1);
  });

  it('DMDATA0/1 store values; DMSTATUS_SENTINEL reads 0 with a debugger attached, else all three read one random word and ignore writes', () => {
    const m = new Machine({ debuggerAttached: true });
    m.bus.write(0xe00000f4, 4, 0x80);
    m.bus.write(0xe00000f8, 4, 0x1234);
    expect(m.bus.read(0xe00000f4, 4)).toBe(0x80);
    expect(m.bus.read(0xe00000f8, 4)).toBe(0x1234);
    expect(m.bus.read(0xe00000fc, 4)).toBe(0);
    const d = new Machine({ debuggerAttached: false });
    const word = d.bus.read(0xe00000fc, 4);
    expect(word).not.toBe(0);
    d.bus.write(0xe00000f4, 4, 0x42);
    expect([d.bus.read(0xe00000f4, 4), d.bus.read(0xe00000f8, 4)]).toEqual([word, word]);
  });
});
