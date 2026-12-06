// The numbers and the printf output the pages quote (ZADANI.md §12.2): produced by running the REAL emulator on the boards of the lessons when
// the site is built, so they are exactly what this version does (deterministic: profile `dev`, seed 0) and cannot go stale. Bundled by esbuild
// and run by `gen-outputs.mjs`; the result is `.vitepress/theme/generated/outputs.json`.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Board } from '@ch32v003/core';
import { loadBoardData } from '../../desktop/src/utility/boardData';

const repo = path.resolve(process.argv[2]!);

function lesson(id: string): { board: unknown; fw: Array<{ chipId: string; name: string; bytes: Uint8Array }> } {
  const l = JSON.parse(readFileSync(path.join(repo, 'apps/desktop/lessons', id, 'lesson.json'), 'utf8')) as { board: { chips: Array<{ id: string; firmware: string }> } };
  const fw = l.board.chips.map((c) => ({ chipId: c.id, name: c.firmware, bytes: new Uint8Array(readFileSync(path.join(repo, 'firmware/prebuilt', c.firmware))) }));
  return { board: l.board, fw };
}
function open(id: string): Board {
  const l = lesson(id);
  return loadBoardData(JSON.stringify(l.board), l.fw).board;
}

/** Console text per chip up to the confirmed time. */
function consoleOf(board: Board): Map<string, string> {
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  for (const o of board.takeConfirmedOutput()) out.set(o.chipId, (out.get(o.chipId) ?? '') + dec.decode(o.bytes));
  return out;
}
const firstLines = (text: string, n: number): string => text.split('\n').slice(0, n).join('\n');

/** Times (ns) of the level changes of a net up to `toNs`. */
function edgesOf(board: Board, net: string, toNs: number): Array<{ t: number; level: number }> {
  const w = board.nets.waveform(board.nets.net(net)!, 0, toNs);
  const edges: Array<{ t: number; level: number }> = [];
  let level = w[0]!.code & 1;
  for (const e of w.slice(1)) {
    if ((e.code & 1) !== level) {
      level = e.code & 1;
      edges.push({ t: e.timeNs, level });
    }
  }
  return edges;
}

const result: Record<string, string | number> = {};

// lesson 1: the console and the period of the blink
{
  const b = open('01-blink-and-printf');
  b.runUntilTime(700_000_000);
  result['blinkConsole'] = firstLines(consoleOf(b).get('chip0') ?? '', 6);
  const e = edgesOf(b, 'PD6', 600_000_000).filter((x) => x.level === 1);
  result['blinkPeriodMs'] = Math.round(((e[2]!.t - e[1]!.t) / 1e6) * 10) / 10;
}

// lesson 4: two chips on a UART
{
  const b = open('04-two-chips');
  b.runUntilTime(12_000_000);
  const c = consoleOf(b);
  result['pingConsoleA'] = firstLines(c.get('A') ?? '', 3);
  result['pingConsoleB'] = firstLines(c.get('B') ?? '', 3);
  const e = edgesOf(b, 'AB', 12_000_000);
  // the first byte is 'a' (0x61): after the start bit comes a 1, so the first low pulse after the line went idle is exactly one bit
  const start = e.findIndex((x) => x.level === 0 && x.t > 1_000_000);
  result['startBitUs'] = Math.round(((e[start + 1]!.t - e[start]!.t) / 1e3) * 10) / 10;
}

// lesson 2: the time between two hits of a breakpoint in the main loop
{
  const b = open('02-breakpoints-and-registers');
  const chip = b.chip('chip0');
  const table = chip.elf!.lines!;
  const file = table.sourceFiles().find((f) => f.endsWith('debug_target.c'))!;
  for (const a of table.lineToAddrs(file, 29, true)!.addresses) chip.debug.addBreakpoint(a);
  const hits: number[] = [];
  for (let n = 0; n < 2; n++) {
    for (;;) {
      const r = b.runBatch();
      if (r.reason !== 'batch') break;
    }
    hits.push(chip.timeNs);
    b.resumeOwner('ui');
  }
  result['hitIntervalMs'] = Math.round(((hits[1]! - hits[0]!) / 1e6) * 100) / 100;
}

// the recording (reverse debugging): what 100 ms of the blink lesson cost
{
  const b = open('01-blink-and-printf');
  b.runUntilTime(100_000_000);
  const t = b.timeline();
  result['recordingCheckpoints'] = t.checkpoints;
  result['recordingKiB'] = Math.round(t.bytes / 1024);
}

console.log(JSON.stringify(result, null, 2));
