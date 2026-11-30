// M13: SPI1 of the chip (master and slave) and the SPI devices (ZADANI.md §8.5): examples of ch32fun (spi_oled, spi_slave, dma_spi), own
// firmware multi/spi_master_slave; the causal scheduler gives the lockstep result.
import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../src/board/board';
import type { SpiGenericDevice, SpiMaster, Ssd1306Spi } from '../src/components/spidev';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;

describe('examples/spi_oled: SSD1306 on 4-wire SPI (SCK PC5, MOSI PC6, CS PC3, D/C PC4, RES PC2)', () => {
  const NETS: BoardConfig['nets'] = [
    { id: 'SCK', pins: ['A.PC5', 'oled.sck'] },
    { id: 'MOSI', pins: ['A.PC6', 'oled.mosi'] },
    { id: 'CS', pins: ['A.PC3', 'oled.cs'] },
    { id: 'DC', pins: ['A.PC4', 'oled.dc'] },
    { id: 'RES', pins: ['A.PC2', 'oled.res'] },
  ];
  const mk = (cfg: Partial<BoardConfig> = {}): MultiBoard => multiBoard([{ id: 'A', elf: 'spi_oled.elf' }], NETS, { ...cfg, components: [{ id: 'oled', type: 'ssd1306-spi' }] });

  it('every refresh puts the frame buffer of the firmware into the display: at a refresh the display shows the buffer of the previous one', () => {
    const b = mk();
    const chip = b.board.chip('A');
    chip.debug.addBreakpoint(chip.symbolAddress('ssd1306_refresh')!);
    const buf = chip.symbolAddress('ssd1306_buffer')!;
    const oled = b.board.component('oled') as Ssd1306Spi;
    let previous: number[] | null = null;
    for (let k = 0; k < 4; k++) {
      const r = b.board.runUntilTime(600 * MS);
      expect(r.reason).toBe('halted');
      if (previous !== null) expect(Array.from(oled.core.ram)).toEqual(previous);
      previous = Array.from({ length: 1024 }, (_, i) => chip.bus.peek(buf + i, 1));
      b.board.resume();
    }
    expect(oled.core.on).toBe(true);
    expect(previous!.some((v) => v !== 0)).toBe(true); // the random start of the game of life
    expect(b.text('A')).toContain('initializing spi oled...done.');
    expect(b.board.warnings()).toEqual([]);
  }, 120_000);

  it('causal = lockstep', () => {
    const l = mk({ scheduler: 'lockstep' });
    const c = mk({ scheduler: 'causal', batchNs: 173_000 });
    l.board.runUntilTime(230 * MS);
    c.board.runUntilTime(230 * MS);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 180_000);
});

describe('examples/spi_slave: the chip is the slave', () => {
  const NETS = (other: string): BoardConfig['nets'] => [
    { id: 'SCK', pins: ['A.PC5', `${other}.${other === 'B' ? 'PC5' : 'sck'}`] },
    { id: 'MOSI', pins: ['A.PC6', `${other}.${other === 'B' ? 'PC6' : 'mosi'}`] },
    { id: 'MISO', pins: ['A.PC7', `${other}.${other === 'B' ? 'PC7' : 'miso'}`] },
    { id: 'CS', pins: ['A.PC1', `${other}.${other === 'B' ? 'PC4' : 'cs'}`] },
  ];

  it('against a scripted master (the protocol of the README): the slave answers with the first two bytes and BE EF; causal = lockstep', () => {
    const mk = (scheduler: 'causal' | 'lockstep'): MultiBoard =>
      multiBoard([{ id: 'A', elf: 'spi_slave.elf' }], NETS('m'), {
        scheduler,
        components: [{ id: 'm', type: 'spi-master', clockHz: 100_000, startNs: 2 * MS, script: [{ write: [1, 0x41, 41, 42], read: 4 }, { write: [2, 0x42, 41, 42], read: 4 }] }],
      });
    const c = mk('causal');
    const l = mk('lockstep');
    c.board.runUntilTime(6 * MS);
    l.board.runUntilTime(6 * MS);
    expect((c.board.component('m') as SpiMaster).results).toEqual([
      [1, 0x41, 0xbe, 0xef],
      [2, 0x42, 0xbe, 0xef],
    ]);
    expect(c.text('A')).toContain('RX/MOSI(4): 01 41 29 2A  |  TX/MISO(4): 01 41 BE EF');
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 60_000);

  // (the example prints with the debug printf after every transaction: it needs the debugger of the dev profile, else it waits for the host)
  it.each([
    ['dev profile', {}],
    ['dev profile, seed 3', { seed: 3 }],
    ['another length of the batch', { batchNs: 173_000 }],
  ] as const)('against a second chip (firmware/multi/spi_master_slave): five transactions answered right; causal = lockstep, %s', (_n, cfg) => {
    const mk = (scheduler: 'causal' | 'lockstep'): MultiBoard =>
      multiBoard([{ id: 'A', elf: 'spi_slave.elf' }, { id: 'B', elf: 'spi_master_slave_a.elf' }], NETS('B'), { scheduler, ...cfg });
    const c = mk('causal');
    const l = mk('lockstep');
    c.board.runUntilTime(12 * MS);
    l.board.runUntilTime(12 * MS);
    expect(c.word('B', 'g_done')).toBe(1);
    expect(c.word('B', 'g_ok')).toBe(5);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 120_000);
});

describe('examples/dma_spi: SPI transmit through DMA channel 3', () => {
  it('a generic SPI device receives the bursts 00 01 … 07 (command "write register 0", then 1…7)', () => {
    const b = multiBoard(
      [{ id: 'A', elf: 'dma_spi.elf' }],
      [
        { id: 'SCK', pins: ['A.PC5', 'd.sck'] },
        { id: 'MOSI', pins: ['A.PC6', 'd.mosi'] },
        { id: 'MISO', pins: ['A.PC7', 'd.miso'] },
        { id: 'CS', pins: ['A.PC0', 'd.cs'] },
      ],
      { components: [{ id: 'd', type: 'spi-device' }] },
    );
    b.board.runUntilTime(5 * MS);
    const d = b.board.component('d') as SpiGenericDevice;
    expect([0, 1, 2, 3, 4, 5, 6].map((r) => d.register(r))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(b.board.warnings()).toEqual([]);
  }, 60_000);
});
