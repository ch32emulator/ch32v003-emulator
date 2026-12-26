<script setup lang="ts">
// What the check of the wiring finds in the drawing, and what the running board says about it (M31). A click shows the place on the board. It is never in
// the way of saving.
import { ref } from 'vue';
import { ERC_RULES } from '@ch32v003/core';
import { useEditorStore } from '../../stores/editor';
import type { Problem } from '../../stores/editor';
import { editorText as T } from '../../../../shared/editorText';
import { partText } from '../../lib/strings';

const emit = defineEmits<{ show: [refs: readonly string[]] }>();
const editor = useEditorStore();
const open = ref(true);
const title = (p: Problem): string => {
  const r = ERC_RULES.find((x) => x.id === p.id);
  return p.id === 'short' ? T.problemError : r === undefined ? p.id : partText.erc(r.title, r.ref);
};
function choose(p: Problem): void {
  editor.shownProblem = p.key;
  if (p.refs.length > 0) emit('show', p.refs);
}
</script>

<template>
  <section class="problems" data-tour="editor-problems" data-testid="editor-problems">
    <button type="button" class="head" :aria-expanded="open" @click="open = !open">
      <span class="arrow">{{ open ? '▾' : '▸' }}</span> {{ T.problems(editor.problems.length) }}
    </button>
    <ul v-if="open && editor.problems.length > 0">
      <li v-for="p in editor.problems" :key="p.key">
        <button type="button" class="problem" :class="{ bad: p.severity === 'error', on: editor.shownProblem === p.key }" :data-problem="p.id" @click="choose(p)">
          <span class="id" :title="title(p)">{{ p.id === 'short' ? T.problemErrorShort : p.id }}</span>
          <span v-if="p.running" class="muted">{{ T.problemRunning }}</span>
          <span>{{ p.message }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.problems { grid-column: 1 / -1; border-top: 1px solid var(--border); background: var(--bg); }
.head { width: 100%; text-align: left; background: transparent; color: var(--fg); padding: 3px 10px; font-weight: 600; border-radius: 0; }
.arrow { color: var(--muted); }
ul { list-style: none; margin: 0; padding: 0 6px 4px; max-height: 110px; overflow-y: auto; }
.problem { display: flex; gap: 10px; width: 100%; text-align: left; background: transparent; color: var(--fg); padding: 1px 4px; }
.problem:hover, .problem.on { background: var(--card); }
.problem.on { outline: 1px solid var(--border); }
.id { color: var(--warn); font-family: var(--mono); font-size: 12px; white-space: nowrap; text-decoration: underline dotted; text-underline-offset: 3px; }
.bad .id { color: var(--bad); }
</style>
