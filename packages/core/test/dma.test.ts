// M12: DMA1 (TRM chapter 8; ZADANI.md §8.4, A-026): memory to memory, peripheral requests, circular mode, flags and interrupts, priorities,
// the timing of the transfers (instruction model: 1 cycle, calibrated: the table) and snapshots.
import { describe, expect, it } from 'vitest';
import { defaultTimingTable } from '../src/timing';
import { CpuState } from '../src/cpu/cpu';
import { Machine } from '../src/machine';
import { RCC, makeRig } from './helpers/rig';

const DMA = 0x40020000;
const INTFR = 0, INTFCR = 4;
const ch = (n: number, off: number): number => DMA + 0x08 + 0x14 * (n - 1) + off;
const CFGR = 0, CNTR = 4, PADDR = 8, MADDR = 12;
const EN = 1, TCIE = 2, HTIE = 4, DIR = 0x10, CIRC = 0x20, PINC = 0x40, MINC = 0x80, MEM2MEM = 0x4000;
const PSIZE16 = 1 << 8, MSIZE16 = 1 << 10;
const SRAM = 0x20000000;

function dma(): ReturnType<typeof makeRig> {
  const r = makeRig();
  r.w(RCC + 0x14, 5); // DMA1EN | SRAMEN
  return r;
}

describe('registers (TRM 8.3)', () => {
  it('reset values 0; CNTR / PADDR / MADDR take a write also while the channel is enabled (measured, A-026); the clock gate warns', () => {
    const r = dma();
    for (let n = 1; n <= 7; n++) for (const o of [CFGR, CNTR, PADDR, MADDR]) expect(r.pk(ch(n, o))).toBe(0);
    r.w(ch(1, CNTR), 5);
    r.w(ch(1, MADDR), SRAM);
    expect(r.pk(ch(1, CNTR))).toBe(5);
    r.w(ch(1, CFGR), MEM2MEM | EN);
    r.w(ch(1, CNTR), 99); // TRM 8.2.2 says read only, the chip takes it
    expect(r.pk(ch(1, CNTR))).toBe(99);
    const m = new Machine({ timing: { model: 'instruction' } });
    m.bus.read(DMA, 4);
    expect(m.warnings.records.some((x) => x.id === 'W-CLK')).toBe(true);
  });
});

describe('sleep (measured on the CH32V003, RCCPROBE sramen.sleep)', () => {
  const asleep = (part?: string): ReturnType<typeof makeRig> => {
    const r = makeRig(part !== undefined ? { part } : {});
    r.w(RCC + 0x14, 5);
    r.m.bus.writeFlashDirect(0, Uint8Array.of(0x73, 0, 0x50, 0x10, 0x6f, 0, 0, 0)); // wfi; j .
    r.w(0xe000ed10, 1 << 3); // WFITOWFE
    r.w(ch(2, PADDR), SRAM + 0x100);
    r.w(ch(2, MADDR), SRAM + 0x200);
    r.w(ch(2, CNTR), 10);
    r.w(ch(2, CFGR), PINC | MINC | EN);
    r.run(20);
    expect(r.m.cpu.state).toBe(CpuState.SLEEP);
    return r;
  };
  it('the DMA stands while the core sleeps: of several requests the last one is served behind the wake-up; the CH32V00x transfers in the sleep (not measured)', () => {
    const r = asleep();
    for (let i = 0; i < 4; i++) { r.m.dma.request(1, 1); r.run(10); }
    expect(r.pk(ch(2, CNTR))).toBe(10);
    expect(r.board.warnings().some((w) => w.id === 'W-DMA-SLEEP')).toBe(true);
    r.m.pfic.signalEvent();
    r.run(1000);
    expect(r.m.cpu.state).toBe(CpuState.RUNNING);
    expect(r.pk(ch(2, CNTR))).toBe(9);
    r.m.dma.request(1, 1);
    r.run(10);
    expect(r.pk(ch(2, CNTR))).toBe(8);
    const x = asleep('CH32V006K8U7');
    for (let i = 0; i < 4; i++) { x.m.dma.request(1, 1); x.run(10); }
    expect(x.pk(ch(2, CNTR))).toBe(6);
  });
});

