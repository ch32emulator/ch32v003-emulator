// The stand-in for `minichlink` of the tests of `emu calibrate` (ZADANI.md §5.11.6, M24): it takes the same arguments (`[-l <serial>] -w <image.bin> flash -b -T`), "flashes" the raw image
// into an emulated chip instead of a real one, and prints its terminal. So the whole procedure is tested without hardware. The environment says which chip it is and what
// goes wrong:
//   STANDIN_PART     the part of the emulated chip (default CH32V003F4P6)
//   STANDIN_FAIL     noprogrammer | nochip | silent (the messages of the real program, or nothing at all)
//   STANDIN_REPLACE  "regex=>replacement" applied to every output line (a chip that measures something else)
//   STANDIN_UID      the UID the chip reports (24 hex digits)
//   STANDIN_SERIAL   the serial number of the only WCH-LinkE connected: `-l` must name it, on every call
import { readFileSync } from 'node:fs';
import { Board } from '@ch32v003/core';

const args = process.argv.slice(2);
const image = args[args.indexOf('-w') + 1]!;
const fail = process.env['STANDIN_FAIL'];

process.stdout.write('Found WCH Link\n');
if (fail === 'noprogrammer') {
  process.stderr.write('Error: Could not initialize any supported programmers\n');
  process.exit(1);
}
if (fail === 'nochip') {
  process.stderr.write('link error, nothing connected to linker (4 = [82 0d 01 00]).  Trying to put processor in hold and retrying.\n');
  process.exit(1);
}
const serial = process.env['STANDIN_SERIAL'];
const asked = args.includes('-l') ? args[args.indexOf('-l') + 1] : undefined;
if (serial !== undefined && asked !== serial) {
  process.stderr.write(`No matching WCH-LinkE (serial '${asked ?? ''}') found. (available RISC-V: '${serial}')\nError: Could not initialize any supported programmers\n`);
  process.exit(1);
}
if (args[args.indexOf('-w') + 2] !== 'flash' || !args.includes('-T') || !image.endsWith('.bin')) {
  process.stderr.write(`stand-in: unexpected arguments ${args.join(' ')}\n`);
  process.exit(2);
}

const replace = process.env['STANDIN_REPLACE']?.split('=>');
const uid = process.env['STANDIN_UID'];
const edit = (line: string): string => {
  let l = line;
  if (uid !== undefined) l = l.replace(/(^CAL v1 uid=)[0-9a-f]+/, `$1${uid}`);
  if (replace !== undefined) l = l.replace(new RegExp(replace[0]!), replace[1]!);
  return l;
};

if (fail !== 'silent') {
  const board = new Board({ chips: [{ chipId: 'chip0', part: process.env['STANDIN_PART'] ?? 'CH32V003F4P6', timing: { model: 'calibrated' } }] });
  board.loadFirmware('chip0', new Uint8Array(readFileSync(image)), 'image.bin');
  const decoder = new TextDecoder();
  let pending = '';
  for (let ms = 50; ms <= 3000; ms += 50) {
    board.runUntilTime(ms * 1_000_000);
    for (const c of board.takeConfirmedOutput()) pending += decoder.decode(c.bytes, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop()!;
    for (const line of lines) process.stdout.write(edit(line) + '\n');
    if (lines.some((l) => /^(HWCHECK done|CAL\.END stage[3-6])$/.test(l)) || (image.includes('calibration2') && lines.includes('CAL done'))) break;
  }
}
// like `minichlink -T`, stay in the terminal until the caller stops it
setInterval(() => {}, 1000);
