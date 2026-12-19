// Times of the command line: `1500ns`, `20us`, `50ms`, `2s`, `3m` (minutes; `emu calibrate --timeout`; a bare number is milliseconds) → whole nanoseconds.

const UNITS: Readonly<Record<string, number>> = { ns: 1, us: 1e3, µs: 1e3, ms: 1e6, s: 1e9, m: 60e9 };

export function parseDuration(text: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ns|us|µs|ms|s|m)?\s*$/.exec(text);
  if (!m) throw new Error(`"${text}" is not a time (examples: 1500ns, 20us, 50ms, 2s, 3m)`);
  const ns = Math.round(Number(m[1]) * UNITS[m[2] ?? 'ms']!);
  if (!Number.isSafeInteger(ns)) throw new Error(`time "${text}" is out of range`);
  return ns;
}

export function formatDuration(ns: number): string {
  if (ns >= 1e9 && ns % 1e6 === 0) return `${ns / 1e9}s`;
  if (ns >= 1e6 && ns % 1e3 === 0) return `${ns / 1e6}ms`;
  if (ns >= 1e3 && ns % 1 === 0 && ns % 1e3 === 0) return `${ns / 1e3}us`;
  return `${ns}ns`;
}