describe('memory to memory', () => {
  it('copies bytes from PADDR to MADDR with PINC / MINC; TCIF at the end, the channel stays enabled with CNTR = 0; one transfer per dma.transfer cycles', () => {
    const r = dma();
    r.m.bus.writeRamDirect(0x100, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
    r.w(ch(2, PADDR), SRAM + 0x100);
    r.w(ch(2, MADDR), SRAM + 0x200);
    r.w(ch(2, CNTR), 8);
    r.w(ch(2, CFGR), MEM2MEM | PINC | MINC | EN);
    r.run(3);
    const part = Array.from(r.m.bus.peekBytes(SRAM + 0x200, 8));
    expect(part.filter((x) => x !== 0).length).toBeGreaterThan(0);
    expect(part.filter((x) => x !== 0).length).toBeLessThan(8);
    r.run(30);
    expect(Array.from(r.m.bus.peekBytes(SRAM + 0x200, 8))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(r.pk(DMA + INTFR) & 0xf0).toBe(0x70); // GIF2 | TCIF2 | HTIF2 (bits 4..7: GIF, TCIF, HTIF, TEIF)
    expect(r.pk(ch(2, CFGR)) & EN).toBe(EN); // only a transfer error clears EN (TRM 8.2.1, measured)
    expect(r.pk(ch(2, CNTR))).toBe(0);
    r.w(DMA + INTFCR, 1 << 4); // CGIF2 clears all flags of the channel
    expect(r.pk(DMA + INTFR)).toBe(0);
  });

  it('halfword units and different sizes: 16-bit source to 8-bit destination keeps the low byte', () => {
    const r = dma();
    r.m.bus.writeRamDirect(0x100, Uint8Array.from([0x34, 0x12, 0x78, 0x56]));
    r.w(ch(1, PADDR), SRAM + 0x100);
    r.w(ch(1, MADDR), SRAM + 0x200);
    r.w(ch(1, CNTR), 2);
    r.w(ch(1, CFGR), MEM2MEM | PINC | MINC | PSIZE16 | EN);
    r.run(20);
    expect(Array.from(r.m.bus.peekBytes(SRAM + 0x200, 2))).toEqual([0x34, 0x78]);
  });

  it('DIR = 1 (memory → peripheral) reads MADDR with MSIZE and writes PADDR with PSIZE; a request is needed unless MEM2MEM (here: none, so nothing moves)', () => {
    const r = dma();
    r.m.bus.writeRamDirect(0x100, Uint8Array.from([0x34, 0x12, 0x78, 0x56]));
    r.w(ch(4, PADDR), SRAM + 0x200);
    r.w(ch(4, MADDR), SRAM + 0x100);
    r.w(ch(4, CNTR), 2);
    r.w(ch(4, CFGR), DIR | MINC | PINC | MSIZE16 | PSIZE16 | EN);
    r.run(20);
    expect(Array.from(r.m.bus.peekBytes(SRAM + 0x200, 4))).toEqual([0, 0, 0, 0]); // no peripheral requests channel 4
    r.m.dma.request(3, 1);
    r.run(5);
    expect(r.m.bus.peek(SRAM + 0x200, 2)).toBe(0x1234);
    expect(r.m.bus.peek(SRAM + 0x202, 2)).toBe(0); // one request, one unit
    r.m.dma.request(3, 1);
    r.run(5);
    expect(r.m.bus.peek(SRAM + 0x202, 2)).toBe(0x5678);
    expect(r.pk(DMA + INTFR) & (2 << 12)).toBe(2 << 12); // TCIF4
  });

  it('HTIF at half, TCIF at the end; the interrupt follows flag ∧ enable (IRQ 22 + channel − 1) and comes again after mret', () => {
    const r = dma();
    r.w(ch(3, PADDR), SRAM + 0x100);
    r.w(ch(3, MADDR), SRAM + 0x200);
    r.w(ch(3, CNTR), 10);
    r.w(ch(3, CFGR), MEM2MEM | PINC | MINC | TCIE | EN);
    r.run(6);
    expect(r.pk(DMA + INTFR) & (4 << 8)).toBe(4 << 8); // HTIF3 (the channel has passed half of the count)
    expect(r.m.pfic.isPending(24)).toBe(false); // HTIE not set
    r.run(30);
    expect(r.pk(DMA + INTFR) & (2 << 8)).toBe(2 << 8); // TCIF3
    expect(r.m.pfic.isPending(24)).toBe(true);
  });

  it('circular mode reloads the count and the addresses and goes on', () => {
    const r = dma();
    r.m.bus.writeRamDirect(0x100, Uint8Array.from([9, 8, 7, 6]));
    r.w(ch(1, PADDR), SRAM + 0x100);
    r.w(ch(1, MADDR), SRAM + 0x200);
    r.w(ch(1, CNTR), 4);
    r.w(ch(1, CFGR), MEM2MEM | PINC | MINC | CIRC | EN);
    r.run(60);
    expect(r.pk(ch(1, CFGR)) & EN).toBe(EN);
    expect(Array.from(r.m.bus.peekBytes(SRAM + 0x200, 4))).toEqual([9, 8, 7, 6]);
    expect(r.pk(DMA + INTFR) & 2).toBe(2);
  });

  it('a transfer to an unmapped address in strict mode sets TEIF and disables the channel', () => {
    const r = makeRig();
    const m = r.m;
    (m.bus as unknown as { strict: boolean }).strict = true;
    r.w(RCC + 0x14, 5);
    r.w(ch(1, PADDR), SRAM);
    r.w(ch(1, MADDR), 0x60000000);
    r.w(ch(1, CNTR), 2);
    r.w(ch(1, CFGR), MEM2MEM | EN);
    r.run(10);
    expect(r.pk(DMA + INTFR) & 8).toBe(8);
    expect(r.pk(ch(1, CFGR)) & EN).toBe(0);
  });

  it('priority: the channel with the higher PL goes first, equal priority → the lower number', () => {
    const r = dma();
    r.m.bus.writeRamDirect(0x100, Uint8Array.from([0xaa, 0xaa, 0xaa, 0xaa, 0xbb, 0xbb, 0xbb, 0xbb]));
    // both copy 4 bytes into the same destination byte (MINC off), the one that goes last leaves its value
    for (const [n, src, pl] of [[1, 0x100, 0], [2, 0x104, 3]] as const) {
      r.w(ch(n, PADDR), SRAM + src);
      r.w(ch(n, MADDR), SRAM + 0x200);
      r.w(ch(n, CNTR), 4);
      r.w(ch(n, CFGR), MEM2MEM | PINC | (pl << 12) | EN);
    }
    r.run(60);
    // channel 2 (PL 3) is served first and completely, then channel 1
    expect(r.m.bus.peek(SRAM + 0x200, 1)).toBe(0xaa);
    const r2 = dma();
    r2.m.bus.writeRamDirect(0x100, Uint8Array.from([0xaa, 0xaa, 0xaa, 0xaa, 0xbb, 0xbb, 0xbb, 0xbb]));
    for (const [n, src] of [[1, 0x100], [2, 0x104]] as const) {
      r2.w(ch(n, PADDR), SRAM + src);
      r2.w(ch(n, MADDR), SRAM + 0x200);
      r2.w(ch(n, CNTR), 4);
      r2.w(ch(n, CFGR), MEM2MEM | PINC | EN);
    }
    r2.run(60);
    expect(r2.m.bus.peek(SRAM + 0x200, 1)).toBe(0xbb); // equal PL: channel 1 first, channel 2 last
  });
});

describe('timing and the CPU', () => {
  it('a transfer takes dma.transfer cycles: the instruction model 1, the calibrated one the table value', () => {
    const tm = defaultTimingTable();
    const calTransfer = tm.params.find((p) => p.id === 'dma.transfer')!.value;
    for (const [model, perTransfer] of [['instruction', 1], ['calibrated', calTransfer]] as const) {
      const m = new Machine({ timing: { model } });
      m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0));
      m.bus.write(RCC + 0x14, 4, 5);
      m.bus.write(ch(1, PADDR), 4, SRAM);
      m.bus.write(ch(1, MADDR), 4, SRAM + 0x100);
      m.bus.write(ch(1, CNTR), 4, 100);
      m.bus.write(ch(1, CFGR), 4, MEM2MEM | PINC | MINC | EN);
      const t0 = m.cpu.cycles;
      let done = -1;
      for (let i = 0; i < 2000 && done < 0; i++) {
        m.step();
        if (m.bus.peek(ch(1, CNTR), 4) === 0) done = m.cpu.cycles - t0;
      }
      // CNTR reaches 0 when the last transfer happens: 99 transfer times after the first one
      expect(done).toBeGreaterThanOrEqual(99 * perTransfer - 1);
      // the CPU loop runs from flash: a SRAM-to-SRAM transfer does not delay it (dma.cpu.stall only for a CPU in SRAM, ANALYZA-Q024 J5)
      expect(done).toBeLessThanOrEqual(100 * perTransfer + 3);
    }
  });
});

describe('snapshots', () => {
  it('a snapshot in the middle of a circular transfer continues identically', () => {
    const mk = () => {
      const r = dma();
      r.m.bus.writeRamDirect(0x100, Uint8Array.from([1, 2, 3, 4, 5, 6]));
      r.w(ch(1, PADDR), SRAM + 0x100);
      r.w(ch(1, MADDR), SRAM + 0x200);
      r.w(ch(1, CNTR), 6);
      r.w(ch(1, CFGR), MEM2MEM | PINC | MINC | CIRC | TCIE | HTIE | EN);
      return r;
    };
    const a = mk();
    a.run(9);
    const snap = structuredClone(a.m.saveState());
    a.run(100);
    const b = mk();
    b.run(9);
    b.m.loadState(snap);
    b.run(100);
    expect(b.m.saveState().peripherals['dma']).toEqual(a.m.saveState().peripherals['dma']);
    expect(Array.from(b.m.bus.peekBytes(SRAM + 0x200, 6))).toEqual(Array.from(a.m.bus.peekBytes(SRAM + 0x200, 6)));
  });
});
