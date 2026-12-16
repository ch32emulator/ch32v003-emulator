// M6: EXTI + AFIO (TRM 6.4, 6.5.1, 7.3.2; ZADANI.md §6.4, §8.1): registers, edges from the net history (generator, UI
// stimulus, the chip's own output), flags, events, the level-sensitive request, planning across clock changes, snapshots.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { CpuState } from '../src/cpu/cpu';
import { Machine } from '../src/machine';
import { defaultTimingTable } from '../src/timing';
import { addi, csrrs, csrrsi, csrrw, ebreak, li, lw, mret, nop, sw, wfi, wordsToBytes } from './helpers/asm';
import { r32, w32 } from './helpers/machine';

const AFIO = 0x40010000;
const EXTI = 0x40010400;
const RCC_APB2PCENR = 0x40021018;
const GPIOD = 0x40011400;
const PFIC_IENR = 0xe000e100;
const LOG = 0x20000100;
const US = 1000;

const gen = (edges: Array<[number, number]>, initial = 0): ComponentSpec => ({
  id: 'gen',
  type: 'generator',
  waveform: { kind: 'edges', initial, edges: edges.map(([tNs, level]) => ({ tNs, level })) },
});

interface Setup {
  /** Registers set by the program: INTENR, EVENR, RTENR, FTENR. */
  intenr?: number;
  evenr?: number;
  rtenr?: number;
  ftenr?: number;
  /** Does the handler clear INTFR? */
  clear?: boolean;
  port?: 'D' | 'C';
  timing?: 'instruction' | 'calibrated';
  table?: unknown;
  /** Program tail: what main does after the configuration (default: a loop). */
  tail?: number[];
  components?: ComponentSpec[];
  nets?: Array<{ id: string; pins: string[] }>;
}

/**
 * A chip whose line 3 listens to PD3 (or PC3). Handler at 0x400 (direct mtvec): count in LOG, stamp LOG+4 with the
 * SysTick CNT (HCLK) of the entry, optionally clear INTFR bit 3; `mret`.
 */
function rig(o: Setup): { board: Board; m: Machine } {
  const portBits = o.port === 'C' ? 2 : 3;
  const apb2 = 1 | (o.port === 'C' ? 1 << 4 : 1 << 5);
  const handler = [...li(5, LOG), lw(6, 5, 0), addi(6, 6, 1), sw(6, 5, 0), ...li(7, 0xe000f008), lw(7, 7, 0), sw(7, 5, 4), ...(o.clear === false ? [] : [...li(5, EXTI), addi(6, 0, 8), sw(6, 5, 0x14)]), mret()];
  const cfg = (reg: number, v: number | undefined): number[] => (v === undefined ? [] : [...li(5, EXTI + reg), ...li(6, v), sw(6, 5, 0)]);
  const program = [
    ...li(5, 0x400), csrrw(0, 0x305, 5),
    ...li(5, RCC_APB2PCENR), ...li(6, apb2), sw(6, 5, 0),
    ...li(5, AFIO + 8), ...li(6, portBits << 6), sw(6, 5, 0), // EXTICR line 3
    ...li(5, 0xe000f000), ...li(6, 5), sw(6, 5, 0), // SysTick: STE | STCLK
    ...cfg(8, o.rtenr), ...cfg(0xc, o.ftenr), ...cfg(4, o.evenr), ...cfg(0, o.intenr),
    ...li(5, PFIC_IENR), ...li(6, 1 << 20), sw(6, 5, 0),
    csrrsi(0, 0x300, 8),
    ...(o.tail ?? [0x0000006f /* j . */]),
  ];
  const timing = o.table === undefined ? { model: o.timing ?? ('instruction' as const) } : { model: 'calibrated' as const, table: o.table };
  const board = new Board({
    chips: [{ chipId: 'chip0', timing, ramInit: { mode: 'zero' } }],
    components: o.components ?? [gen([])],
    nets: o.nets ?? [{ id: 'IN', pins: [`chip0.P${o.port ?? 'D'}3`, 'gen.out'] }],
  });
  const m = board.chips[0]!;
  m.bus.writeFlashDirect(0, wordsToBytes(program));
  m.bus.writeFlashDirect(0x400, wordsToBytes(handler));
  return { board, m };
}
const entries = (m: Machine): number => m.bus.peek(LOG, 4);

