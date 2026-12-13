// M22 (faze/F10): TIM3, the streamlined timer of the CH32V006 / V007 (RM CH32V00x chapter 13): counter modes, update and preload, DMA requests of channels 3 and 4, the compare events of channels 1 and 2 as the trigger of the injected ADC group.
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { advance, r32, w32 } from './helpers/machine';

const TIM3 = 0x40000800;
const RCC = 0x40021000;
const ADC = 0x40012400;
const CTLR = 0, DMAINTENR = 4, CNT = 8, ATRLR = 0xc, CH1 = 0x10, CH2 = 0x14, CH3 = 0x18, CH4 = 0x1c;

function chip() {
  const m = new Machine({ part: 'CH32V006F8P7', timing: { model: 'instruction' } });
  m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  w32(m, RCC + 0x1c, 1 << 2); // TIM3EN
  const dma: Array<[number, number]> = []; // [channel, cycle]
  const orig = m.tim3!.onDmaRequest!;
  m.tim3!.onDmaRequest = (ch, cycle) => {
    dma.push([ch, cycle]);
    orig(ch, cycle);
  };
  const trig: Array<[number, number]> = [];
  const origT = m.tim3!.onTrigger!;
  m.tim3!.onTrigger = (ch, cycle) => {
    trig.push([ch, cycle]);
    origT(ch, cycle);
  };
  return { m, dma, trig, cnt: () => m.bus.peek(TIM3 + CNT, 4) };
}

describe('TIM3 registers', () => {
  it('reset values (RM 13.4: ATRLR = 0xFFFF), 16 bit registers, the clock gate and the reset in RCC', () => {
    const { m } = chip();
    expect(m.bus.peek(TIM3 + CTLR, 4)).toBe(0);
    expect(m.bus.peek(TIM3 + ATRLR, 4)).toBe(0xffff);
    w32(m, TIM3 + ATRLR, 0x12345);
    expect(m.bus.peek(TIM3 + ATRLR, 4)).toBe(0x2345);
    w32(m, TIM3 + CTLR, 0xffff);
    expect(m.bus.peek(TIM3 + CTLR, 4)).toBe(0x07f3);
    w32(m, RCC + 0x10, 1 << 2); // TIM3RST
    expect(m.bus.peek(TIM3 + ATRLR, 4)).toBe(0xffff);
    expect(m.bus.peek(TIM3 + CTLR, 4)).toBe(0);
  });
});

describe('TIM3 counter', () => {
  it('counts HCLK cycles up to ATRLR and starts again at 0', () => {
    const { m, cnt } = chip();
    w32(m, TIM3 + ATRLR, 99);
    w32(m, TIM3 + CTLR, 1);
    advance(m, 10);
    expect(cnt()).toBe(10);
    advance(m, 90);
    expect(cnt()).toBe(0);
    advance(m, 37);
    expect(cnt()).toBe(37);
    w32(m, TIM3 + CTLR, 0); // stop: the value stays
    advance(m, 50);
    expect(cnt()).toBe(37);
    w32(m, TIM3 + CNT, 5);
    expect(cnt()).toBe(5);
  });

  it('counts down with DIR: from ATRLR to 0, then ATRLR again', () => {
    const { m, cnt } = chip();
    w32(m, TIM3 + ATRLR, 9);
    w32(m, TIM3 + CNT, 9);
    w32(m, TIM3 + CTLR, 1 | (1 << 4));
    advance(m, 3);
    expect(cnt()).toBe(6);
    advance(m, 7); // 9 → … → 0 → 9
    expect(cnt()).toBe(9);
  });

  it('center aligned: up to ATRLR and down to 0 (the period is 2 · ATRLR cycles)', () => {
    const { m, cnt } = chip();
    w32(m, TIM3 + ATRLR, 10);
    w32(m, TIM3 + CTLR, 1 | (1 << 5));
    advance(m, 10);
    expect(cnt()).toBe(10);
    advance(m, 4);
    expect(cnt()).toBe(6);
    advance(m, 6);
    expect(cnt()).toBe(0);
    advance(m, 3);
    expect(cnt()).toBe(3);
  });

  it('ARPE: a new ATRLR acts at the update event; without ARPE at once', () => {
    const { m, cnt } = chip();
    w32(m, TIM3 + ATRLR, 99);
    w32(m, TIM3 + CTLR, 1 | (1 << 7));
    advance(m, 20);
    w32(m, TIM3 + ATRLR, 9); // preloaded
    advance(m, 80); // the update at 100: the new period starts
    expect(cnt()).toBe(0);
    advance(m, 12);
    expect(cnt()).toBe(2);
    const x = chip();
    w32(x.m, TIM3 + ATRLR, 99);
    w32(x.m, TIM3 + CTLR, 1);
    advance(x.m, 20);
    w32(x.m, TIM3 + ATRLR, 9);
    advance(x.m, 5);
    expect(x.cnt()).toBe(5); // immediately
    advance(x.m, 5);
    expect(x.cnt()).toBe(0);
  });
});

