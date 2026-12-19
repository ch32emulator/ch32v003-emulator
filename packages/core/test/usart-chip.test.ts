// M16, A-017, A-039: what USART1 does, against the chip. `firmware/probe_usart_a` (registers, transmitter, its interrupts and DMA, CK, CTS) and `probe_usart_b`
// (receiver, its interrupts and DMA, mute mode, half duplex, LIN) run in the emulator and their lines are compared with the captures of both boards
// (calibration/2026-12-16/, two identical runs each). Most lines are traces: cycle=value of a pin or a register, exact to the cycle.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'];

/** The cases of a probe: name → values. The header (the UID of the chip) is left out; a line that begins with `+` goes on with the one before it. */
function cases(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let name = '';
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('USARTPROBE') || line.includes('uid=')) continue;
    const [, what = '', ...values] = line.trimEnd().split(' ');
    if (what === '+') out.set(name, `${out.get(name)} ${values.join(' ')}`.trimEnd());
    else out.set((name = what), values.join(' '));
  }
  return out;
}
const chipCases = (probe: string, uid: string): Map<string, string> => cases(readFileSync(path.join(here, `../../../calibration/2026-12-16/probe-usart-${probe}-${uid}.log`), 'utf8'));

function runProbe(elf: string): Map<string, string> {
  const f = firmwareBoard([elf]);
  for (let ms = 20; ms <= 10_000; ms += 20) {
    expect(f.board.runUntilTime(ms * MS).reason).toBe('batch');
    if (f.text().includes('USARTPROBE.END')) return cases(f.text());
  }
  throw new Error(`${elf} did not finish:\n` + f.text().slice(-400));
}

/** The lines that stay different, with the reason and what the emulator prints. Everything else has to be equal. */
const DIFFERENT: Record<string, Record<string, { why: string; emulator: string }>> = {
  a: {
    // from the request to the transfer 4 to 7 cycles pass on the chip, none in the model (Q7 in ukoly/U2A-nalezy.md, not decided yet)
    'dma.sr': { why: 'DMA timing', emulator: '0=c0 1=0 10=80 13=0 170=80 173=0 330=80 490=c0' },
    // a transfer from the SRAM does not stop the CPU that runs from the SRAM (Q6: dma.cpu.stall 0, the period agrees); the transfer comes a cycle later than in the model
    'dma.sram': { why: 'DMA timing', emulator: '0=1 12=0 28=1 44=0 60=1 76=0 92=1 108=0 124=1 140=0 156=1 172=0 252=1 332=0 348=1 364=0 380=1 396=0 412=1 428=0 444=1 460=0 476=1' },
    // the pin keeps the charge it got before when nobody drives it (z); the model has no charge, a floating pin reads 0
    'ck.re1': { why: 'charge of a floating pin', emulator: '0=0' },
    'ck.re2': { why: 'charge of a floating pin', emulator: '0=0' },
    'ck.ue-off': { why: 'charge of a floating pin', emulator: '0=1 2=0' },
    levels: { why: 'charge of a floating pin', emulator: '00001 0001 0000100' },
    // IrDA and smart card are not emulated (warning W-USART; P4 a in docs/PRUZKUM-PERIFERII.md): an ordinary frame is sent
    irda: { why: 'not emulated', emulator: '0=1 84=0 244=1 404=0 564=1 724=0 884=1 1204=0 1524=1' },
    'irda.lp': { why: 'not emulated', emulator: '0=1 84=0 244=1 404=0 564=1 724=0 884=1 1204=0 1524=1' },
    smartcard: { why: 'not emulated', emulator: '0=1 82=0 242=1 402=0 562=1 722=0 882=1 1202=0 1682=1' },
    'smartcard.sr': { why: 'not emulated', emulator: '0=40 80=c0' },
  },
  b: {
    'dma.sr': { why: 'DMA timing', emulator: '0=c0 4=e0 7=c0' },
  },
};

for (const probe of ['a', 'b']) {
  describe(`firmware/probe_usart_${probe}: the emulator against the chip`, () => {
    const chip = chipCases(probe, BOARDS[0]!);
    it('both boards print the same', () => {
      expect(chip.size).toBeGreaterThan(150);
      expect(chipCases(probe, BOARDS[1]!)).toEqual(chip);
    });
    it('the emulator prints the same, except for the lines listed with their reason', { timeout: 240_000 }, () => {
      const different = DIFFERENT[probe]!;
      for (const name of Object.keys(different)) expect(chip.get(name), `${name} is equal now: take it off the list`).not.toBe(different[name]!.emulator);
      const expected = new Map([...chip].map(([name, values]) => [name, different[name]?.emulator ?? values]));
      expect(runProbe(`probe_usart_${probe}.elf`)).toEqual(expected);
    });
  });
}
