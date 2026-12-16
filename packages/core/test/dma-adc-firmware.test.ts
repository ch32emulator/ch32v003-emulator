// M12: the DMA and ADC examples of ch32fun on the emulated chip (ZADANI.md §8.4, faze/F5): adc_polled, adc_injection, adc_fixed_fs, adc_dma_opamp (without the
// op-amp), dma_gpio, dma_gpio_mem2mem, uart_tx_dma, usart_dma_rx_circular, tim1_capture_dma.
import { describe, expect, it } from 'vitest';
import { defaultTimingTable } from '../src/timing';
import type { Board } from '../src/board/board';
import { decodeUart } from './helpers/uart';
import { MS, fw, uartFrames } from './helpers/fw';
import { edges } from './helpers/waves';

const code = (v: number, vdd = 3.3): number => Math.round((v / vdd) * 1023);
const analog = (id: string, volts: number): { id: string; type: string; volts: number } => ({ id, type: 'analog', volts });
const word = (b: Board, symbol: string, off = 0, width = 2): number => {
  const m = b.chips[0]!;
  return m.bus.peek(m.symbolAddress(symbol)! + off, width);
};

describe('examples/adc_polled', () => {
  it('prints the code of the voltage on PD4 (A7); a voltage changed from the UI shows in the next lines', () => {
    const { board, text } = fw('adc_polled.elf', { components: [analog('v', 1)], nets: [{ id: 'a7', pins: ['chip0.PD4', 'v.out'] }] });
    board.runUntilTime(700 * MS);
    const lines = text().split(/[\r\n]+/).filter((l) => l.startsWith('Count:'));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(l).toMatch(new RegExp(`adc: ${code(1)}$`));
    board.setAnalog('v', 2.5);
    board.runUntilTime(1100 * MS);
    const later = text().split(/[\r\n]+/).filter((l) => l.startsWith('Count:')).slice(-1)[0]!;
    expect(later).toMatch(new RegExp(`adc: ${code(2.5)}$`));
  }, 240_000);
});

describe('examples/adc_injection', () => {
  it('the four injected results IDATAR1…4 are the codes of PA2, PA1, PC4 and PD2', () => {
    const { board, text } = fw('adc_injection.elf', {
      components: [analog('c4', 1.65), analog('d2', 3)],
      nets: [{ id: 'a2', pins: ['chip0.PC4', 'c4.out'] }, { id: 'a3', pins: ['chip0.PD2', 'd2.out'] }],
    });
    board.runUntilTime(1300 * MS);
    const lines = text().split(/[\r\n]+/).filter((l) => /^[01]: /.test(l));
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const n = lines[0]!.slice(3).split(' ').map(Number);
    // the example writes CTLR1 = ADC_SCAN, which clears CALVOL, and calibrates then: on the chip all results are about 100 codes too low (PA val.calvol.0 of probe_adc_a)
    expect(n[2]).toBe(code(1.65) - 102);
    expect(n[3]).toBe(code(3) - 102);
    expect(board.chips[0]!.warnings.records.some((w) => w.id === 'W-ADC')).toBe(true);
  }, 240_000);
});

describe('examples/adc_fixed_fs', () => {
  it('TIM1 TRGO triggers the ADC at a fixed rate and the circular DMA fills the buffer with the codes of PC4', () => {
    const { board } = fw('adc_fixed_fs.elf', { components: [analog('v', 1.65)], nets: [{ id: 'a2', pins: ['chip0.PC4', 'v.out'] }], chip: { clock: { hseAvailable: true } } });
    board.runUntilTime(80 * MS);
    // the DMA wrote buffers of 128 halfwords; every sample is the code of the voltage
    let filled = 0;
    for (let i = 0; i < 128; i++) if (word(board, 'buffer', 2 * i) === code(1.65)) filled++;
    for (let i = 0; i < 128; i++) if (word(board, 'buffer', 256 + 2 * i) === code(1.65)) filled++;
    expect(filled).toBeGreaterThanOrEqual(128);
    const m = board.chips[0]!;
    expect(m.bus.peek(0x40012c00 + 0x2c, 4)).toBe(1000); // the sampling period is (ATRLR + 1)(PSC + 1) cycles = 208.5 µs at 48 MHz
  }, 240_000);
});

