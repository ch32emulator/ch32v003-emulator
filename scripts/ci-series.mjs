// Series of `apps/cli` for CI (ZADANI.md §6.9, M8): firmware of ch32fun and of the multi-chip tests with many seeds of the
// profile `standalone` (HSI deviation, start-up times, RAM pattern). A failure prints the board.json and the command to repeat it.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const emu = path.join(root, 'apps', 'cli', 'bin', 'emu.mjs');
const boards = path.join(root, 'docs', 'boards');
const failDir = path.join(root, 'emu-failures');

const SERIES = [
  { board: 'blink-standalone.json', seeds: '1..20', until: '300ms', expect: ['edges:LED>=2', 'nofault', 'nohalt'] },
  // without a programmer the firmware waits for the debug host (Q-006): it must neither fault nor stop
  { board: 'ci-debugprintfdemo.json', seeds: '1..20', until: '20ms', expect: ['nofault', 'nohalt'] },
  { board: 'ci-uartdemo.json', seeds: '1..20', until: '250ms', expect: ['uart:chip0:PD5:115200:Count: 1', 'nofault', 'nohalt'] },
  // the printf of the example waits for the debug host until its timeout, the interrupt counts after that. Without a programmer DMDATA0 reads a random
  // word (docs/PROGRAMATOR.md): with the bits 7:6 = 10 (seeds 7, 13, 15) every character waits the whole timeout, as on the chip: several seconds
  { board: 'ci-systick_irq.json', seeds: '1..20', until: '10s', expect: ['var:chip0.systick_millis>=50', 'nofault', 'nohalt'], stopWhenMet: true },
  { board: 'uart-ping.json', seeds: '1..100', until: '12ms', expect: ['var:A.g_ok==5', 'var:A.g_err==0', 'nofault', 'nohalt'] },
];

let failed = 0;
for (const s of SERIES) {
  const args = [emu, 'run', '--board', path.join(boards, s.board), '--seeds', s.seeds, '--until', s.until, '--quiet', '--fail-dir', failDir];
  for (const e of s.expect) args.push('--expect', e);
  if (s.stopWhenMet) args.push('--stop-when-met');
  console.log(`\n== ${s.board} (${s.seeds}, ${s.until})`);
  const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
if (failed > 0) {
  console.error(`\n${failed} series failed`);
  process.exit(1);
}
