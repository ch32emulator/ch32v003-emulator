<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelChoice, usePanelOpen } from '../lib/panel';
// Console of a chip: what its program prints through the debug line, and a line to type (`lib/textTail.ts` keeps a long output from slowing the window down).
import { computed, ref } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { serialText } from '../lib/strings';
import { useTextTail } from '../lib/textTail';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();
const line = ref('');
const showAll = usePanelChoice(props.chipId, 'showAll', false);
const { attach, shown, hidden } = useTextTail(() => chips.views.find((v) => v.chipId === props.chipId)?.console ?? '', showAll);

function send(): void {
  // The firmware reads the console in whole lines of the terminal; a newline ends the typed text.
  emu.consoleInput(props.chipId, line.value + '\n');
  line.value = '';
}

const open = usePanelOpen('console', props.chipId);

/** Without a serial monitor its panel is not there: it is added here (M42, R4), and offered when the program sends something nobody reads. */
const noMonitor = computed(() => chips.monitorsOf(props.chipId).length === 0);
const unread = computed(() => (noMonitor.value ? (chips.views.find((v) => v.chipId === props.chipId)?.state?.unreadSerial ?? null) : null));
const addMonitor = (): void => emu.addSerialMonitor(props.chipId, unread.value ?? undefined);
</script>

<template>
  <section class="console card" data-tour="console">
    <PanelToggle id="console" :chip-id="chipId" label="the console" />
    <div class="head row">
      <span><strong>Console</strong> <ChipBadge :chip-id="chipId" /></span>
      <span v-if="hidden" class="muted small" data-testid="console-trimmed" title="Only the last lines are shown (a long output slows the UI down)">older output hidden</span>
      <label class="muted small"><input v-model="showAll" type="checkbox" data-testid="console-all" /> show all</label>
      <button v-if="noMonitor && !unread" type="button" class="secondary" data-tour="add-serial" data-testid="add-serial" :disabled="!emu.connected" :title="serialText.addTitle(chipId)" @click="addMonitor">{{ serialText.add }}</button>
      <button type="button" class="secondary" @click="chips.clearConsole(chipId)">Clear</button>
    </div>
    <div v-if="unread" class="offer row" data-testid="serial-offer">
      <span class="grow">{{ serialText.offer(chipId, unread.tx) }}</span>
      <button type="button" data-tour="add-serial" data-testid="add-serial" :disabled="!emu.connected" :title="serialText.addTitle(chipId)" @click="addMonitor">{{ serialText.add }}</button>
    </div>
    <pre v-show="open" :ref="attach" class="mono out" data-testid="console">{{ shown }}</pre>
    <form v-show="open" class="row input" @submit.prevent="send">
      <input v-model="line" type="text" class="mono grow" placeholder="text to the firmware (handle_debug_input)" data-tour="console-input" data-testid="console-input" />
      <button type="submit" :disabled="!emu.connected">Send</button>
    </form>
  </section>
</template>

<style scoped>
.console { display: flex; flex-direction: column; min-height: 0; }
.head { padding: 6px 10px; justify-content: space-between; border-bottom: 1px solid var(--border); }
.out { flex: 1; min-height: 120px; max-height: 260px; overflow: auto; contain: content; margin: 0; padding: 8px 10px; white-space: pre-wrap; word-break: break-all; }
.input { padding: 6px 10px; border-top: 1px solid var(--border); }
.grow { flex: 1; }
.offer { padding: 6px 10px; border-bottom: 1px solid var(--border); }
</style>