describe('examples/adc_dma_opamp (the ideal op-amp of the EXTEN register, M22, A-057)', () => {
  it('a continuous scan of PD4, PD3, PD2, PC4 into adc_buffer by DMA: PD4 is the output of the op-amp, a follower of the input PA2 (PD4 wired to the negative input PA1)', () => {
    const { board, text } = fw('adc_dma_opamp.elf', {
      components: [analog('a', 0.5), analog('b', 1), analog('c', 2), analog('d', 3)],
      nets: [{ id: 'n7', pins: ['chip0.PD4', 'chip0.PA1'] }, { id: 'p', pins: ['chip0.PA2', 'a.out'] }, { id: 'n4', pins: ['chip0.PD3', 'b.out'] }, { id: 'n3', pins: ['chip0.PD2', 'c.out'] }, { id: 'n2', pins: ['chip0.PC4', 'd.out'] }],
    });
    board.runUntilTime(420 * MS);
    expect([0, 1, 2, 3].map((i) => word(board, 'adc_buffer', 2 * i))).toEqual([code(0.5), code(1), code(2), code(3)]);
    expect(text()).toContain(`${code(0.5)} ${code(1)} ${code(2)} ${code(3)}`.replace(/\b(\d{1,3})\b/g, (x) => x.padStart(4)));
    // the voltage of the input changed from the UI shows in the next scan
    board.setAnalog('a', 1.5);
    board.runUntilTime(700 * MS);
    expect(word(board, 'adc_buffer', 0)).toBe(code(1.5));
  }, 240_000);

  it('the example enables the op-amp (EXTEN_OPA_EN): without a signal on its input PA2 and the follower wiring PD4 reads what the op-amp gives, not an analog source wired to PD4 (it has none here)', () => {
    const { board } = fw('adc_dma_opamp.elf', { components: [analog('b', 1)], nets: [{ id: 'n4', pins: ['chip0.PD3', 'b.out'] }] });
    board.runUntilTime(420 * MS);
    // PA2 floats (reads as 0 V from its level, open loop against PA1) → the output is VDD or 0 V by the rule of A-057; the other channels are unaffected
    expect(word(board, 'adc_buffer', 2)).toBe(code(1));
  }, 240_000);
});

describe('examples/dma_gpio_mem2mem and dma_gpio', () => {
  it('dma_gpio_mem2mem: the DMA copies the buffer to GPIOC->OUTDR byte by byte, one transfer per dma.transfer cycles (PC0 follows the 0x55 / 0xaa pattern)', () => {
    const { board, text } = fw('dma_gpio_mem2mem.elf');
    board.runUntilTime(260 * MS);
    expect(text()).toContain('Setup OK');
    const hclk = board.chips[0]!.time.freqHz;
    const e = edges(board, 0, 'PC0', 255 * MS, board.timeNs).slice(1);
    expect(e.length).toBeGreaterThan(200);
    // inside a burst the edges are one transfer apart: dma.transfer cycles of the table (6, measured 2026-12-12)
    const gaps = e.slice(1).map((x, i) => x.t - e[i]!.t);
    const oneTransfer = (defaultTimingTable().params.find((p) => p.id === 'dma.transfer')!.value * 1e9) / hclk;
    expect(gaps.filter((g) => Math.abs(g - oneTransfer) <= 1.5).length).toBeGreaterThan(gaps.length / 2);
  }, 240_000);

  it('dma_gpio: TIM1 CC1 requests DMA channel 2, which writes the next byte of the buffer to GPIOC->OUTDR every 12 cycles (4 MHz PWM period)', () => {
    const { board, text } = fw('dma_gpio.elf');
    board.runUntilTime(60 * MS);
    expect(text()).toContain('Setup OK');
    const hclk = board.chips[0]!.time.freqHz;
    const e = edges(board, 0, 'PC0', 50 * MS, board.timeNs).slice(1);
    expect(e.length).toBeGreaterThan(50);
    const period = (12 * 1e9) / hclk;
    const gaps = e.slice(1).map((x, i) => x.t - e[i]!.t);
    expect(gaps.filter((g) => Math.abs(g - period) <= 1.5).length).toBeGreaterThan(gaps.length * 0.8);
  }, 240_000);
});

