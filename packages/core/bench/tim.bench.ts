// Benchmark of the timers (ZADANI.md §13, M11): TIM1 with 4 PWM channels at 1 kHz and 100 kHz, running and with a sleeping chip.
//   node scripts/run-bench.mjs packages/core/bench/tim.bench.ts
// Reports the speed of the chip (MIPS: executed instructions per second of real time), the edges on the pins per second of real time
// and the memory of the pin histories (changes kept per pin) after the run.
import { Board } from '../src/board/board';

const RCC = 0x40021000;
const TIM1 = 0x40012c00;
const GPIOC = 0x40011000;
const GPIOD = 0x40011400;

function pwmBoard(freqHz: number, sleeping: boolean): Board {
  const board = new Board({ chips: [{ chipId: 'c0', timing: { model: 'instruction' }, clock: { hsiHz: 48_000_000 } }] });
  const m = board.chips[0]!;
  // `j .` for a running chip, `wfi; j .-4` for a sleeping one
  m.bus.writeFlashDirect(0, sleeping ? Uint8Array.of(0x73, 0x00, 0x50, 0x10, 0x6f, 0xf0, 0xff, 0xff) : Uint8Array.of(0x6f, 0, 0, 0));
  m.bus.write(RCC + 4, 4, 0); // HPRE off: HCLK = 48 MHz (the HSI of this chip)
  m.bus.write(RCC + 0x18, 4, (1 << 11) | (1 << 5) | (1 << 4));
  m.bus.write(GPIOD, 4, (m.bus.peek(GPIOD, 4) & ~0xf0f) | 0xb0b); // PD2 (CH1), PD0
  m.bus.write(GPIOC, 4, (m.bus.peek(GPIOC, 4) & ~0xff000) | 0xbb000); // PC3 (CH3), PC4 (CH4)
  const hclk = m.time.freqHz; // 48 MHz
  const period = Math.round(hclk / freqHz);
  const w = (o: number, v: number): void => m.bus.write(TIM1 + o, 4, v);
  w(0x2c, period - 1);
  w(0x18, (6 << 4) | (6 << 12)); // CH1, CH2 PWM 1
  w(0x1c, (6 << 4) | (6 << 12)); // CH3, CH4
  w(0x34, period >> 2); w(0x38, period >> 1); w(0x3c, (period * 3) >> 2); w(0x40, period >> 3);
  w(0x20, 0x1111); // CC1E…CC4E
  w(0x44, 0x8000);
  w(0x14, 1);
  w(0x00, 1);
  return board;
}

function run(freqHz: number, sleeping: boolean): void {
  const board = pwmBoard(freqHz, sleeping);
  const m = board.chips[0]!;
  const emulatedMs = freqHz >= 100_000 ? 100 : 1000;
  const t0 = performance.now();
  const c0 = m.cpu.cycles;
  board.runUntilTime(emulatedMs * 1_000_000);
  const dt = (performance.now() - t0) / 1000;
  let edges = 0;
  let kept = 0;
  for (const p of ['PD2', 'PD0', 'PC3', 'PC4']) {
    const w = board.nets.waveform(board.nets.pinNet(0, p), 0, board.timeNs);
    edges += w.length;
    kept = Math.max(kept, w.length);
  }
  const cycles = m.cpu.cycles - c0;
  console.log(
    `PWM ${freqHz / 1000} kHz, 4 channels, ${sleeping ? 'sleeping chip' : 'running chip '}: ${((emulatedMs / 1000) / dt).toFixed(1)}× real time, ` +
      `${(cycles / dt / 1e6).toFixed(1)} Mcycles/s, ${Math.round(edges / dt).toLocaleString()} edges/s of real time, ${edges} edges in ${emulatedMs} ms, history ≤ ${kept} changes per pin`,
  );
}

for (const f of [1000, 100_000]) {
  run(f, false);
  run(f, true);
}
