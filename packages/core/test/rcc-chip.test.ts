// M16, A-028, A-031, A-032, A-047: what the RCC, the clocks, the SysTick and the MCO do, against the chip. `firmware/probe_rcc_a` (registers, system clock, start-up times) and `probe_rcc_b`
// (interrupts of the RCC, HSE, clock security system, SysTick, MCO) run in the emulator and their lines are compared with the captures of both boards (calibration/2026-12-16/, two runs each).
// Lines `val.…` are times and frequencies of one chip and are compared with a tolerance, or listed with the reason why they are not emulated. On the boards the HSE takes its clock from
// TIM1 CH2 of the same chip on PA1; here a bench does it (helpers/oscin.ts). The marks for the clock of the computer (C5) come behind RCCPROBE.END and are not run here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';
import { runWithOscIn } from './helpers/oscin';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'];

type Cases = Map<string, string>;

/** The runs of a capture: for each the cases, name → values. A run begins with the UID of the chip. */
function runs(text: string): Cases[] {
  const out: Cases[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('RCCPROBE ')) continue;
    if (line.includes('uid=')) { out.push(new Map()); continue; }
    const parts = line.trimEnd().slice('RCCPROBE '.length);
    const space = parts.indexOf(' ');
    const name = space < 0 ? parts : parts.slice(0, space);
    const run = out.at(-1)!;
    run.set(run.has(name) ? `${name}'` : name, space < 0 ? '' : parts.slice(space + 1)); // reset.cnt comes twice
  }
  return out;
}
const capture = (probe: string, uid: string): Cases[] => runs(readFileSync(path.join(here, `../../../calibration/2026-12-16/probe-rcc-${probe}-${uid}.log`), 'utf8'));
const isValue = (name: string): boolean => name.startsWith('val.');
const exact = (c: Cases): Cases => new Map([...c].filter(([name]) => !isValue(name)));

function runProbe(elf: string): Cases {
  const f = firmwareBoard([elf], { chip: { clock: { hseStartupNs: 1000 } } }); // an external clock has no start-up time of a crystal
  for (let ms = 20; ms <= 200_000; ms += 20) { // the guards of the probe start the IWDG without the key 0xAAAA: a chip that stands does so for 8 s (docs/PWR.md)
    expect(runWithOscIn(f.board, f.board.chips[0]!, ms * MS)).toBe('batch');
    if (f.text().includes('RCCPROBE.END')) return runs(f.text())[0]!;
  }
  throw new Error(`${elf} did not finish:\n` + f.text().slice(-400));
}

const PULSES = 'the PLL output is a train of short pulses, two per period of the input; TIM1 and INDR see one of them or none, the emulator makes a square wave of twice the frequency';
const SAMPLED = 'a clock of at least half of HCLK on the pin: the chip samples it at a fixed phase, the emulator at times rounded to 1 ns';
const PHASE = 'the HSE of the emulator comes from the configuration of the board, not from PA1: its phase against TIM1 is not the one of the chip';
const CHARGE = 'a pin that nobody drives keeps its charge on the chip and reads 0 in the emulator (P7 a)';
const SELF = 'the HSE of the board stops with HCLK, which the timer that makes it needs: the chip stands although CSSON is set. A crystal that fails while it runs the chip could not be tried; the emulator follows TRM 3.3.6';
/** The lines that stay different, with the reason and what the emulator prints ('': it depends on the steps of the bench or on the rounding of the board time). Everything else has to be equal. */
const DIFFERENT: Record<string, Record<string, { why: string; emulator: string }>> = {
  a: {},
  b: {
    'hse.pins.1': { why: 'PA2 = OSC_OUT shows the inverted OSC_IN while a crystal oscillator runs (HSEON without HSEBYP); the emulator leaves PA2 alone', emulator: '00 10 01 11 0 1 0' },
    'mco.hse': { why: PULSES, emulator: '600 3030083 300 7010000 1200 3030083 600 7010000' },
    'mco.shape.60': { why: PHASE, emulator: '' },
    'mco.shape.70': { why: PULSES, emulator: '' },
    'mco.shape.byp.60': { why: PHASE, emulator: '' },
    'mco.shape.byp.70': { why: PULSES, emulator: '' },
    'css.sys-hse': { why: SELF, emulator: '' },
    'css.sys-pll': { why: SELF, emulator: '' },
    'mco.code': { why: `${CHARGE} (codes 1 to 3); ${SAMPLED} (4, 5, 7)`, emulator: '' },
    'mco.sysclk': { why: 'the ADC sees the rise time of the pin, the emulator has none; that the MCO shows SYSCLK and not HCLK is tested in rcc-m14.test.ts', emulator: '' },
    'mco.off': { why: 'the level of an HSE that stopped (the last case): the emulator shows 0', emulator: '000 000 000 000' },
    'mco.on.0': { why: PHASE, emulator: '' },
    'mco.on.6': { why: PHASE, emulator: '' },
    'mco.on.12': { why: PHASE, emulator: '' },
    'mco.on.18': { why: PHASE, emulator: '' },
  },
};

