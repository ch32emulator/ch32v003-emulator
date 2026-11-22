<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();
const line = ref('');
const out = ref<HTMLElement | null>(null);

function text(): string {
  return chips.views.find((v) => v.chipId === props.chipId)?.console ?? '';
}

function send(): void {
  // The firmware reads the console in whole lines of the terminal; a newline ends the typed text.
  emu.consoleInput(props.chipId, line.value + '\n');
  line.value = '';
}

watch(
  () => text().length,
  async () => {
    await nextTick();
    if (out.value) out.value.scrollTop = out.value.scrollHeight;
  },
);
</script>

<template>
  <section class="console card">
    <div class="head row"><strong>Console</strong><button type="button" class="secondary" @click="chips.clearConsole(chipId)">Clear</button></div>
    <pre ref="out" class="mono out" data-testid="console">{{ text().replace(/\0/g, '␀') }}</pre>
    <form class="row input" @submit.prevent="send">
      <input v-model="line" type="text" class="mono grow" placeholder="text to the firmware (handle_debug_input)" data-testid="console-input" />
      <button type="submit" :disabled="!emu.connected">Send</button>
    </form>
  </section>
</template>

<style scoped>
.console { display: flex; flex-direction: column; min-height: 0; }
.head { padding: 6px 10px; justify-content: space-between; border-bottom: 1px solid var(--border); }
.out { flex: 1; min-height: 120px; max-height: 260px; overflow: auto; margin: 0; padding: 8px 10px; white-space: pre-wrap; word-break: break-all; }
.input { padding: 6px 10px; border-top: 1px solid var(--border); }
.grow { flex: 1; }
</style>
