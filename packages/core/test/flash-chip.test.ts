// M16, A-025, A-045, Q-015: what the FLASH controller and the option bytes do, against the chip. `firmware/probe_flash_a` (four parts: registers and locks; accesses during an operation and
// programming; times and the core; interrupt, boot area, mass erase) and `probe_flash_b` (option bytes, write protection; START_MODE over a power cycle, STANDBY_RST) run in the emulator and
// their lines are compared with the captures of both boards (calibration/2026-12-17/, two runs each). Lines `val.…` are times and values of one chip: compared with a tolerance, or listed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'];
const PARTS: Record<string, readonly string[]> = { a: ['probe_flash_a1', 'probe_flash_a2', 'probe_flash_a3', 'probe_flash_a4'], b: ['probe_flash_b1', 'probe_flash_b2'] };

type Cases = Map<string, string>;

/** The parts of a text, each up to its END: name → values; a name that comes again gets a `'`. */
function parts(text: string): Cases[] {
  return text.split('FLASHPROBE.END').slice(0, -1).map((part) => {
    const out: Cases = new Map();
    for (const line of part.split(/\r?\n/)) {
      if (!line.startsWith('FLASHPROBE ') || line.includes('uid=')) continue;
      const rest = line.trim().slice('FLASHPROBE '.length);
      const space = rest.indexOf(' ');
      let name = space < 0 ? rest : rest.slice(0, space);
      while (out.has(name)) name += "'";
      out.set(name, space < 0 ? '' : rest.slice(space + 1));
    }
    return out;
  });
}
/** The two runs of a capture, each the list of its parts. */
function capture(probe: string, uid: string): Cases[][] {
  const all = parts(readFileSync(path.join(here, `../../../calibration/2026-12-17/probe-flash-${probe}-${uid}.log`), 'utf8'));
  const n = PARTS[probe]!.length;
  expect(all).toHaveLength(2 * n);
  return [all.slice(0, n), all.slice(n)];
}
const isValue = (name: string): boolean => name.startsWith('val.');
const exact = (c: Cases): Cases => new Map([...c].filter(([name]) => !isValue(name)));

/** One part in the emulator. The bench of `probe_flash_b2` switches the power off at POWER and starts the chip again like the programmer does, behind POWER and behind STANDBY. */
function runProbe(elf: string): Cases {
  const f = firmwareBoard([`${elf}.elf`]);
  const m = f.board.chips[0]!;
  const until = (ms: number): void => expect(f.board.runUntilTime(ms * MS).reason).toBe('batch');
  let ms = 0;
  const go = (mark: string): void => {
    while (!f.text().includes(mark)) {
      if (ms > 200_000 || f.text().includes('DIED')) throw new Error(`${elf}: no ${mark}:\n` + f.text().slice(-400));
      until((ms += 20));
    }
  };
  if (elf === 'probe_flash_b2') {
    go('FLASHPROBE.POWER');
    m.powerOn();
    m.bus.ram8.fill(0x5a); // the SRAM loses its contents
    until((ms += 300));
    m.resetChip('software');
    go('FLASHPROBE.STANDBY');
    until((ms += 2500));
    m.resetChip('software');
  }
  go('FLASHPROBE.END');
  return parts(f.text())[0]!;
}

const BOOT = 'the boot loader of the factory is not part of the emulator, its area reads 0xFF (A-045, P15 a)';
const MODES = 'two fast modes together do something that is not documented: for 0.3 ms, and the page keeps the low byte of each word; the emulator warns and erases';
const PHASE = 'a few cycles: the end of an operation is synchronized to HCLK';
const CAL = 'HSICAL (bits 15:8 of RCC_CTLR) belongs to the chip';
/** The lines that stay different, with the reason and what the emulator prints. Everything else has to be equal. */
const DIFFERENT: Record<string, { why: string; emulator: string }> = {
  'boot.sum': { why: BOOT, emulator: '0 0' },
  'boot.sum2': { why: BOOT, emulator: '0 0' },
  'boot.end': { why: BOOT, emulator: '0 0' },
  'hold.other': { why: 'words from 0x40022030 on that no manual describes', emulator: '0 0 0 0 0 0 0 0 0' },
  'both.fter-ftpg': { why: MODES, emulator: '8020 FFF.FFFFFFFFFFFFFFFFFFFFFFFFFFFF ================ ................' },
  'both.per-ftpg': { why: MODES, emulator: '8001 2001~ 8020 10002 ................FFFFFFFFFFFFFFFF ................ ................' },
  'fp.nowait': { why: `the program does not wait for BUFLOAD, every fourth word comes exactly at its end: ${PHASE}`, emulator: '8003930 8020 8020 8003900 1 0 =...=...=...=... . .?..' },
  fetch: { why: 'the code word behind the store that programs it is in the prefetcher already: the chip executes its old contents once more', emulator: '00 1 00 1 00 1 00 1 00 1 00 1 00 1 00 1' },
};
/** Lines whose numbers may differ by this many cycles. */
const CLOSE: ReadonlyArray<readonly [RegExp, number, string]> = [[/^core\.buf(rst|load)\.flash/, 4, PHASE]];
/** Values that belong to one chip. */
const CHIP: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(ob\.(reset|pair)|power\.set)$/, 'OBERR stays until the power is switched off: the chip came with it from a run before (`ob.twice.reset`)'],
  [/^(power\.mode0|standby\.(user-f1|no-awu))$/, CAL],
];
const masked = (name: string, v: string): string =>
  /^(ob\.(reset|pair)|power\.set)$/.test(name) ? v.replace('3ffffd5', '3ffffd4') : /^(power|standby)/.test(name) ? v.replace(/\b[0-9a-f]{2}83\b/, 'xx83') : v;