describe('TIM3 events', () => {
  it('channels 3 and 4 request the DMA at the match when CC3DE / CC4DE are set (DMA channels 1 and 4); channels 1 and 2 only give the trigger', () => {
    const { m, dma, trig } = chip();
    w32(m, TIM3 + ATRLR, 99);
    w32(m, TIM3 + CH1, 10);
    w32(m, TIM3 + CH2, 20);
    w32(m, TIM3 + CH3, 30);
    w32(m, TIM3 + CH4, 40);
    w32(m, TIM3 + DMAINTENR, (1 << 11) | (1 << 12));
    const t0 = m.cpu.cycles;
    w32(m, TIM3 + CTLR, 1);
    advance(m, 250);
    expect(dma.map(([ch, c]) => [ch, c - t0])).toEqual([[3, 30], [4, 40], [3, 130], [4, 140], [3, 230], [4, 240]]);
    expect(trig.map(([ch, c]) => [ch, c - t0])).toEqual([[1, 10], [2, 20], [1, 110], [2, 120], [1, 210], [2, 220]]);
    w32(m, TIM3 + DMAINTENR, 1 << 12);
    dma.length = 0;
    advance(m, 100);
    expect(dma.every(([ch]) => ch === 4)).toBe(true);
    expect(dma).toHaveLength(1);
  });

  it('center aligned: CMS = 01 matches counting down only, 10 counting up only, 11 both', () => {
    const per = (cms: number): number[] => {
      const { m, dma } = chip();
      w32(m, TIM3 + ATRLR, 10);
      w32(m, TIM3 + CH3, 4);
      w32(m, TIM3 + DMAINTENR, 1 << 11);
      const t0 = m.cpu.cycles;
      w32(m, TIM3 + CTLR, 1 | (cms << 5));
      advance(m, 40);
      return dma.map(([, c]) => c - t0);
    };
    expect(per(1)).toEqual([16, 36]); // down: the phases 2 · 10 − 4 = 16 of every 20
    expect(per(2)).toEqual([4, 24]); // up
    expect(per(3)).toEqual([4, 16, 24, 36]);
  });

  it('the DMA controller gets the request: TIM3_CH3 moves words to GPIOD_OUTDR (DMA channel 1)', () => {
    const { m } = chip();
    w32(m, RCC + 0x14, 1 | 4); // DMA1EN, SRAM
    w32(m, RCC + 0x18, (1 << 5)); // GPIOD
    const buf = 0x20000100;
    for (let i = 0; i < 4; i++) w32(m, buf + 4 * i, 0x10 + i);
    w32(m, 0x40020000 + 0x10, 0x40011400 + 0x0c); // CH1 PADDR = GPIOD_OUTDR
    w32(m, 0x40020000 + 0x14, buf);
    w32(m, 0x40020000 + 0x0c, 4);
    w32(m, 0x40020000 + 0x08, 1 | (1 << 4) | (1 << 7) | (2 << 8) | (2 << 10)); // EN, DIR memory → peripheral, MINC, 32 bit
    w32(m, TIM3 + ATRLR, 49);
    w32(m, TIM3 + CH3, 7);
    w32(m, TIM3 + DMAINTENR, 1 << 11);
    w32(m, TIM3 + CTLR, 1);
    advance(m, 60); // the matches are at the cycles 7, 57, 107, 157 …
    expect(r32(m, 0x40011400 + 0x0c)).toBe(0x11);
    advance(m, 100);
    expect(r32(m, 0x40011400 + 0x0c)).toBe(0x13);
    advance(m, 200);
    expect(r32(m, 0x40011400 + 0x0c)).toBe(0x13); // four words, then the channel stops
    expect(r32(m, 0x40020000 + 0x0c)).toBe(0); // the end of the transfer leaves EN and CNTR = 0 (as measured on the CH32V003, A-026)
    expect(m.bus.peek(0x40020000, 4) & 2).not.toBe(0); // TCIF1
  });

  it('the compare event of channel 1 is the trigger of the injected group of the ADC (JEXTSEL = 100): a conversion per period', () => {
    const { m } = chip();
    w32(m, RCC + 0x18, 1 << 9); // ADC1EN
    w32(m, ADC + 8, 1); // ADON
    w32(m, ADC + 0x38, 3 << 20 | 0); // JL = 3 (4 conversions), all of channel 0
    w32(m, ADC + 8, 1 | (4 << 12) | (1 << 15)); // JEXTSEL = 100, JEXTTRIG
    w32(m, TIM3 + ATRLR, 999);
    w32(m, TIM3 + CH1, 100);
    w32(m, TIM3 + CTLR, 1);
    advance(m, 2000);
    expect(m.bus.peek(ADC, 4) & 4).not.toBe(0); // JEOC
  });
});
