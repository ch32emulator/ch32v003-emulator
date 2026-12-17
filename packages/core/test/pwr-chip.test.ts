// M16, A-011, A-037, A-046: what the PWR, the standby, the AWU, the PVD and the watchdogs do, against the chip. `firmware/probe_pwr_a` (four parts: PWR, AWU and PVD; IWDG; registers and counter of
// the WWDG; its interrupt, window and reset) and `probe_pwr_b` (four parts: times of the standby and what stands meanwhile; what wakes it; an event around the entry; without the debug module)
// run in the emulator and their lines are compared with the captures of both boards (calibration/2026-12-17/, two runs each). The chips differ in the LSI and VDD, which the emulator gets from the
// capture. Lines `val.…` are times in cycles and are compared with a tolerance, or listed with the reason why they are not emulated.
// The bench does what the world around the chip did: PA1 was charged by the probe and fell to 0 by itself behind 1 to 2 s (wake.pin.*, nolsi), and the last part had its power switched off.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CpuState } from '../src/cpu/cpu';
import { utf8Decode } from '../src/util/utf8';
import { firmware } from './helpers/machine';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
/** The LSI at HCLK 48 MHz (val.iwdg.cycles: 44 periods) and VDD (val.vdd) of the boards. */
const BOARDS = [
  { uid: 'e8f1abcd5331be73', lsiHz: 117_150, vdd: 3.278 },
  { uid: 'db0dabcd454dbe73', lsiHz: 122_600, vdd: 3.301 },
] as const;
type BoardOf = (typeof BOARDS)[number];
const PARTS = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4'] as const;
type Part = (typeof PARTS)[number];
type Cases = Map<string, string>;

/** The parts of a text, each up to its END: name → values; a name that comes again gets a `'`. */
function parts(text: string): Cases[] {
  return text.split('PWRPROBE.END').slice(0, -1).map((part) => {
    const out: Cases = new Map();
    for (const line of part.split(/\r?\n/)) {
      if (!line.startsWith('PWRPROBE ') || line.includes('uid=')) continue;
      const rest = line.trim().slice('PWRPROBE '.length);
      const space = rest.indexOf(' ');
      let name = space < 0 ? rest : rest.slice(0, space);
      while (out.has(name)) name += "'";
      out.set(name, space < 0 ? '' : rest.slice(space + 1));
    }
    return out;
  });
}
const files = new Map<string, Cases[]>();
/** The two runs of a part on a board. */
function capture(part: Part, b: BoardOf): [Cases, Cases] {
  const key = `${part[0]}-${b.uid}`;
  let all = files.get(key);
  if (all === undefined) {
    all = parts(readFileSync(path.join(here, `../../../calibration/2026-12-17/probe-pwr-${key}.log`), 'utf8'));
    expect(all).toHaveLength(8);
    files.set(key, all);
  }
  const i = Number(part[1]) - 1;
  return [all[i]!, all[i + 4]!];
}
const isValue = (name: string): boolean => name.startsWith('val.');

function runProbe(part: Part, b: BoardOf): Cases {
  const board = new Board({
    chips: [{ timing: { model: 'calibrated' }, vdd: b.vdd, clock: { lsiHz: b.lsiHz } }],
    nets: [{ id: 'PA1', pins: ['chip0.PA1', 'charge.a'] }],
    components: [{ id: 'charge', type: 'button', to: 'vdd' }],
  });
  const m = board.chips[0]!;
  m.loadElf(firmware(`probe_pwr_${part}.elf`));
  const bytes: number[] = [];
  const text = (): string => {
    for (const o of board.takeConfirmedOutput()) bytes.push(...o.bytes);
    return utf8Decode(bytes);
  };
  board.setButton('charge', true);
  let floats = 0; // since when the charged pin is let go and the chip waits for it
  let ms = 0;
  const go = (until: () => boolean, step: number): void => {
    while (!until()) {
      if (ms > 90_000 || /DIED|LOST/.test(text())) throw new Error(`probe_pwr_${part} did not finish:\n` + text().slice(-400));
      expect(board.runUntilTime((ms += step) * MS).reason).toBe('batch');
      const waits = part === 'b2' && m.cpu.state === CpuState.SLEEP && (m.bus.peek(0x4001040c, 4) & 2) !== 0 && ((m.bus.peek(0x40010800, 4) >>> 4) & 15) === 4;
      floats = waits ? floats + step : 0;
      if (floats < 1500) continue;
      floats = 0;
      board.setButton('charge', false); // the pin stays at 0 until the probe has looked at it behind the wake-up (0.25 ms) and is not charged again yet
      expect(board.runUntilTime(ms * MS + 400_000).reason).toBe('batch');
      board.setButton('charge', true);
    }
  };
  if (part !== 'b4') go(() => text().includes('PWRPROBE.END'), 20);
  else {
    const kept = (line: number): boolean => m.bus.peek(0x08003c3c + 64 * line, 4) !== 0xffffffff; // the last word of a line of results
    go(() => kept(0), 20);
    m.powerOn();
    m.setDebuggerAttached(false);
    m.bus.ram8.fill(0x5a);
    go(() => kept(1), 20);
    m.setDebuggerAttached(true);
    m.resetChip('software');
    go(() => text().includes('PWRPROBE.END'), 20);
  }
  return parts(text())[0]!;
}

