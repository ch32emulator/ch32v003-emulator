<script setup lang="ts">
// A serial monitor of the board (faze/F16-arduino.md, M42): the text the chip sends on its serial line, a line to answer, the speed. What it receives and sends is
// done by the component in the emulator (`components/serial.ts`), so it is part of the recording; this is only its picture.
import { computed, ref } from 'vue';
import { SERIAL_BAUDS } from '@ch32v003/core';
import type { ComponentInfo } from '@ch32v003/core';
import PanelToggle from './PanelToggle.vue';
import { usePanelChoice, usePanelOpen } from '../lib/panel';
import { serialText as T } from '../lib/strings';
import { SHOW_CHARS, useTextTail } from '../lib/textTail';
import { useChipsStore } from '../stores/chips';
import { useEmuStore } from '../stores/emu';

const props = defineProps<{ monitor: ComponentInfo }>();
const emu = useEmuStore();
const chips = useChipsStore();
const { id } = props.monitor;
const open = usePanelOpen('serial', id);
const showAll = usePanelChoice(id, 'showAll', false);
const lineEnd = usePanelChoice(id, 'lineEnd', 'lf');
const times = usePanelChoice(id, 'times', false);
/** More of the text than is shown, so that the tail begins with a whole line; all of it is as much as the store keeps. */
const text = (): string => {
  const plain = chips.serial[id] ?? '';
  return times.value ? chips.timedSerial(id, showAll.value ? Infinity : 2 * SHOW_CHARS) : plain;
};
const { attach, shown, hidden } = useTextTail(text, showAll);

const num = (key: string): number => Number(props.monitor.props[key] ?? 0);
const baud = computed(() => num('baud'));
const bauds = computed(() => [...new Set<number>([...SERIAL_BAUDS, baud.value])].sort((a, b) => a - b));
const waiting = computed(() => num('waiting'));
const canSend = computed(() => props.monitor.props['canSend'] === true);
const wrongSpeed = computed(() => props.monitor.props['speedFits'] === false);

const ENDS = { none: '', lf: '\n', cr: '\r', crlf: '\r\n' } as const;
const line = ref('');
function send(): void {
  const t = line.value + ENDS[lineEnd.value];
  if (t !== '') emu.serialInput(id, t);
  line.value = '';
}
</script>

<template>
  <section class="serial card" data-tour="serial-monitor" :data-tour-id="id" data-testid="serial-panel" :data-monitor="id">
    <PanelToggle id="serial" :chip-id="id" label="the serial monitor" />
    <div class="head row">
      <span><strong>{{ T.title }}</strong> <span class="badge">{{ id }}</span></span>
      <span v-if="hidden" class="muted small">older output hidden</span>
      <label class="muted small" :title="T.baudTitle">
        <select :value="baud" :aria-label="T.baud" data-tour="serial-baud" data-testid="serial-baud" @change="emu.setDeviceValue(id, 'baud', Number(($event.target as HTMLSelectElement).value))">
          <option v-for="b in bauds" :key="b" :value="b">{{ b }} Bd</option>
        </select>
      </label>
      <label class="muted small" :title="T.timesTitle"><input v-model="times" type="checkbox" data-testid="serial-times" /> {{ T.times }}</label>
      <label class="muted small"><input v-model="showAll" type="checkbox" /> show all</label>
      <button type="button" class="secondary" data-testid="serial-clear" @click="chips.clearConsole(id)">Clear</button>
    </div>
    <template v-if="open">
      <div v-if="wrongSpeed" class="note warn" data-testid="serial-wrong-speed">{{ T.wrongSpeed(baud) }}</div>
      <pre :ref="attach" class="mono out" data-testid="serial-text">{{ shown }}</pre>
      <form v-if="canSend" class="row input" @submit.prevent="send">
        <input v-model="line" type="text" class="mono grow" :placeholder="T.placeholder" data-tour="serial-input" data-testid="serial-input" />
        <select v-model="lineEnd" :title="T.lineEndTitle" :aria-label="T.lineEnd" data-testid="serial-line-end">
          <option v-for="(name, key) in T.lineEnds" :key="key" :value="key">{{ name }}</option>
        </select>
        <button type="submit" :disabled="!emu.connected" data-testid="serial-send">Send</button>
        <span v-if="waiting > 0" class="muted small" data-testid="serial-waiting">{{ T.waiting(waiting) }}</span>
      </form>
      <div v-else class="note muted" data-testid="serial-listens">{{ T.listensOnly }}</div>
    </template>
  </section>
</template>

<style scoped>
.serial { display: flex; flex-direction: column; min-height: 0; }
.head { padding: 6px 10px; justify-content: space-between; border-bottom: 1px solid var(--border); }
.head select { padding: 2px 4px; font-size: 12px; }
.out { flex: 1; min-height: 120px; max-height: 260px; overflow: auto; contain: content; margin: 0; padding: 8px 10px; white-space: pre-wrap; word-break: break-all; }
.input { padding: 6px 10px; border-top: 1px solid var(--border); }
.note { padding: 6px 10px; border-top: 1px solid var(--border); font-size: 12px; }
.note.warn { border-top: none; border-bottom: 1px solid var(--border); color: var(--bad); }
.grow { flex: 1; }
</style>