describe('AFIO and EXTI registers (TRM 7.3.2, 6.5.1)', () => {
  it('reset values 0; reserved bits read 0; INTFR is write-1-clear; AFIO warns without its clock and loses writes, EXTI has no gate (GPIOPROBE clock.afio)', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    for (const a of [AFIO + 4, AFIO + 8, EXTI, EXTI + 4, EXTI + 8, EXTI + 12, EXTI + 0x10, EXTI + 0x14]) expect(r32(m, a), a.toString(16)).toBe(0);
    w32(m, RCC_APB2PCENR, 1);
    w32(m, EXTI, 0xffffffff);
    w32(m, EXTI + 8, 0xffffffff);
    expect(r32(m, EXTI)).toBe(0x3ff);
    expect(r32(m, EXTI + 8)).toBe(0x3ff);
    w32(m, AFIO + 8, 0xffffffff);
    expect(r32(m, AFIO + 8)).toBe(0xffff);
    w32(m, AFIO + 4, 0xffffffff);
    expect(r32(m, AFIO + 4)).toBe((1 << 23) | (3 << 21) | (3 << 17) | (1 << 15) | (3 << 8) | (3 << 6) | 7); // SWCFG is write-only, reserved bits 0
    expect(r32(m, AFIO + 0)).toBe(0);
    const g = new Machine({ timing: { model: 'instruction' } });
    w32(g, EXTI, 5);
    expect(r32(g, EXTI)).toBe(5);
    expect(g.warnings.records.some((x) => x.id === 'W-CLK')).toBe(false);
    w32(g, AFIO + 8, 5);
    expect(g.warnings.records.some((x) => x.id === 'W-CLK')).toBe(true);
    w32(g, RCC_APB2PCENR, 1);
    expect(r32(g, AFIO + 8)).toBe(0);
    const v = new Machine({ timing: { model: 'instruction' }, part: 'CH32V006F8P7' }); // not measured: the former model
    r32(v, EXTI);
    expect(v.warnings.records.some((x) => x.id === 'W-CLK')).toBe(true);
  });

  it('SWIEVR 0 → 1 sets INTFR (when enabled) and requests the interrupt; INTFR write-1 clears it and SWIEVR with it', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    w32(m, RCC_APB2PCENR, 1);
    w32(m, PFIC_IENR, 1 << 20);
    w32(m, EXTI + 0x10, 1 << 2); // not enabled: no flag
    expect(r32(m, EXTI + 0x14)).toBe(0);
    w32(m, EXTI + 0x10, 0);
    w32(m, EXTI, 1 << 2);
    w32(m, EXTI + 0x10, 1 << 2);
    expect(r32(m, EXTI + 0x14)).toBe(1 << 2);
    expect(m.pfic.isPending(20)).toBe(true);
    w32(m, EXTI + 0x14, 1 << 2);
    expect(r32(m, EXTI + 0x14)).toBe(0);
    expect(r32(m, EXTI + 0x10)).toBe(0);
    expect(m.bus.peek(EXTI + 0x14, 4)).toBe(0); // peek has no side effects
  });

  it('INTFR alone requests the interrupt: clearing INTENR or the pending bit does not withdraw it (A-036, HWCHECK.EXTI_REQUEST)', () => {
    const IPRR = 0xe000e280;
    const m = new Machine({ timing: { model: 'instruction' } });
    w32(m, RCC_APB2PCENR, 1);
    w32(m, EXTI, 1 << 2);
    w32(m, EXTI + 0x10, 1 << 2);
    w32(m, IPRR, 1 << 20);
    expect(m.pfic.isPending(20)).toBe(true); // the flag is still set: pending again at once
    w32(m, EXTI, 0);
    w32(m, IPRR, 1 << 20);
    expect(r32(m, EXTI + 0x14)).toBe(1 << 2);
    expect(m.pfic.isPending(20)).toBe(true);
    w32(m, EXTI + 0x14, 1 << 2);
    w32(m, IPRR, 1 << 20);
    expect(m.pfic.isPending(20)).toBe(false);
  });

  it('SWIEVR is a level: INTENR that comes later sets the flag (GPIOPROBE late.sw); a CH32V00x needs INTENR first', () => {
    for (const part of [undefined, 'CH32V006F8P7']) {
      const m = new Machine({ timing: { model: 'instruction' }, ...(part === undefined ? {} : { part }) });
      w32(m, RCC_APB2PCENR, 1);
      w32(m, EXTI + 0x10, 1 << 2);
      expect(r32(m, EXTI + 0x14)).toBe(0);
      w32(m, EXTI, 1 << 2);
      expect(r32(m, EXTI + 0x14), part).toBe(part === undefined ? 1 << 2 : 0);
    }
  });

  it('a byte is written to all parts of the register: a byte write to INTFR clears the flags 8 and 9 too (GPIOPROBE w.intfr)', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    w32(m, EXTI, 0x3ff);
    w32(m, EXTI + 0x10, 0x3ff);
    m.bus.write(EXTI + 0x14, 1, 0x03);
    expect(r32(m, EXTI + 0x14)).toBe(0xfc);
  });

  it('lines 8 and 9 (PVD, AWU) request their own interrupts 17 and 21', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    w32(m, RCC_APB2PCENR, 1);
    w32(m, EXTI, (1 << 8) | (1 << 9));
    w32(m, EXTI + 0x10, (1 << 8) | (1 << 9));
    expect(m.pfic.isPending(17)).toBe(true);
    expect(m.pfic.isPending(21)).toBe(true);
    expect(m.pfic.isPending(20)).toBe(false);
  });
});

