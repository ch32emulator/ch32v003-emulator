<script setup lang="ts">
// One parameter of a component, by its description in the catalog. A wrong value is marked at the field and does not get into the board.
import { computed, ref, watch } from 'vue';
import type { ParamDesc } from '@ch32v003/core';
import { readParam, showParam } from '../../../../editor/values';
import { editorText as T } from '../../../../shared/editorText';
import { ohmsText } from '../../lib/strings';

const props = defineProps<{ param: ParamDesc; value: unknown; disabled?: boolean; note?: string }>();
const emit = defineEmits<{ change: [value: unknown] }>();
const text = ref('');
const problem = ref<string | null>(null);
const shown = computed(() => showParam(props.param, props.value));
watch(shown, (v) => ((text.value = v), (problem.value = null)), { immediate: true });

const fallback = computed(() => {
  const d = 'default' in props.param ? props.param.default : undefined;
  if (d === undefined) return T.notSet;
  const p = props.param;
  return T.defaultValue('unit' in p && p.unit === 'Ω' ? ohmsText(Number(d)) : `${showParam(p, d)}${'unit' in p && p.unit !== undefined ? ` ${p.unit}` : ''}`);
});
const options = computed(() => (props.param.kind === 'choice' || props.param.kind === 'numberChoice' ? props.param.choices.map((c) => showParam(props.param, c)) : null));

/** While typing only the mark changes; the value goes to the board when the field is left or Enter is pressed. */
const check = (): void => {
  const r = readParam(props.param, text.value);
  problem.value = 'problem' in r ? r.problem : props.param.kind === 'color' && r.value !== undefined && !CSS.supports('color', String(r.value)) ? 'must be a colour' : null;
};
function commit(): void {
  check();
  const r = readParam(props.param, text.value);
  if (problem.value === null && 'value' in r && text.value !== shown.value) emit('change', r.value);
}
</script>

<template>
  <label class="field" :class="{ wrong: problem !== null }" :title="param.hint" :data-param="param.name">
    <span class="muted">{{ param.title }}<template v-if="'unit' in param && param.unit"> ({{ param.unit }})</template></span>
    <input v-if="param.kind === 'boolean'" type="checkbox" :checked="value === undefined ? param.default : value === true" :disabled="disabled" @change="emit('change', ($event.target as HTMLInputElement).checked)" />
    <select v-else-if="options" v-model="text" :disabled="disabled" @change="commit">
      <option value="">{{ disabled && note ? note : fallback }}</option>
      <option v-for="o in options" :key="o" :value="o">{{ o }}</option>
    </select>
    <textarea v-else-if="param.kind === 'data'" v-model="text" rows="4" spellcheck="false" :placeholder="fallback" @input="check" @change="commit" />
    <span v-else class="row line">
      <input v-model="text" type="text" spellcheck="false" :placeholder="fallback" :disabled="disabled" @input="check" @change="commit" @keydown.enter="commit" />
      <span v-if="param.kind === 'color'" class="swatch" :style="{ background: text || param.default }" />
    </span>
    <span v-if="problem" class="problem" data-testid="field-problem">{{ problem }}</span>
  </label>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: 2px; }
.field input[type='checkbox'] { align-self: flex-start; }
.line { flex-wrap: nowrap; }
.line input { flex: 1; min-width: 0; }
textarea { font-family: var(--mono); font-size: 11px; color: inherit; background: var(--card); border: 1px solid var(--border); border-radius: 5px; resize: vertical; }
.wrong input, .wrong textarea { border-color: var(--bad); }
.problem { color: var(--bad); font-size: 11px; }
.swatch { width: 18px; height: 18px; border: 1px solid var(--border); border-radius: 50%; flex: none; }
</style>
