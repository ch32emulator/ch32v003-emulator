// M16, P14 (a): the core that waits for the flash, on a board and in the debugger (docs/FLASH.md): causal = lockstep, a session that starts in the middle of an operation, steps forwards and
// backwards over it, the two ways to stop the chip, and the older model of the CH32V00x.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CpuState } from '../src/cpu/cpu';
import { Op } from '../src/cpu/ops';
import type { Machine } from '../src/machine';
import { addi, andi, bne, csrrsi, csrrw, encode, jal, jalr, li, lw, nop, sw, wordsToBytes } from './helpers/asm';
import { describeBoard, diffBoards } from './helpers/compare';

const FLASH = 0x40022000, RCC = 0x40021000, EXTI = 0x40010400, GPIOC = 0x40011000, GPIOD = 0x40011400, TIM1 = 0x40012c00, TIM2 = 0x40000000, STK = 0xe000f000, AFIO = 0x40010000, PFIC = 0xe000e000;
const KEY1 = 0x45670123, KEY2 = 0xcdef89ab, FTER = 1 << 17, STRT = 0x40;
const US = 1000, MS = 1_000_000;
const PAGE = 0x08003f00, SRAM = 0x20000000;

const put = (base: number, list: ReadonlyArray<readonly [number, number]>): number[] => [...li(8, base), ...list.flatMap(([o, v]) => [...li(9, v), sw(9, 8, o)])];
const unlock = put(FLASH, [[4, KEY1], [4, KEY2], [0x24, KEY1], [0x24, KEY2]]);
const erase = put(FLASH, [[0x10, FTER], [0x14, PAGE], [0x10, FTER | STRT]]);
const clock = put(RCC, [[4, 0], [0x18, (1 << 5) | (1 << 4) | 1]]);
/** The interrupt handler (unified entry at 0x400): EXTI line 4, counted in x13. */
const handler = [...li(12, EXTI), ...li(14, 0x10), sw(14, 12, 0x14), addi(13, 13, 1), encode(Op.MRET)];

/** a: EXTI4 from the PWM of b, then for ever: PC0 high, a page erase, PC0 low, a while of work. b listens to PC0. */
const setup = [...clock, ...li(13, 0), ...li(10, 0x400), csrrw(0, 0x305, 10), ...put(AFIO, [[8, 3 << 8]]), ...put(EXTI, [[0, 0x10], [8, 0x10]]), ...put(PFIC, [[0x100, 1 << 20]]), ...put(GPIOC, [[0, 0x44444443]]), csrrsi(0, 0x300, 8), ...unlock];
const body = [...put(GPIOC, [[0x10, 1]]), ...erase, ...put(GPIOC, [[0x10, 0x10000]]), ...li(11, 700), addi(11, 11, -1), bne(11, 0, -4)];
const programA = [...setup, ...body, jal(0, -4 * body.length)];

/** b: PWM of TIM1 CH1 on PD2 with a period of 100 µs, TIM2 counts the edges of PD4. */
const programB = [
  ...put(RCC, [[4, 0], [0x18, (1 << 11) | (1 << 5) | 1], [0x1c, 1]]),
  ...put(GPIOD, [[0, 0x44444b44]]),
  ...put(TIM1, [[0x2c, 2419], [0x34, 1000], [0x18, 0x60], [0x20, 1], [0x44, 0x8000], [0x14, 1], [0, 1]]),
  ...put(TIM2, [[0x2c, 0xffff], [0x18, 1], [0x20, 1], [0x08, 0x57], [0, 1]]),
  jal(0, 0),
];

function mk(scheduler: 'lockstep' | 'causal', batchNs: number, model: 'instruction' | 'calibrated', budgetBytes = 1e8): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [
      { chipId: 'a', timing: { model }, ramInit: { mode: 'zero' } },
      { chipId: 'b', timing: { model }, clock: { hsiHz: 24_200_000 } },
    ],
    nets: [{ id: 'x', pins: ['a.PC0', 'b.PD4'] }, { id: 'y', pins: ['b.PD2', 'a.PD4'] }],
    reverse: { intervalNs: 500 * US, budgetBytes },
  });
  const [a, r] = b.chips as [Machine, Machine];
  a.bus.writeFlashDirect(0, wordsToBytes(programA));
  a.bus.writeFlashDirect(0x400, wordsToBytes(handler));
  r.bus.writeFlashDirect(0, wordsToBytes(programB));
  return b;
}

/** The other chip keeps the state of the stop it was held at when the board goes back (as in reverse.test.ts). */
const noState = (v: string): string => v.replace(/"state":\d/, '"state":_');

