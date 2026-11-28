<script setup lang="ts">
import { computed, ref } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const emu = useEmuStore();
const chips = useChipsStore();
const fileInput = ref<HTMLInputElement | null>(null);
const boardInput = ref<HTMLInputElement | null>(null);

const windowHasHost = window.emuHost !== undefined;
const running = computed(() => emu.board?.running === true);
const stateText = computed(() => {
  const b = emu.board;
  if (!b) return '–';
  if (b.running) return 'running';
  if (b.stopped === 'held' || b.holds.length > 0) return `stopped, waiting for ${emu.waitingFor.join(', ')}`;
  if (b.stopped) return `stopped (${b.stopped})`;
  return 'paused';
});

function onBoardFile(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || !window.emuHost) return;
  emu.loadBoard(window.emuHost.pathForFile(file));
  input.value = '';
}

async function onFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  const chip = chips.current;
  if (!file || !chip) return;
  emu.loadElf(chip.chipId, await file.arrayBuffer(), file.name);
  input.value = '';
}
</script>

<template>
  <header class="bar card">
    <div class="row">
      <strong>CH32V003 emulator</strong>
      <span class="badge" data-testid="profile" title="Profile (ZADANI.md §6.8)">profile: {{ emu.board?.profile ?? '–' }}</span>
      <span class="badge" data-testid="seed" title="Board seed">seed: {{ emu.board?.seed ?? '–' }}</span>
      <span class="badge" data-testid="scheduler" title="Scheduler of the board: the result is the same, lockstep is the slow reference (docs/CAUSAL.md)">
        scheduler:
        <select :value="emu.board?.scheduler ?? 'causal'" :disabled="!emu.connected" data-testid="scheduler-select" @change="emu.setScheduler(($event.target as HTMLSelectElement).value === 'lockstep' ? 'lockstep' : 'causal')">
          <option value="causal">causal</option>
          <option value="lockstep">lockstep</option>
        </select>
      </span>
      <label class="badge" data-testid="stop-all" title="Mode of the GDB servers: the stop of one chip sends a stop reply to every waiting session (docs/GDB.md, A-014)">
        <input type="checkbox" :checked="emu.board?.stopAll === true" :disabled="!emu.connected" @change="emu.setStopAll(($event.target as HTMLInputElement).checked)" /> stop all GDB sessions
      </label>
      <span class="muted">{{ emu.status }}</span>
    </div>
    <details v-if="emu.board?.drawn?.length" class="drawn" data-testid="drawn">
      <summary class="muted">values drawn by the variation mode ({{ emu.board.drawn.length }})</summary>
      <div v-for="line in emu.board.drawn" :key="line" class="mono small">{{ line }}</div>
    </details>
    <div class="row">
      <button type="button" :disabled="!emu.connected || running" data-testid="run" @click="emu.run()">Run</button>
      <button type="button" :disabled="!emu.connected || !running" data-testid="pause" @click="emu.pause()">Pause</button>
      <button type="button" class="secondary" :disabled="!emu.connected" title="Reset the board (SRAM survives)" @click="emu.reset(false)">Reset</button>
      <button type="button" class="secondary" :disabled="!emu.connected" title="Power cycle: SRAM and registers get the start-up pattern" @click="emu.reset(true)">Cold start</button>
      <select :disabled="!emu.connected" title="Speed" @change="emu.setSpeed(($event.target as HTMLSelectElement).value === 'max' ? 'max' : 'realtime')">
        <option value="realtime">real time</option>
        <option value="max">max speed</option>
      </select>
      <button type="button" class="secondary" :disabled="!emu.connected || !chips.current" @click="fileInput?.click()">Open ELF…</button>
      <input ref="fileInput" type="file" accept=".elf,application/x-elf" hidden data-testid="elf-input" @change="onFile" />
      <button type="button" class="secondary" :disabled="!emu.connected || !boardInput || !windowHasHost" title="Open a board.json (chips, components, nets)" @click="boardInput?.click()">Open board…</button>
      <input ref="boardInput" type="file" accept=".json,application/json" hidden data-testid="board-input" @change="onBoardFile" />
    </div>
    <div class="row mono">
      <span data-testid="board">{{ stateText }}</span>
      <span class="muted">board time</span>
      <span data-testid="boardtime">{{ emu.board ? (emu.board.timeNs / 1e6).toFixed(3) + ' ms' : '–' }}</span>
      <span class="muted">emulated / real</span>
      <span data-testid="ratio">{{ emu.board ? emu.board.ratio.toFixed(2) + '×' : '–' }}</span>
    </div>
    <div v-if="emu.lastError" class="row" style="color: var(--bad)">{{ emu.lastError }}</div>
  </header>
</template>

<style scoped>
.bar { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; }
</style>
