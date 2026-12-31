// Comparison of two runs of a board (causal vs. lockstep, different slicing): the first difference, not just "not equal".
import type { Board } from '../../src/board/board';
import type { SchedulerState } from '../../src/scheduler/scheduler';

/**
 * `pendingFetch`: a running chip whose instruction waits for its fetch may have the wait in `cycles` or still in `stallStart`, depending on where its slice
 * ended; the start of the instruction (`progressNs`) is the same (docs/CAUSAL.md). The option compares that start.
 */
export function describeBoard(b: Board, pendingFetch = false): Record<string, string> {
  const out: Record<string, string> = {};
  b.nets.nets.forEach((n) => {
    n.drivers.forEach((d) => {
      if ('saveState' in d) out[`net ${d.name}`] = JSON.stringify((d as unknown as { saveState(): unknown }).saveState());
    });
  });
  b.clusters.forEach((k, i) => {
    out[`cluster ${i}`] = JSON.stringify(k.saveState());
  });
  b.chips.forEach((c) => {
    out[`chip ${c.config.chipId} cpu`] = JSON.stringify({ cycles: pendingFetch ? Math.max(c.cpu.cycles, c.cpu.stallStart) : c.cpu.cycles, pc: c.cpu.pc, state: c.cpu.state, regs: Array.from(c.cpu.regs), mepc: c.cpu.mepc, mcause: c.cpu.mcause });
    out[`chip ${c.config.chipId} ram`] = Buffer.from(c.bus.ram8).toString('base64');
    const s = c.saveState();
    out[`chip ${c.config.chipId} peripherals`] = JSON.stringify(s.peripherals, (k, v) => (k === 'histories' ? undefined : v));
    // the insertion counters of the scheduler are internal ordinals: compare the events in their order
    const queue = (q: SchedulerState): number[][] =>
      q.cycle.map((cy, i) => [cy, q.order[i]!, q.kind[i]!, q.target[i]!, q.payload[i]!] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([cy, , k, t, p]) => [cy, k, t, p]);
    // and the clocks that stand in a standby with the events that wait for them
    const { held, ...stopped } = s.stopped as unknown as { held: SchedulerState };
    out[`chip ${c.config.chipId} sched`] = JSON.stringify([queue(s.sched), stopped, queue(held), s.time.at(-1)]);
  });
  return out;
}

/** `null` when the boards are identical, else a message with the first difference. */
export function diffBoards(a: Board, b: Board, pendingFetch = false): string | null {
  const x = describeBoard(a, pendingFetch);
  const y = describeBoard(b, pendingFetch);
  for (const k of Object.keys(x)) {
    if (x[k] !== y[k]) {
      let i = 0;
      const s = x[k]!;
      const t = y[k] ?? '';
      while (i < s.length && s[i] === t[i]) i++;
      return `${k} differs at char ${i}:\n  A ...${s.slice(Math.max(0, i - 80), i + 120)}\n  B ...${t.slice(Math.max(0, i - 80), i + 120)}`;
    }
  }
  return null;
}
