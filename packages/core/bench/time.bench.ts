// Time conversion benchmark (ZADANI.md §6.2): exact integer decomposition in `number` versus BigInt.
//   pnpm --filter @ch32v003/core bench:time
import { TimeBase, scaleCyclesToNs } from '../src/time/timebase';

const N = 5_000_000;
const f = 48_000_000;
const tb = new TimeBase(8_000_000);
tb.setFrequency(1000, 24_000_000);
tb.setFrequency(5000, f);

function time(name: string, fn: () => number): void {
  fn();
  const t0 = performance.now();
  const sink = fn();
  const dt = performance.now() - t0;
  console.log(`${name.padEnd(34)} ${((dt * 1e6) / N).toFixed(1).padStart(7)} ns/call   (${sink % 7})`);
}

time('scaleCyclesToNs (number, exact)', () => {
  let s = 0;
  for (let i = 0; i < N; i++) s += scaleCyclesToNs(i * 977 + 123456789, f);
  return s;
});
time('same with BigInt', () => {
  const bf = BigInt(f);
  let s = 0;
  for (let i = 0; i < N; i++) s += Number((BigInt(i * 977 + 123456789) * 1_000_000_000n) / bf);
  return s;
});
time('TimeBase.timeOf (3 segments)', () => {
  let s = 0;
  for (let i = 0; i < N; i++) s += tb.timeOf(i * 977 + 123456789);
  return s;
});
time('TimeBase.firstCycleAtOrAfter', () => {
  let s = 0;
  for (let i = 0; i < N; i++) s += tb.firstCycleAtOrAfter(i * 20_833 + 1_000_000);
  return s;
});