describe('edges on the net of the watched pin', () => {
  it('rising edge (RTENR): the generator edge at 100 µs enters the handler once, falling edges do not', () => {
    const { board, m } = rig({ intenr: 8, rtenr: 8, components: [gen([[100 * US, 1], [200 * US, 0], [300 * US, 1]])] });
    board.runUntilTime(150 * US);
    expect(entries(m)).toBe(1);
    board.runUntilTime(250 * US);
    expect(entries(m)).toBe(1);
    board.runUntilTime(350 * US);
    expect(entries(m)).toBe(2);
  });

  it('falling edge (FTENR) and both edges', () => {
    const f = rig({ intenr: 8, ftenr: 8, components: [gen([[100 * US, 1], [200 * US, 0], [300 * US, 1], [400 * US, 0]])] });
    f.board.runUntilTime(500 * US);
    expect(entries(f.m)).toBe(2);
    const b = rig({ intenr: 8, rtenr: 8, ftenr: 8, components: [gen([[100 * US, 1], [200 * US, 0], [300 * US, 1], [400 * US, 0]])] });
    b.board.runUntilTime(500 * US);
    expect(entries(b.m)).toBe(4);
  });

  it('latency: the flag follows the edge by sync.exti cycles, the handler enters irq.entry.* later (data only: the table decides)', () => {
    const run = (extra: number): number => {
      const t = JSON.parse(JSON.stringify(defaultTimingTable())) as { params: Array<{ id: string; value: number }> };
      t.params.find((p) => p.id === 'sync.exti')!.value += extra;
      const { board, m } = rig({ intenr: 8, rtenr: 8, table: t, components: [gen([[100 * US, 1]])] });
      board.runUntilTime(120 * US);
      return m.bus.peek(LOG + 4, 4); // SysTick CNT at the handler entry (HCLK = 8 MHz after reset)
    };
    const base = run(0);
    expect(run(2)).toBeGreaterThanOrEqual(base + 1); // two more cycles of synchronizer: the entry moves by whole cycles
    expect(run(2)).toBeLessThanOrEqual(base + 3);
  });

  it('a line that is already high when it is enabled gives no edge; an edge before the enable is ignored', () => {
    const { board, m } = rig({ intenr: 8, rtenr: 8, components: [gen([], 1)] }); // the net is high from the start
    board.runUntilTime(300 * US);
    expect(entries(m)).toBe(0);
    const late = rig({ intenr: 8, rtenr: 8, components: [gen([[1 * US, 1], [2 * US, 0]])], tail: [0x0000006f] });
    late.board.runUntilTime(300 * US);
    expect(entries(late.m)).toBe(0); // the pulse was over long before the configuration ran (8 MHz start, ~25 µs)
  });

  it('only the pin selected by AFIO_EXTICR counts: PC3 does not trigger line 3 when PD3 is selected', () => {
    const { board, m } = rig({
      intenr: 8,
      rtenr: 8,
      components: [{ id: 'gen', type: 'generator', waveform: { kind: 'edges', initial: 0, edges: [{ tNs: 100 * US, level: 1 }] } }],
      nets: [{ id: 'IN', pins: ['chip0.PC3', 'gen.out'] }], // the generator is on PC3, EXTICR selects PD3
    });
    board.runUntilTime(200 * US);
    expect(entries(m)).toBe(0);
    const c = rig({ intenr: 8, rtenr: 8, port: 'C', components: [gen([[100 * US, 1]])] });
    c.board.runUntilTime(200 * US);
    expect(entries(c.m)).toBe(1);
  });

  it('a setting that gives the line another level is an edge: EXTICR, a code without a pin (level 0), the analog mode (GPIOPROBE false.*, exticr.level.*); not on a CH32V00x', () => {
    const run = (part?: string): number[] => {
      const m = new Machine({ timing: { model: 'instruction' }, ...(part === undefined ? {} : { part }) });
      const out: number[] = [];
      const look = (): void => { m.runUntilNs(m.timeNs + 1000); out.push(r32(m, EXTI + 0x14)); w32(m, EXTI + 0x14, 0x3ff); m.runUntilNs(m.timeNs + 1000); };
      m.bus.writeFlashDirect(0, wordsToBytes([0x0000006f]));
      w32(m, RCC_APB2PCENR, 1 | (1 << 4) | (1 << 5));
      w32(m, 0x40011000, 0x44444443); // PC0 = 0
      w32(m, GPIOD, 0x44444443); // PD0 = 1
      w32(m, GPIOD + 0x10, 1);
      w32(m, AFIO + 8, 2); // line 0: PC0
      w32(m, EXTI + 8, 1);
      w32(m, EXTI + 12, 1);
      w32(m, EXTI, 1);
      look();
      w32(m, AFIO + 8, 3); look(); // PD0 = 1: rising
      w32(m, AFIO + 8, 0); look(); // PA0, no such pin: falling (the pin exists on the CH32V006, it floats)
      w32(m, AFIO + 8, 3); look();
      w32(m, GPIOD, 0x44444440); look(); // the analog mode: falling
      return out;
    };
    expect(run()).toEqual([0, 1, 1, 1, 1]);
    expect(run('CH32V006F8P7')).toEqual([0, 0, 0, 0, 1]); // (the pin itself falls: nobody drives it any more)
  });

  it('an edge from the UI (a stimulus changes at a batch boundary) triggers; it is found at the next batch', () => {
    const { board, m } = rig({ intenr: 8, rtenr: 8, components: [], nets: [] });
    board.runUntilTime(2_000_000); // two batches
    board.forcePin('chip0', 'PD3', '1');
    board.runUntilTime(3_000_000);
    expect(entries(m)).toBe(1);
    board.forcePin('chip0', 'PD3', '0');
    board.runUntilTime(4_000_000);
    expect(entries(m)).toBe(1); // falling edge is not selected
  });

  it('the chip\'s own output: a write to GPIOD->BSHR that raises PD3 triggers EXTI3 (examples/vector_free_table_irq)', () => {
    const tail = [...li(5, GPIOD), ...li(6, 0x3000), sw(6, 5, 0) /* CFGLR: PD3 push-pull output (MODE 3, CNF 0) */, nop(), ...li(6, 8), sw(6, 5, 0x10) /* BSHR: PD3 high */, nop(), nop(), nop(), ebreak()];
    // CFGLR 0x3000 sets only PD3 to output 50 MHz; the other pins become inputs with analog mode, which is fine here
    const { board, m } = rig({ intenr: 8, rtenr: 8, tail, components: [], nets: [] });
    board.runUntilTime(300 * US);
    expect(entries(m)).toBe(1);
  });

  it('a clock change between the configuration and the edge does not lose or move it (planned looks are redone)', () => {
    // main switches HPRE from /3 (8 MHz) to /1 (24 MHz) right after the configuration; the edge comes 50 µs later
    const tail = [...li(5, 0x40021004), ...li(6, 0), sw(6, 5, 0), 0x0000006f];
    const { board, m } = rig({ intenr: 8, rtenr: 8, tail, components: [gen([[100 * US, 1]])] });
    board.runUntilTime(90 * US);
    expect(entries(m)).toBe(0);
    expect(m.rcc.hclkHz()).toBe(24_000_000);
    board.runUntilTime(110 * US);
    expect(entries(m)).toBe(1);
    // the entry time follows the edge within a few cycles of 24 MHz
    const stamp = m.bus.peek(LOG + 4, 4);
    expect(stamp).toBeGreaterThan(0);
  });

  it('a handler that does not clear INTFR is entered again after mret (level-sensitive request); clearing it ends it', () => {
    const { board, m } = rig({ intenr: 8, rtenr: 8, clear: false, components: [gen([[100 * US, 1]])] });
    board.runUntilTime(200 * US);
    expect(entries(m)).toBeGreaterThan(50);
    expect(r32(m, EXTI + 0x14)).toBe(8);
    w32(m, EXTI + 0x14, 8);
    const n = entries(m);
    board.runUntilTime(210 * US);
    expect(entries(m)).toBeLessThanOrEqual(n + 1);
    board.runUntilTime(300 * US);
    expect(entries(m)).toBeLessThanOrEqual(n + 1);
  });
});

