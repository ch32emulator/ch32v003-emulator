// M16, A-010, A-015, A-036: what the GPIO, AFIO and EXTI do, against the chip. `firmware/probe_gpio_a` (registers, modes of a pin, the path of the input, AFIO) and `probe_gpio_b`
// (EXTI, times, sleep) run in the emulator and their lines are compared with the captures of both boards (calibration/2026-12-16/, two runs each). The results are levels, flags and times exact
// to the cycle. Lines `z.…` show pins that nobody drives: the chip keeps the charge (z, or the level of before), the emulator reads 0 (P7 a in docs/PRUZKUM-PERIFERII.md). Lines `val.…` belong to the board or to one
// chip (the LSI, voltages, rise times). The floating pins (group F) come behind GPIOPROBE.END and are not run here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'];

type Cases = Map<string, string>;

/** The runs of a capture: for each the cases, name → values. A run begins with the UID of the chip. */
function runs(text: string): Cases[] {
  const out: Cases[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('GPIOPROBE')) continue;
    if (line.includes('uid=')) { out.push(new Map()); continue; }
    const parts = line.trimEnd().slice('GPIOPROBE'.length).trim();
    const space = parts.indexOf(' ');
    out.at(-1)!.set(space < 0 ? parts : parts.slice(0, space), space < 0 ? '' : parts.slice(space + 1));
  }
  return out;
}
const capture = (probe: string, uid: string): Cases[] => runs(readFileSync(path.join(here, `../../../calibration/2026-12-16/probe-gpio-${probe}-${uid}.log`), 'utf8'));
const isValue = (name: string): boolean => name.startsWith('val.');
const exact = (c: Cases): Cases => new Map([...c].filter(([name]) => !isValue(name) && name !== '.F'));

function runProbe(elf: string): Cases {
  const f = firmwareBoard([elf]);
  for (let ms = 20; ms <= 20_000; ms += 20) {
    expect(f.board.runUntilTime(ms * MS).reason).toBe('batch');
    if (f.text().includes('GPIOPROBE.END')) return runs(f.text())[0]!;
  }
  throw new Error(`${elf} did not finish:\n` + f.text().slice(-400));
}

const CHARGE = 'a pin that nobody drives keeps its charge on the chip and reads 0 in the emulator (P7 a)';
/** The lines that stay different, with the reason and what the emulator prints. Everything else has to be equal. */
const DIFFERENT: Record<string, Record<string, { why: string; emulator: string }>> = {
  a: {
    'z.reserved': { why: CHARGE, emulator: '0000' },
    'z.silent': { why: CHARGE, emulator: '000 0010 0000 00' },
    'z.pa12.switch': { why: CHARGE, emulator: '11 00 430 2 11' },
  },
  b: {
    'z.capture.od': { why: CHARGE, emulator: '0 0 0' },
    'z.capture.cfglr': { why: CHARGE, emulator: '0' },
    // a WFE behind a sleep that an interrupt ended returns at once on the chip: the interrupt leaves an event. The core is no. 8 of the survey (docs/PRUZKUM-PERIFERII.md)
    'sleep.after-irq': { why: 'the event register of the core', emulator: 'gg' },
  },
};

/** The frequency of the LSI is the one of the chip: 116.6 and 122.0 kHz, the emulator has the typical 128 kHz. What counts edges and what does not has to agree. */
const LSI: ReadonlySet<string> = new Set(['val.lsi.count', 'val.lsi.period8', 'val.lsi.duty']);
/** Lines that say something about the board and the charge of the pins only: shown in docs/GPIO.md, not emulated. */
const NOT_EMULATED: readonly RegExp[] = [
  /^val\.pd1$/, // the programmer holds SWIO high
  /^val\.pa12/, // voltages of floating pins
  /^val\.pull\./, // the weak pull changes the level in 8 to 28 cycles, the emulator at once (P7 a)
  /^val\.float\./,
];

for (const probe of ['a', 'b']) {
  describe(`firmware/probe_gpio_${probe}: the emulator against the chip`, () => {
    const first = capture(probe, BOARDS[0]!)[0]!;
    it('both boards print the same in both runs, except for the values of the board', () => {
      expect(first.size).toBeGreaterThan(70);
      for (const uid of BOARDS) {
        const both = capture(probe, uid);
        expect(both).toHaveLength(2);
        for (const c of both) expect(exact(c)).toEqual(exact(first));
      }
    });
    it('the emulator prints the same, except for the lines listed with their reason', { timeout: 120_000 }, () => {
      const got = runProbe(`probe_gpio_${probe}.elf`);
      const different = DIFFERENT[probe]!;
      for (const name of Object.keys(different)) expect(first.get(name), `${name} is equal now: take it off the list`).not.toBe(different[name]!.emulator);
      expect(exact(got)).toEqual(new Map([...exact(first)].map(([name, values]) => [name, different[name]?.emulator ?? values])));
      for (const uid of BOARDS) for (const c of capture(probe, uid)) for (const [name, values] of c) {
        if (!isValue(name) || NOT_EMULATED.some((p) => p.test(name))) continue;
        expect(LSI.has(name), `${name}: neither compared nor a reason`).toBe(true);
        const chip = values.split(' ').map(Number);
        const mine = got.get(name)!.split(' ').map(Number);
        expect(mine, name).toHaveLength(chip.length);
        chip.forEach((v, i) => (v === 0 ? expect(mine[i], `${name} [${i}]`).toBe(0) : expect(Math.abs(mine[i]! / v - 1), `${name} [${i}]: chip ${uid} ${v}, emulator ${mine[i]}`).toBeLessThan(0.12)));
      }
    });
  });
}