const VALUES: ReadonlyArray<readonly [RegExp, { part?: number; abs?: number }]> = [
  [/^val\.time\..*\.(bufrst|bufload)$/, { abs: 12 }],
  [/^val\.strt$/, { abs: 12 }],
  [/^val\.irq\..*idle$|^val\.irq\.ram$/, { abs: 3 }],
  [/^val\.(dma\.stalled)$/, { abs: 2 }],
  [/^val\.iwdg\.time$/, { part: 0.11 }], // the LSI of the chips has 116 and 122 kHz
  [/^val\.(time|busy|eop|pg|ftpg|fter|per|both|strt|addr|flock|core|read|irq|wfi|dma|int|ob|wp)\b/, { part: 0.0015, abs: 60 }],
];
const NOT_EMULATED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^val\.first$/, 'ADDR keeps what the programmer left'],
  [/^val\.hold\.2c$/, 'a word that differs from chip to chip and that no manual describes'],
  [/^val\.both\.(fter-ftpg|per-ftpg)$/, MODES],
  [/^val\.dma\.1$/, 'four DMA transfers: 52 cycles from the flash, 43 from the SRAM (val.dma.2), 48 in the emulator for both since Q7 (dma.req.delay, dma.tc.delay; before 35): the source memory is not modelled (docs/ukoly/U4-nalezy.md)'],
  [/^val\.cut\.erase\.50$/, 'the cells are just being programmed: single bits are still 1'],
];

for (const [probe, elfs] of Object.entries(PARTS)) {
  describe(`firmware/probe_flash_${probe}: the emulator against the chip`, () => {
    const first = capture(probe, BOARDS[0]!)[0]!;
    it('both boards print the same in both runs, except for the values of the chip', () => {
      expect(first.reduce((n, c) => n + c.size, 0)).toBeGreaterThan(60);
      for (const uid of BOARDS) for (const run of capture(probe, uid)) run.forEach((c, i) => {
        const same = (x: Cases): Cases => new Map([...exact(x)].map(([name, v]) => [name, masked(name, v)]));
        expect(same(c)).toEqual(same(first[i]!));
        expect([...c.keys()]).toEqual([...first[i]!.keys()]);
        for (const [name, v] of exact(c)) if (v !== first[i]!.get(name)) expect(CHIP.some(([p]) => p.test(name)), name).toBe(true);
      });
    });
    elfs.forEach((elf, i) => {
      it(`${elf}: the emulator prints the same, except for the lines listed with their reason`, { timeout: 600_000 }, () => {
        const got = runProbe(elf);
        const chip = first[i]!;
        expect([...got.keys()].filter((k) => !isValue(k))).toEqual([...chip.keys()].filter((k) => !isValue(k)));
        for (const [name, v] of exact(chip)) {
          const d = DIFFERENT[name];
          const close = CLOSE.find(([p]) => p.test(name));
          if (d !== undefined) {
            expect(got.get(name), name).toBe(d.emulator);
            expect(v, `${name} is equal now: take it off the list`).not.toBe(d.emulator);
          } else if (close !== undefined) {
            const a = v.split(' ').map(Number), b = got.get(name)!.split(' ').map(Number);
            expect(b, name).toHaveLength(a.length);
            a.forEach((x, k) => expect(Math.abs(b[k]! - x), `${name} [${k}]: chip ${x}, emulator ${b[k]}`).toBeLessThanOrEqual(close[1]));
          } else expect(masked(name, got.get(name)!), name).toBe(masked(name, v));
        }
        for (const uid of BOARDS) for (const run of capture(probe, uid)) for (const [name, values] of run[i]!) {
          if (!isValue(name) || NOT_EMULATED.some(([p]) => p.test(name))) continue;
          const a = values.split(' '), b = got.get(name)?.split(' ');
          expect(b, `${name}: the emulator does not print it`).toHaveLength(a.length);
          if (name.startsWith('val.cut.') || name.startsWith('val.mer') || name === 'val.wp.mer') { // hexadecimal
            a.forEach((x, k) => { if (x !== b![k]) expect(Math.abs(Number.parseInt(x, name.includes('cut') ? 10 : 16) - Number.parseInt(b![k]!, name.includes('cut') ? 10 : 16)), `${name} [${k}]: chip ${x}, emulator ${b![k]}`).toBeLessThanOrEqual(60); });
            continue;
          }
          const limit = VALUES.find(([p]) => p.test(name))?.[1];
          expect(limit, `${name}: neither compared nor a reason`).toBeDefined();
          a.forEach((x, k) => {
            const off = Math.abs(Number(b![k]) - Number(x));
            expect(off, `${name} [${k}]: chip ${uid} ${x}, emulator ${b![k]}`).toBeLessThanOrEqual(Math.max(limit!.abs ?? 0, Number(x) * (limit!.part ?? 0)));
          });
        }
      });
    });
  });
}