/** How close a value has to be: a part of the chip's value, or an absolute difference. */
const VALUES: ReadonlyArray<readonly [RegExp, { part?: number; abs?: number }]> = [
  [/^val\.hpre\.awu$/, { part: 0.02 }],
  [/^val\.pll\.(hsi|hsi3|trim\d+|ms|now)$/, { abs: 2 }],
  [/^val\.pll\.settle$/, { part: 0.12 }], // the LSI of the chips has 116 and 121 kHz
  [/^val\.lsi\.(on|off)$/, { part: 0.06 }],
  [/^val\.lsi\.again\.\d+$/, { part: 0.07 }], // the two pieces differ by 6.3 % (464 and 494 cycles at 40 µs), the emulator meets one of them
  [/^val\.trim$/, { abs: 50 }], // 0.5 % of the frequency
  [/^val\.trim\.step$/, { part: 0.12 }],
  [/^val\.hse\.up/, { part: 0.06 }], // the bench looks each 50 µs until the pin is in use
  [/^val\.div8\.period$/, { abs: 1 }],
  [/^val\.div8\./, { abs: 16 }],
];
const NOT_EMULATED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^val\.first$/, 'HSICAL and the contents of CNT and CMP after power-on belong to the chip'],
  [/^val\.sw\.cost/, 'a switch HSI → PLL → HSI costs about 0.1 µs, the emulator switches at once (docs/ukoly/U2A-nalezy.md)'],
  // the loop of the probe that moves the phase by one cycle (`for w … nop`: c.j at 4k+2 behind a jump target at 4k+2) takes 12 cycles in the model since Q2, an odd number on
  // the chip: the model sees only every other phase of the SysTick divider (hi = 31). Not in the calibration cases (docs/ukoly/U4-nalezy.md, Q-039)
  [/^val\.div8\.(none|cnt|ctlr|ctlr9|start|cmp|sr|from-hclk)$/, 'Q2: the loop that moves the phase takes an even number of cycles in the model, an odd one on the chip'],
  [/^val\.css\.time$/, 'the clock security system needs 1 to 2 µs, in the emulator nothing'],
  [/^val\.pll\.dead-hse$/, PULSES],
  [/^val\.mco\.swing/, 'the rise time of the pin'],
];

for (const probe of ['a', 'b']) {
  describe(`firmware/probe_rcc_${probe}: the emulator against the chip`, () => {
    const first = capture(probe, BOARDS[0]!)[0]!;
    it('both boards print the same in both runs, except for the values of the chip', () => {
      expect(first.size).toBeGreaterThan(70);
      for (const uid of BOARDS) {
        const both = capture(probe, uid);
        expect(both).toHaveLength(2);
        for (const c of both) {
          expect(exact(c)).toEqual(exact(first));
          expect([...c.keys()]).toEqual([...first.keys()]);
        }
      }
    });
    it('the emulator prints the same, except for the lines listed with their reason', { timeout: 600_000 }, () => {
      const got = runProbe(`probe_rcc_${probe}.elf`);
      const different = DIFFERENT[probe]!;
      for (const [name, d] of Object.entries(different)) if (d.emulator !== '') {
        expect(got.get(name), name).toBe(d.emulator);
        expect(first.get(name), `${name} is equal now: take it off the list`).not.toBe(d.emulator);
      }
      expect(new Map([...exact(got)].filter(([name]) => different[name] === undefined))).toEqual(new Map([...exact(first)].filter(([name]) => different[name] === undefined)));
      for (const uid of BOARDS) for (const c of capture(probe, uid)) for (const [name, values] of c) {
        if (!isValue(name) || NOT_EMULATED.some(([p]) => p.test(name))) continue;
        const limit = VALUES.find(([p]) => p.test(name))?.[1];
        expect(limit, `${name}: neither compared nor a reason`).toBeDefined();
        const chip = values.split(' ').map(Number);
        const mine = got.get(name)!.split(' ').map(Number);
        expect(mine, name).toHaveLength(chip.length);
        chip.forEach((v, i) => {
          const off = Math.abs(mine[i]! - v);
          expect(off, `${name} [${i}]: chip ${uid} ${v}, emulator ${mine[i]}`).toBeLessThanOrEqual(limit!.abs ?? Math.abs(v) * limit!.part!);
        });
      }
    });
  });
}
