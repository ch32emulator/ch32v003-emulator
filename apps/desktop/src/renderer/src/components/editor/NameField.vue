<script setup lang="ts">
// A name (of a part, a net, the board): checked while it is typed, given to the board when the field is left or Enter is pressed.
import { ref, watch } from 'vue';

const props = defineProps<{ label: string; value: string; check: (text: string) => string | null; placeholder?: string; hint?: string; testid: string }>();
const emit = defineEmits<{ change: [text: string] }>();
const text = ref('');
const problem = ref<string | null>(null);
watch(() => props.value, (v) => ((text.value = v), (problem.value = null)), { immediate: true });
const look = (): void => void (problem.value = props.check(text.value.trim()));
function commit(): void {
  look();
  const t = text.value.trim();
  if (problem.value === null && t !== props.value) emit('change', t);
}
</script>

<template>
  <label class="field" :class="{ wrong: problem !== null }" :title="hint">
    <span class="muted">{{ label }}</span>
    <input v-model="text" type="text" spellcheck="false" :placeholder="placeholder" :data-testid="testid" @input="look" @change="commit" @keydown.enter="commit" />
    <span v-if="problem" class="problem" data-testid="field-problem">{{ problem }}</span>
  </label>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 2px; }
.field input { width: 100%; }
.wrong input { border-color: var(--bad); }
.problem { color: var(--bad); font-size: 11px; }
</style>
