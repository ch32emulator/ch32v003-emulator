<script setup lang="ts">
// A value source of a generic I2C / SPI device (M13). While the field is being edited it keeps its own draft: the board view is
// re-rendered with every publication of the pins (≈ 30 per second) and must not overwrite what is being typed (Q-014). The value is sent
// with Enter or when the field is left; Escape drops the draft.
import { ref } from 'vue';

const props = defineProps<{ name: string; value: number }>();
const emit = defineEmits<{ apply: [value: number] }>();
const editing = ref(false);
const draft = ref('');

function begin(): void {
  editing.value = true;
  draft.value = String(props.value);
}

function apply(): void {
  if (!editing.value) return;
  editing.value = false;
  const v = Number(draft.value);
  if (draft.value.trim() !== '' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff && v !== props.value) emit('apply', v);
}

function cancel(ev: KeyboardEvent): void {
  editing.value = false;
  (ev.target as HTMLInputElement).blur();
}
</script>

<template>
  <label class="small value">
    {{ name }}
    <input
      type="number"
      min="0"
      step="1"
      :value="editing ? draft : value"
      :data-testid="`device-value-${name}`"
      :data-editing="editing ? '1' : '0'"
      @focus="begin"
      @input="draft = ($event.target as HTMLInputElement).value"
      @keydown.enter="($event.target as HTMLInputElement).blur()"
      @keydown.escape="cancel"
      @blur="apply"
    />
  </label>
</template>

<style scoped>
.small { font-size: 11px; }
.value input { width: 80px; }
</style>