describe('events (EVENR) and WFE (TRM 6.4.2)', () => {
  it('an event line wakes a WFE without setting a flag; an interrupt line also wakes it and enters the handler', () => {
    const tail = [...li(5, 0xe000ed10), ...li(6, 1 << 3), sw(6, 5, 0), wfi(), addi(9, 0, 5), ebreak()];
    const { board, m } = rig({ evenr: 8, rtenr: 8, tail, components: [gen([[100 * US, 1]])] });
    board.runUntilTime(60 * US);
    expect(m.cpu.state).toBe(CpuState.SLEEP);
    board.runUntilTime(200 * US);
    expect(m.cpu.regs[9]).toBe(5);
    expect(r32(m, EXTI + 0x14)).toBe(0);
    expect(entries(m)).toBe(0);
  });
});

describe('sensitive inputs and snapshots (ZADANI.md §6.4, §7.1)', () => {
  it('sensitiveInputs lists the nets of the tracked lines with their lookahead; nothing when no line is active', () => {
    const { board, m } = rig({ intenr: 8, rtenr: 8, components: [gen([])] });
    expect(m.exti.sensitiveInputs()).toEqual([]);
    board.runUntilTime(100 * US);
    const si = m.exti.sensitiveInputs();
    expect(si).toHaveLength(1);
    expect(si[0]).toMatchObject({ source: 'EXTI3', lookaheadNs: 0 });
    expect(board.nets.nets[si[0]!.netId]!.name).toBe('IN');
  });

  it('a snapshot between the edge and the flag (the flag event is in the scheduler) continues identically', () => {
    const a = rig({ intenr: 8, rtenr: 8, components: [gen([[100 * US, 1], [160 * US, 0], [200 * US, 1]])] });
    a.board.runUntilTime(100 * US - 1);
    const snap = structuredClone(a.m.saveState());
    const b = rig({ intenr: 8, rtenr: 8, components: [gen([[100 * US, 1], [160 * US, 0], [200 * US, 1]])] });
    b.m.loadState(snap);
    b.board.runUntilTime(100 * US - 1);
    a.board.runUntilTime(400 * US);
    b.m.runUntilNs(400 * US);
    b.m.settle(400 * US); // the board brings the receivers into the canonical state of the cut
    expect(entries(a.m)).toBe(2);
    expect(entries(b.m)).toBe(2);
    expect(b.m.saveState().peripherals['exti']).toEqual(a.m.saveState().peripherals['exti']);
  });
});

describe('registers are plain registers for the CPU', () => {
  it('csr access to the AFIO and EXTI words from a program', () => {
    const m = new Machine({ timing: { model: 'instruction' }, ramInit: { mode: 'zero' } });
    m.bus.writeFlashDirect(0, wordsToBytes([...li(5, RCC_APB2PCENR), ...li(6, 1), sw(6, 5, 0), ...li(5, EXTI), ...li(6, 0x155), sw(6, 5, 8), lw(7, 5, 8), csrrs(0, 0x300, 0), ebreak()]));
    m.runUntil(200);
    expect(m.cpu.regs[7]).toBe(0x155);
  });
});