const STALE = 'an address without a register shows what was on the bus before';
const GRID = 'the model of the sleep is the one of 2026-12-12: the window that hangs the core is as wide as on the chip and begins 2 cycles earlier against the timer (sleep-chip.test.ts)';
/** The lines that stay different, with the reason and what the emulator prints. Everything else has to be equal. */
const DIFFERENT: Record<string, { why: string; emulator: string }> = {
  'iwdg.hole': { why: STALE, emulator: '0 0 0 0' },
  'wwdg.hole': { why: STALE, emulator: '0 0 0' },
  'race.0': { why: GRID, emulator: '77777777 77777770 1111 11111111 11111122' },
  'race.1': { why: GRID, emulator: '77777777 77777770 1111 11111111 11111122' },
  'race.2': { why: GRID, emulator: '77777777 77777700 11111 11111111 11111222' },
  'race.3': { why: `${GRID}; the event that the chip loses one cycle before that (position 39) is not emulated (A-037)`, emulator: '11111111 11111111 10000011 11111111 11111111' },
  attached: { why: 'DBGMCU_CR is written by the programmer (A-011)', emulator: '1 0 0' },
  cold: { why: 'DMSTATUS_SENTINEL shows a value of the chip (docs/PROGRAMATOR.md), here only that it is not 0', emulator: '1 1 0' },
};
/** Lines whose numbers may differ by this much, between the runs of a chip as well: an edge of the LSI falls together with the end of the measurement. */
const CLOSE: ReadonlyArray<readonly [RegExp, number]> = [
  [/^awu\.edge/, 1],
  [/^event\.awu$/, 1], // and the moments at which the core looks for the event
  [/^iwdg\.late$/, 4], // the last value: where in a turn of the prescaler the last of many feeds came
];
/** VDD of board B lies within 2 mV of the falling threshold of PLS = 3 (3.3 V): the comparator decides it one way when it is switched on and the other way when PLS changes. */
const MARGINAL = (name: string, b: BoardOf, v: string): string => (name === 'pvd.on' && b === BOARDS[1] ? v.replace(/^(0 0 0) [01]/, '$1 x') : v);
/** Not a property of the chip under test: what the first reset found. */
const FOUND = /^wwdg\.first$/;

const VALUES: ReadonlyArray<readonly [RegExp, { part?: number; abs?: number }]> = [
  [/^val\.awu\.edge/, { part: 0.01, abs: 24 }],
  [/^val\.iwdg\./, { part: 0.01, abs: 24 }],
  [/^val\.wake\.(7|12)$/, { part: 0.12 }], // 8.7 ms: the LSI is 0.3 % faster behind the standby, which is 600 cycles here
  [/^val\.(wake|attached|cold)/, { part: 0.02 }],
  [/^val\.periph\.dma/, { abs: 3 }],
  [/^val\.periph\./, { part: 0.01, abs: 12 }],
  [/^val\.(half|dog|pins|flash)/, { part: 0.012, abs: 4 }],
  [/^val\.race\.[0-5]$/, { part: 0.006 }],
];
const NOT_EMULATED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^val\.(first|vdd)$/, 'what the first reset found, the supply of the board'],
  [/^val\.pvd\.time/, 'the comparator needs 0.1 to 0.6 µs, in the emulator nothing'],
  [/^val\.rcc\.pll$/, 'two cycles of the HSI, compared in rcc-chip.test.ts'],
  [/^val\.wake\.pin/, 'how long the pin of the board keeps its charge'],
  [/^val\.race\.[67]$/, 'where exactly the clocks stop jitters by 3 cycles of HCLK on the chip and the request then hangs it or not; checked below'],
];

