<script setup lang="ts">
// What the page "Parts of a board" shows about a component besides its text: the example (`partExamples.ts`, the same as in the application) with its
// drawing, and its terminals and settings from the catalog of `core`. Nothing of it is written twice, so it cannot get out of step.
import { componentDesc } from '@ch32v003/core';
import type { ParamDesc } from '@ch32v003/core';
import { showParam } from '@desktop/editor/values';
import { PART_EXAMPLES } from '@desktop/lessons/partExamples';
import { ohmsText } from '@desktop/renderer/src/lib/strings';
import BoardPicture from './BoardPicture.vue';

const props = defineProps<{ type: string }>();
const desc = componentDesc(props.type);
const example = PART_EXAMPLES.find((e) => e.type === props.type);
if (desc === undefined || example === undefined) throw new Error(`no component "${props.type}", or no example of it`);

const withUnit = (p: ParamDesc, v: unknown): string => ('unit' in p && p.unit === 'Ω' ? ohmsText(Number(v)) : `${showParam(p, v)}${'unit' in p && p.unit !== undefined ? ` ${p.unit}` : ''}`);
function values(p: ParamDesc): string {
  switch (p.kind) {
    case 'number': return p.name === 'ohms' ? 'any' : `${showParam(p, p.min)} to ${withUnit(p, p.max)}`;
    case 'numberChoice':
    case 'choice': return p.choices.map((c) => showParam(p, c)).join(', ');
    case 'boolean': return 'yes or no';
    case 'color': return 'a CSS colour';
    case 'data': return 'JSON';
  }
}
function fallback(p: ParamDesc): string {
  if (p.kind === 'data') return p.required === true ? 'required' : 'none';
  if (!('default' in p) || p.default === undefined) return 'not set';
  return p.kind === 'boolean' ? (p.default ? 'yes' : 'no') : withUnit(p, p.default);
}
</script>

<template>
  <div class="part-guide" :data-part="type">
    <p>
      <strong>Example.</strong> {{ example.wiring }} {{ example.result }}
      <span class="where">(<em>? Lessons → Examples → One part at a time → {{ desc.name }}</em>)</span>
    </p>
    <BoardPicture :board="example.board" :label="`The example board ${example.board}: ${example.wiring}`" />
    <p>
      <strong>Terminals.</strong> <template v-for="(t, k) in desc.terminals" :key="t.name">{{ k > 0 ? ', ' : '' }}{{ t.title }}<template v-if="t.title.toLowerCase() !== t.name"> (<code>{{ t.name }}</code>)</template></template>
    </p>
    <table v-if="desc.params.length > 0">
      <thead><tr><th>Setting</th><th>In <code>board.json</code></th><th>Values</th><th>Default</th></tr></thead>
      <tbody>
        <tr v-for="p in desc.params" :key="p.name">
          <td>{{ p.title }}<div v-if="p.hint" class="where">{{ p.hint }}</div></td>
          <td><code>{{ p.name }}</code></td>
          <td>{{ values(p) }}</td>
          <td>{{ fallback(p) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.where { color: var(--vp-c-text-2); font-size: 14px; }
</style>
