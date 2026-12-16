// M16, A-024, A-057: what the ADC does, against the chip. `firmware/probe_adc_a` (registers, the time of a conversion, the regular group, values) and `probe_adc_b` (the injected group,
// triggers, DLYR, interrupts, DMA, the analog watchdog, the operational amplifier) run in the emulator and their lines are compared with the captures of both boards (calibration/2026-12-16/,
// two runs each). The results of the cases are classes (0, 1, r Vref, h and q Vcal), times and flags, exact to the cycle; the lines `val…` are raw codes, which differ between the boards and runs:
// they are compared with a tolerance, or not at all where the emulator is ideal on purpose (P5 a in docs/PRUZKUM-PERIFERII.md).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'];

type Cases = Map<string, string>;

/** The runs of a capture: for each the cases, name → values. A run begins with the UID of the chip; a line that begins with `+` goes on with the one before it. */
function runs(text: string): Cases[] {
  const out: Cases[] = [];
  let name = '';
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('ADCPROBE')) continue;
    if (line.includes('uid=')) { out.push(new Map()); continue; }
    const now = out.at(-1)!;
    const parts = line.trimEnd().slice('ADCPROBE'.length).trim();
    if (parts.startsWith('+')) now.set(name, `${now.get(name)} ${parts.slice(1)}`.trim());
    else {
      const space = parts.indexOf(' ');
      name = space < 0 ? parts : parts.slice(0, space);
      now.set(name, space < 0 ? '' : parts.slice(space + 1));
    }
  }
  return out;
}
const capture = (probe: string, uid: string): Cases[] => runs(readFileSync(path.join(here, `../../../calibration/2026-12-16/probe-adc-${probe}-${uid}.log`), 'utf8'));
const isValue = (name: string): boolean => name.startsWith('val.');
const exact = (c: Cases): Cases => new Map([...c].filter(([name]) => !isValue(name)));

function runProbe(elf: string): Cases {
  const f = firmwareBoard([elf]);
  for (let ms = 20; ms <= 20_000; ms += 20) {
    expect(f.board.runUntilTime(ms * MS).reason).toBe('batch');
    if (f.text().includes('ADCPROBE.END')) return runs(f.text())[0]!;
  }
  throw new Error(`${elf} did not finish:\n` + f.text().slice(-400));
}

/** The lines that stay different, with the reason and what the emulator prints. Everything else has to be equal. */
const DIFFERENT: Record<string, Record<string, { why: string; emulator: string }>> = {
  a: {},
  b: {
    // the DMA reads RDATAR 3 cycles after EOC on the chip, at once in the model (Q7 in ukoly/U2A-nalezy.md, not decided yet)
    'dma.sr': { why: 'DMA timing', emulator: '50=10' },
    // a pin in the analog mode is cut off from INDR, and on the chip from the inputs of the timers too; that belongs to the survey of the GPIO (docs/PRUZKUM-PERIFERII.md, no. 4)
    'opa.tim2.0': { why: 'analog mode of a pin', emulator: '5' },
  },
};

/** Raw codes that the ideal converter meets within a tolerance: VDD of the boards, the spread of the codes and the deviation of Vref. */
const TOLERANCE: ReadonlyArray<readonly [pattern: RegExp, tolerance: number]> = [
  [/^val\.tstab$/, 0],
  [/^val\.\d{4}$/, 10],
  [/^val\.vcal\.\d\d[012]$/, 8],
  [/^val\.calvol\.[0124-6]$/, 10],
  [/^val\.smp\.[89][01]$/, 16],
];
/** Raw codes that say something about the analog side only: shown in docs/ADC.md, not emulated. */
const NOT_EMULATED: readonly RegExp[] = [
  /^val\.sample\.rise\./, // the sampling capacitor charges slowly towards VDD
  /^val\.charge\./, // and keeps the charge of the channel before
  /^val\.mode\./, // floating pins keep a charge too
  /^val\.none$/, /^val\.vcal\.\d\d3$/, /^val\.calvol\.3$/, // nothing is connected
  /^val\.adcpre-late\./, // the divider loses about 70 cycles when ADCPRE gets smaller
  /^val\.irq\.latency$/, // the entry of an interrupt handler in the flash (Q1, Q3 in ukoly/U2A-nalezy.md)
  /^val\.opa\./, // the offset and the delay of the amplifier
];

for (const probe of ['a', 'b']) {
  describe(`firmware/probe_adc_${probe}: the emulator against the chip`, () => {
    const first = capture(probe, BOARDS[0]!)[0]!;
    it('both boards print the same in both runs, except for the raw codes', () => {
      expect(first.size).toBeGreaterThan(100);
      for (const uid of BOARDS) {
        const both = capture(probe, uid);
        expect(both).toHaveLength(2);
        for (const c of both) {
          expect(exact(c)).toEqual(exact(first));
        }
      }
    });
    it('the emulator prints the same, except for the lines listed with their reason, and raw codes within the tolerance', { timeout: 240_000 }, () => {
      const got = runProbe(`probe_adc_${probe}.elf`);
      const different = DIFFERENT[probe]!;
      for (const name of Object.keys(different)) expect(first.get(name), `${name} is equal now: take it off the list`).not.toBe(different[name]!.emulator);
      expect(exact(got)).toEqual(new Map([...exact(first)].map(([name, values]) => [name, different[name]?.emulator ?? values])));
      for (const uid of BOARDS) for (const c of capture(probe, uid)) for (const [name, values] of c) {
        if (!isValue(name) || NOT_EMULATED.some((p) => p.test(name))) continue;
        const tolerance = TOLERANCE.find(([p]) => p.test(name))?.[1];
        expect(tolerance, `${name}: neither a tolerance nor a reason`).toBeDefined();
        const chip = values.split(' ').map(Number);
        const mine = got.get(name)!.split(' ').map(Number);
        expect(mine, name).toHaveLength(chip.length);
        chip.forEach((v, i) => expect(Math.abs(v - mine[i]!), `${name} [${i}]: chip ${uid} ${values}, emulator ${got.get(name)}`).toBeLessThanOrEqual(tolerance!));
      }
    });
  });
}
