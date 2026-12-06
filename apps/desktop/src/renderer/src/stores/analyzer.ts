import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import type { WaveformInfo } from '@ch32v003/core';
import { useEmuStore } from './emu';
import { useChipsStore } from './chips';

/**
 * State of the logic analyzer (ZADANI.md §12): the selected nets of ALL chips, the window on the common time axis of the board, the cursor
 * (the stop of the board by default) and the waveforms up to the confirmed time (§6.5). The data come from the utility process.
 */
export const useAnalyzerStore = defineStore('analyzer', () => {
  const emu = useEmuStore();
  const chips = useChipsStore();
  /** Names of the selected nets. */
  const selected = ref<string[]>([]);
  /** Length of the window in ns; it ends at the confirmed time of the board (or at the cursor). */
  const windowNs = ref(2_000_000);
  /** End of the window (board time in ns), or null: the window ends at the confirmed time of the board. */
  const endNs = ref<number | null>(null);
  /** Cursor (board time in ns), or null: it follows the stop of the board. */
  const cursorNs = ref<number | null>(null);
  const waves = shallowRef<readonly WaveformInfo[]>([]);
  const range = ref<{ fromNs: number; toNs: number; confirmedNs: number }>({ fromNs: 0, toNs: 0, confirmedNs: 0 });
  const uartNet = ref<string | null>(null);
  const uartBaud = ref(115200);
  let generation = 0;

  const allNets = computed(() => chips.nets);
  /** The cursor shown: the chosen one, else the time of the stop of the board. */
  const cursor = computed(() => cursorNs.value ?? (emu.board && !emu.board.running ? emu.board.timeNs : null));

  // another board has other nets: a selected net that is gone is dropped
  watch(
    () => chips.nets,
    (nets) => {
      const names = new Set(nets.map((n) => n.name));
      if (selected.value.some((n) => !names.has(n))) selected.value = selected.value.filter((n) => names.has(n));
      if (uartNet.value !== null && !names.has(uartNet.value)) uartNet.value = null;
    },
  );

  function toggle(name: string): void {
    selected.value = selected.value.includes(name) ? selected.value.filter((n) => n !== name) : [...selected.value, name];
  }

  /** Fetch the waveforms of the window that ends at `endNs` (default: the confirmed time of the board). */
  async function refresh(end?: number): Promise<void> {
    const gen = ++generation;
    if (selected.value.length === 0) {
      waves.value = [];
      return;
    }
    const to = end ?? endNs.value ?? emu.board?.timeNs ?? 0;
    const r = await emu.readWaveforms(selected.value, Math.max(0, to - windowNs.value), to);
    if (gen !== generation) return; // a newer request has been made
    waves.value = r.nets;
    range.value = { fromNs: r.fromNs, toNs: r.toNs, confirmedNs: r.confirmedNs };
  }

  return { selected, windowNs, endNs, cursorNs, waves, range, uartNet, uartBaud, allNets, cursor, toggle, refresh };
});