describe('a chip that erases its flash again and again beside another one', () => {
  it.each(['instruction', 'calibrated'] as const)('causal = lockstep for every batch length; the interrupts of 3.1 ms become one (%s)', (model) => {
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const b = mk(scheduler, batchNs, model);
      b.runUntilTime(7 * MS);
      return b;
    };
    const ref = run('lockstep', 1000);
    const [a, r] = ref.chips as [Machine, Machine];
    expect(a.cpu.flashWait).toBe(true);
    expect(r.bus.peek(TIM2 + 0x24, 4)).toBe(3); // rising edges: one per page, 3.2 ms high
    // of 70 edges only the ones outside of the operations and one behind each of them are served
    expect(a.cpu.regs[13]).toBeGreaterThanOrEqual(2);
    expect(a.cpu.regs[13]).toBeLessThan(7);
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch), run('lockstep', batch))).toBeNull();
  }, 120_000);

  it('a session that starts in the middle of an operation ends like the original', () => {
    const b = mk('causal', 1000, 'calibrated', 1); // only the newest checkpoint stays
    b.runUntilTime(4_500 * US); // in the second erase
    expect(b.chips[0]!.cpu.flashWait).toBe(true);
    expect(b.timeline().startNs).toBeGreaterThan(4 * MS);
    const again = Board.fromSession(b.exportSession());
    for (const x of [b, again]) x.runUntilTime(6_600 * US);
    expect(again.chips[0]!.bus.flashClosed).toBe(1); // the third one
    const state = (x: Board): Record<string, string> => Object.fromEntries(Object.entries(describeBoard(x)).filter(([k]) => !k.startsWith('net'))); // the histories begin with the session
    expect(state(again)).toEqual(state(b));
  }, 60_000);

  it.each(['causal', 'lockstep'] as const)('steps over the start of the operation and back again give the same states (%s)', (scheduler) => {
    const b = mk(scheduler, 1000, 'calibrated');
    const strt = 4 * (setup.length + put(GPIOC, [[0x10, 1]]).length + erase.length - 1); // the store that starts it
    b.chips[0]!.debug.addBreakpoint(strt);
    expect(b.runUntilTime(20 * MS).reason).toBe('halted');
    b.chips[0]!.debug.removeBreakpoint(strt);
    const a = b.chips[0]!;
    expect(a.cpu.pc).toBe(strt);
    const seen: Array<Record<string, string>> = [describeBoard(b)];
    const pcs = [a.cpu.pc];
    for (let k = 0; k < 6; k++) {
      expect(b.step('a').reason).toBe('halted');
      pcs.push(a.cpu.pc);
      seen.push(describeBoard(b));
    }
    // the store, the code words that were fetched already, then the first instruction behind the operation: 3.1 ms later
    expect(pcs[1]).toBe(strt + 4);
    expect(b.timeNs).toBeGreaterThan(3.1 * MS);
    for (let k = 5; k >= 1; k--) {
      expect(b.reverseStep('a').kind).toBe('stopped');
      for (const [name, v] of Object.entries(describeBoard(b))) expect(noState(v), `state ${k}, ${name}`).toBe(noState(seen[k]![name]!));
    }
    for (let k = 2; k <= 6; k++) b.step('a');
    for (const [name, v] of Object.entries(describeBoard(b))) expect(noState(v), name).toBe(noState(seen[6]![name]!));
  }, 60_000);

  it('a pause in the middle of the operation, then on: nothing is lost', () => {
    const b = mk('causal', 1000, 'calibrated');
    b.runUntilTime(1_500 * US);
    b.halt();
    expect(b.chips[0]!.cpu.state).toBe(CpuState.HALTED);
    b.resume();
    b.runUntilTime(5 * MS);
    const ref = mk('causal', 1000, 'calibrated');
    ref.runUntilTime(5 * MS);
    expect(b.chips[0]!.cpu.regs[13]).toBe(ref.chips[0]!.cpu.regs[13]);
    expect(b.chips[0]!.cpu.cycles).toBe(ref.chips[0]!.cpu.cycles);
  }, 60_000);
});