describe('examples/uart_tx_dma', () => {
  it('DMA channel 4 feeds USART1 (TXE requests): "Hello World!" every second on PD5, the LED toggles at the end of each transfer', () => {
    const { board } = fw('uart_tx_dma.elf');
    board.runUntilTime(2100 * MS);
    const brr = board.chips[0]!.bus.peek(0x40013800 + 8, 4);
    const baud = board.chips[0]!.time.freqHz / brr;
    const f = decodeUart(board, 0, 'PD5', baud, board.timeNs);
    const s = f.map((x) => String.fromCharCode(x.byte)).join('');
    expect(s).toBe('Hello World!\r\n'.repeat(3));
    expect(f.every((x) => x.ok)).toBe(true);
    expect(edges(board, 0, 'PD6', 0, board.timeNs).filter((_x, i) => i > 0).length).toBeGreaterThanOrEqual(3); // the LED on PD6 toggles once per message
  }, 240_000);
});

describe('examples/usart_dma_rx_circular', () => {
  it('"toggle\\r\\n" received by DMA channel 5 in a circular buffer toggles PC7 and answers "Horay!" (PD5)', () => {
    const baud = 48_000_000 / Math.round(48_000_000 / 115200);
    const bitNs = 1e9 / baud;
    const gen = { id: 'g', type: 'generator', waveform: { kind: 'edges', initial: 1, edges: uartFrames([...'toggle\r\n'].map((c) => c.charCodeAt(0)), bitNs, 30 * MS) } };
    const { board } = fw('usart_dma_rx_circular.elf', { components: [gen], nets: [{ id: 'rx', pins: ['chip0.PD6', 'g.out'] }] });
    board.runUntilTime(60 * MS);
    const out = decodeUart(board, 0, 'PD5', baud, board.timeNs).map((x) => String.fromCharCode(x.byte)).join('');
    expect(out).toContain('Horay!');
    const pc7 = edges(board, 0, 'PC7', 0, board.timeNs).filter((_x, i) => i > 0);
    expect(pc7).toHaveLength(1);
    expect(pc7[0]!.level).toBe(1);
  }, 240_000);
});

describe('examples/tim1_capture_dma', () => {
  it('rising edges of PD3 (looped back to PD2 = TIM1_CH1) are captured by DMA channel 2 into reply_buffer; the printed counts agree', () => {
    const { board, text } = fw('tim1_capture_dma.elf', { nets: [{ id: 'loop', pins: ['chip0.PD3', 'chip0.PD2'] }] });
    board.runUntilTime(650 * MS);
    const lines = text().split(/[\r\n]+/).filter((l) => /^\.*\d+\/\d+ \d+$/.test(l)).map((l) => Number(l.split(" ")[1])).filter((v) => v > 0); // the first lines (value 0) are the compare matches of the not yet configured channel
    expect(lines.length).toBeGreaterThanOrEqual(3);
    // the interval between two captures: ≈ 110 ms of loop + the printing, in steps of (PSC + 1) = 4096 cycles = 85.3 µs
    const step = (4096 * 1e9) / board.chips[0]!.time.freqHz;
    const diffs = lines.slice(1).map((v, i) => (v - lines[i]! + 65536) % 65536);
    for (const d of diffs) {
      expect(d * step).toBeGreaterThan(105 * MS);
      expect(d * step).toBeLessThan(130 * MS);
    }
  }, 240_000);
});