const near = (a: string, b: string, by: number): boolean => {
  const x = a.split(' '), y = b.split(' ');
  return x.length === y.length && x.every((v, i) => Math.abs(Number.parseInt(v, 16) - Number.parseInt(y[i]!, 16)) <= by);
};

describe('firmware/probe_pwr_a and probe_pwr_b: both boards', () => {
  it('both runs of a board print the same, the boards differ only in what the LSI and VDD explain', () => {
    const OTHER = /^(awu\.first|awu\.edge|event\.awu|pvd\.level|iwdg\.(upd|late)|wwdg\.first|cold)/;
    for (const part of PARTS) {
      const first = capture(part, BOARDS[0])[0];
      for (const b of BOARDS) {
        const [one, two] = capture(part, b);
        for (const c of [one, two]) expect([...c.keys()]).toEqual([...first.keys()]);
        for (const [name, v] of one) {
          if (isValue(name) || FOUND.test(name)) continue;
          const close = CLOSE.find(([p]) => p.test(name))?.[1];
          if (close === undefined) expect(two.get(name), `${b.uid} ${name}`).toBe(v);
          else expect(near(two.get(name)!, v, close), `${b.uid} ${name}: ${v} / ${two.get(name)}`).toBe(true);
          if (!OTHER.test(name)) expect(v, name).toBe(first.get(name));
        }
      }
    }
  });
});

for (const part of PARTS) {
  describe(`firmware/probe_pwr_${part}: the emulator against the chip`, () => {
    // the LSI of the board decides the lines of the first two parts, the others are compared with both boards
    for (const set of part === 'a1' || part === 'a2' ? BOARDS.map((b) => [b]) : [[...BOARDS]]) {
      it(`board ${set.map((b) => b.uid.slice(0, 8)).join(' and ')}: the same lines, except for those listed with their reason`, { timeout: 600_000 }, () => {
        const got = runProbe(part, set[0]!);
        for (const b of set) for (const chip of capture(part, b)) {
          expect([...got.keys()]).toEqual([...chip.keys()]);
          for (const [name, v] of chip) {
            const mine = got.get(name)!;
            if (FOUND.test(name)) continue;
            if (!isValue(name)) {
              const d = DIFFERENT[name];
              const close = CLOSE.find(([p]) => p.test(name))?.[1];
              if (d !== undefined) {
                expect(name === 'cold' ? mine.replace(/ [1-9a-f][0-9a-f]* /, ' 1 ') : mine, name).toBe(d.emulator);
                expect(v, `${name} is equal now: take it off the list`).not.toBe(d.emulator);
              } else if (close !== undefined) expect(near(mine, v, close), `${name}: chip ${v}, emulator ${mine}`).toBe(true);
              else expect(MARGINAL(name, b, mine), name).toBe(MARGINAL(name, b, v));
              continue;
            }
            if (NOT_EMULATED.some(([p]) => p.test(name))) continue;
            const limit = VALUES.find(([p]) => p.test(name))?.[1];
            expect(limit, `${name}: neither compared nor a reason`).toBeDefined();
            const x = v.split(' '), y = mine.split(' ');
            expect(y, name).toHaveLength(x.length);
            x.forEach((n, i) => {
              // the two boundaries of the way into the standby: a request may fall on the other side of them
              if (/^val\.race\.[45]$/.test(name) && Math.abs(i - x.findIndex((z, k) => k > 0 && Math.abs(Number(z) - Number(x[0])) > 1000)) < 7) return;
              expect(Math.abs(Number(y[i]) - Number(n)), `${name} [${i}]: chip ${b.uid} ${n}, emulator ${y[i]}`).toBeLessThanOrEqual(Math.max(limit!.abs ?? 0, Math.abs(Number(n)) * (limit!.part ?? 0)));
            });
          }
        }
        if (part === 'b3') {
          // the request of the SysTick, one cycle of HCLK apart: woken by it (the time goes up with it), hung (0), woken by the AWU because the clocks stood before (all the same time)
          for (const [name, hclkPerHsi] of [['val.race.6', 2], ['val.race.7', 1]] as const) {
            const hung = (c: Cases): number[] => c.get(name)!.split(' ').flatMap((x, i) => (x === '0' ? [i] : []));
            const own = hung(got);
            expect(own.length, name).toBe(3 * hclkPerHsi);
            for (const b of BOARDS) for (const chip of capture('b3', b)) for (const i of hung(chip)) expect(i, `${name}: chip ${i}, emulator ${own.join(' ')}`).toBeGreaterThanOrEqual(own[0]! - 3);
          }
        }
      });
    }
  });
}
