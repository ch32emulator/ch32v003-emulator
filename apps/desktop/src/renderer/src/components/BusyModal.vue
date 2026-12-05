<script setup lang="ts">
// A time jump (step back, continue back, the slider) is a replay of the recording in the utility process and can take seconds. Until it has
// ended the window is blocked by this dialog: a second jump started on top of the first one would confuse where the board stands.
import { onBeforeUnmount, ref, watch } from 'vue';
import { useEmuStore } from '../stores/emu';

const emu = useEmuStore();
const seconds = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

watch(
  () => emu.busy,
  (b) => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    seconds.value = 0;
    if (b !== null) timer = setInterval(() => (seconds.value = (performance.now() - b.since) / 1000), 200);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer);
});
</script>

<template>
  <div v-if="emu.busy" class="backdrop" data-testid="busy-modal" role="dialog" aria-modal="true" aria-labelledby="busy-title">
    <div class="dialog card">
      <div class="spinner" aria-hidden="true" />
      <div>
        <div id="busy-title" class="title">{{ emu.busy.what }}</div>
        <div class="muted small">
          The board is being replayed from the nearest checkpoint ({{ seconds.toFixed(1) }} s). The controls are locked until it has arrived; a
          long recording or a breakpoint that is never hit makes this take longer.
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, 0.45); display: flex; align-items: center; justify-content: center; }
.dialog { display: flex; gap: 16px; align-items: center; padding: 18px 22px; max-width: 460px; box-shadow: 0 8px 30px rgba(0, 0, 0, 0.4); }
.title { font-weight: 600; margin-bottom: 4px; }
.small { font-size: 12px; }
.spinner { flex: none; width: 28px; height: 28px; border-radius: 50%; border: 3px solid var(--border); border-top-color: var(--accent); animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
</style>
