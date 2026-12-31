// Benchmark of boards with 1, 2, 10 and 20 chips (ZADANI.md §6.9, §13): sleeping and running chips, with and without communication.
//   pnpm --filter @ch32v003/core bench:board [lockstep|causal]
// The result is the emulated time per second of real time ("× real time": 1.0 = as fast as the real chips) and the number of
// slices (switches between chips) of the scheduler.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';

const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve('firmware/prebuilt', name)));
const MS = 1_000_000;

interface Scenario {
  readonly name: string;
  readonly build: (n: number) => Board;
  readonly emulatedMs: number;
}

function board(elfs: readonly string[], nets: BoardConfig['nets'], scheduler?: string): Board {
  const b = new Board({ chips: elfs.map((_, i) => ({ chipId: `c${i}`, timing: { model: 'calibrated' as const } })), nets, ...(scheduler !== undefined ? { scheduler } : {}) } as BoardConfig);
  elfs.forEach((e, i) => b.chips[i]!.loadElf(fw(e)));
  return b;
}

const ring = (n: number): NonNullable<BoardConfig['nets']> => Array.from({ length: n }, (_, k) => ({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % n}.PD6`] }));
const scheduler = process.argv[2];

const scenarios: Scenario[] = [
  { name: 'sleeping, no communication (uart_ring_node, nothing connected)', build: (n) => board(Array.from({ length: n }, () => 'uart_ring_node.elf'), [], scheduler), emulatedMs: 1000 },
  {
    name: 'sleeping on EXTI, pairs waiting for each other (gpio_exti_handshake after the last handshake)',
    build: (n) => {
      const pairs = Math.max(1, Math.floor(n / 2));
      const elfs: string[] = [];
      const nets: Array<{ id: string; pins: string[] }> = [];
      for (let p = 0; p < pairs; p++) {
        elfs.push('gpio_exti_handshake_a.elf', 'gpio_exti_handshake_b.elf');
        nets.push({ id: `REQ${p}`, pins: [`c${2 * p}.PD2`, `c${2 * p + 1}.PD3`] }, { id: `ACK${p}`, pins: [`c${2 * p + 1}.PD2`, `c${2 * p}.PD3`] });
      }
      return n === 1 ? board(['uart_ring_node.elf'], [], scheduler) : board(elfs, nets, scheduler);
    },
    emulatedMs: 50,
  },
  { name: 'running, no communication (blink)', build: (n) => board(Array.from({ length: n }, () => 'blink.elf'), [], scheduler), emulatedMs: 20 },
  {
    name: 'running with communication (uart_ring, token round the ring)',
    build: (n) => (n === 1 ? board(['blink.elf'], [], scheduler) : board(Array.from({ length: n }, (_, k) => (k === 0 ? 'uart_ring_head.elf' : 'uart_ring_node.elf')), ring(n), scheduler)),
    emulatedMs: 40,
  },
  {
    name: 'two chips talking (uart_ping)',
    build: () => board(['uart_ping_a.elf', 'uart_ping_b.elf'], [{ id: 'AB', pins: ['c0.PD5', 'c1.PD6'] }, { id: 'BA', pins: ['c1.PD5', 'c0.PD6'] }], scheduler),
    emulatedMs: 40,
  },
  {
    name: 'one chip waiting for the I2C bus (i2c_scan, EEPROM 24C02)',
    build: () => {
      const b = new Board({
        chips: [{ chipId: 'c0', timing: { model: 'calibrated' as const } }],
        nets: [{ id: 'SDA', pins: ['c0.PC1', 'ee.sda', 'r1.a'] }, { id: 'SCL', pins: ['c0.PC2', 'ee.scl', 'r2.a'] }],
        components: [{ id: 'ee', type: 'eeprom-24c02', address: 0x50 }, { id: 'r1', type: 'pullup', ohms: 4700 }, { id: 'r2', type: 'pullup', ohms: 4700 }],
        ...(scheduler !== undefined ? { scheduler } : {}),
      } as BoardConfig);
      b.chips[0]!.loadElf(fw('i2c_scan.elf'));
      return b;
    },
    emulatedMs: 8,
  },
];

console.log(`scheduler: ${scheduler ?? 'default'}`);
console.log('| scenario | chips | emulated | real | × real time | slices |');
console.log('|---|---:|---:|---:|---:|---:|');
for (const s of scenarios) {
  for (const n of s.name.startsWith('two chips') ? [2] : s.name.startsWith('one chip') ? [1] : [1, 2, 10, 20]) {
    const b = s.build(n);
    let slices = 0;
    b.onSlice = () => void slices++;
    const t0 = performance.now();
    b.runUntilTime(s.emulatedMs * MS);
    const real = performance.now() - t0;
    console.log(`| ${s.name} | ${n} | ${s.emulatedMs} ms | ${(real / 1000).toFixed(2)} s | ${((s.emulatedMs * MS) / 1e6 / real).toFixed(3)} | ${slices} |`);
  }
}