describe('one chip', () => {
  function lone(flash: readonly number[], ram: readonly number[] = [], model: 'instruction' | 'calibrated' = 'calibrated', part?: string): Machine {
    const b = new Board({ chips: [{ timing: { model }, ramInit: { mode: 'zero' }, ...(part ? { part } : {}) }] });
    const m = b.chips[0]!;
    m.bus.writeFlashDirect(0, wordsToBytes(flash));
    if (ram.length > 0) m.bus.writeRamDirect(0, wordsToBytes(ram));
    b.runUntilTime(5 * MS);
    return m;
  }
  const toRam = [...clock, ...unlock, ...put(STK, [[0, 5]]), ...li(7, SRAM), jalr(0, 7, 0)];
  /** BSY = 0, n nops, then back to the flash. */
  const wait = (n: number): number[] => [...erase, lw(5, 8, 0x0c), andi(5, 5, 1), bne(5, 0, -8), ...new Array<number>(n).fill(nop()), ...li(7, 0x200), jalr(0, 7, 0)];
  const done = wordsToBytes([addi(13, 0, 99), jal(0, 0)]);

  it.each(['instruction', 'calibrated'] as const)('code in the SRAM that returns into the flash right behind BSY = 0 stops the chip, a little later it does not (%s)', (model) => {
    for (const [n, hangs] of [[0, true], [8, true], [60, false]] as const) {
      const b = new Board({ chips: [{ timing: { model }, ramInit: { mode: 'zero' } }] });
      const m = b.chips[0]!;
      m.bus.writeFlashDirect(0, wordsToBytes(toRam));
      m.bus.writeFlashDirect(0x200, done);
      m.bus.writeRamDirect(0, wordsToBytes(wait(n)));
      b.runUntilTime(5 * MS);
      expect(m.cpu.hung, `${n} nops`).toBe(hangs);
      expect(m.cpu.regs[13] === 99, `${n} nops`).toBe(!hangs);
      expect(b.warnings().some((w) => w.id === 'W-FLASH-HANG')).toBe(hangs);
      if (hangs) { // only a reset helps
        m.resetChip();
        expect(m.cpu.state).toBe(CpuState.RUNNING);
        expect(m.bus.flashClosed).toBe(0);
      }
    }
  });

  it('a program in the SRAM that clears FTER during the erase: BSY stays 1, the next access to the flash stops the chip', () => {
    const m = lone(toRam, [...erase, ...li(9, 0), sw(9, 8, 0x10), ...li(6, SRAM + 0x100), lw(5, 8, 0x0c), sw(5, 6, 0), ...li(7, 0x200), jalr(0, 7, 0)]);
    expect(m.bus.ram32[0x40]! & 1).toBe(1);
    expect(m.cpu.hung).toBe(true);
    expect(m.bus.peek(FLASH + 0x0c, 4) & 1).toBe(1);
    expect(m.warnings.records.some((w) => w.id === 'W-FLASH-HANG')).toBe(true);
  });

  it.each(['instruction', 'calibrated'] as const)('in the flash one of the two instructions behind STRT still does it, and nothing is erased (FLASHPROBE clear.*) (%s)', (model) => {
    for (const n of [0, 1, 2]) {
      const b = new Board({ chips: [{ timing: { model }, ramInit: { mode: 'zero' } }] });
      const m = b.chips[0]!;
      m.bus.writeFlashDirect(0x3f00, new Uint8Array(64));
      m.bus.writeFlashDirect(0, wordsToBytes([...clock, ...unlock, ...erase, ...new Array<number>(n).fill(nop()), sw(0, 8, 0x10), addi(13, 0, 99), jal(0, 0)]));
      b.runUntilTime(5 * MS);
      expect(m.cpu.hung, `${n} instructions between`).toBe(n < 2);
      m.resetChip();
      expect(m.bus.peek(PAGE, 4), `${n} instructions between`).toBe(n < 2 ? 0 : 0xffffffff);
    }
  });

  it('later the program in the flash is safe: the core stands before it can write', () => {
    const m = lone([...clock, ...unlock, ...erase, ...li(9, 0), nop(), sw(9, 8, 0x10), addi(13, 0, 99), jal(0, 0)]);
    expect(m.cpu.hung).toBe(false);
    expect(m.cpu.regs[13]).toBe(99);
    expect(m.bus.peek(PAGE, 4)).toBe(0xffffffff);
  });

  it('CH32V00x: the older model, not measured: the core runs on and the keys can be tried again', () => {
    const m = lone([...put(FLASH, [[4, 0x1234]]), ...clock, ...unlock, ...erase, ...li(13, 99), lw(11, 8, 0x0c), jal(0, 0)], [], 'instruction', 'CH32V006F8P7');
    expect(m.cpu.regs[13]).toBe(99);
    expect(m.cpu.regs[11]! & 1).toBe(1);
    expect(m.bus.flashClosed).toBe(0);
  });
});
