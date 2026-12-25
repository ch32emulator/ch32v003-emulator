<script setup lang="ts">
// The list of parts of the board editor: the chips that are offered (the one rule of `shared/measured.ts`) and every component of the catalog.
import { computed, ref } from 'vue';
import { COMPONENT_CATALOG, COMPONENT_GROUPS, partNames, partOf } from '@ch32v003/core';
import { chipShape, componentShape } from '../../../../editor/geometry';
import type { Shape } from '../../../../editor/geometry';
import { editorText as T } from '../../../../shared/editorText';
import { isMeasuredPart, offeredParts } from '../../../../shared/measured';
import { measuredText } from '../../lib/strings';
import { STEP } from '../../lib/editorView';
import { useSettingsStore } from '../../stores/settings';
import type { NewPart } from '../../stores/editor';
import PartSymbol from './PartSymbol.vue';

const emit = defineEmits<{ add: [what: NewPart] }>();
const settings = useSettingsStore();
const search = ref('');

interface Entry {
  readonly key: string;
  readonly what: NewPart;
  readonly name: string;
  readonly detail: string;
  readonly title: string;
  readonly shape: Shape;
}
const chips = computed(() =>
  offeredParts(partNames(), settings.showUnmeasured, null).map((name): Entry => {
    const part = partOf(name);
    return { key: name, what: { part: name }, name: isMeasuredPart(name) ? name : measuredText.option(name), detail: part.package.name, title: T.chipDescription(name, part.package.name), shape: chipShape(part) };
  }),
);
const components = COMPONENT_CATALOG.map((d) => ({ group: d.group, entry: { key: d.type, what: { type: d.type }, name: d.name, detail: '', title: d.description, shape: componentShape(d) } satisfies Entry }));
const groups = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/).filter((w) => w !== '');
  const fits = (e: Entry, group: string): boolean => words.every((w) => `${e.name} ${e.detail} ${e.key} ${e.title} ${group}`.toLowerCase().includes(w));
  return [
    { id: 'chips', name: T.chips, list: chips.value },
    ...COMPONENT_GROUPS.map((g) => ({ id: g.id as string, name: g.name as string, list: components.filter((c) => c.group === g.id).map((c): Entry => c.entry) })),
  ]
    .map((g) => ({ ...g, list: g.list.filter((e) => fits(e, g.name)) }))
    .filter((g) => g.list.length > 0);
});

function onDragStart(e: DragEvent, what: NewPart): void {
  e.dataTransfer?.setData('text/plain', JSON.stringify(what));
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
}
const frame = (s: Shape): string => `${-STEP} ${-STEP} ${(s.w + 2) * STEP} ${(s.h + 2) * STEP}`;
</script>

<template>
  <aside class="parts" data-tour="editor-parts" data-testid="editor-parts">
    <input v-model="search" type="text" class="search" :placeholder="T.search" :aria-label="T.search" data-testid="editor-search" />
    <p class="muted small">{{ T.partsHint }}</p>
    <section v-for="g in groups" :key="g.id" :data-group="g.id">
      <h3>{{ g.name }}</h3>
      <button v-for="e in g.list" :key="e.key" type="button" class="entry" draggable="true" :title="e.title" :data-part-type="e.key" data-tour="editor-part" :data-tour-id="e.key" @click="emit('add', e.what)" @dragstart="onDragStart($event, e.what)">
        <svg class="thumb" :viewBox="frame(e.shape)" aria-hidden="true"><PartSymbol :shape="e.shape" /></svg>
        <span>{{ e.name }}<span v-if="e.detail" class="muted small detail">{{ e.detail }}</span></span>
      </button>
    </section>
    <p v-if="groups.length === 0" class="muted">{{ T.nothingFound }}</p>
  </aside>
</template>

<style scoped>
.parts { overflow-y: auto; padding: 8px; border-right: 1px solid var(--border); background: var(--bg); }
.search { width: 100%; }
h3 { margin: 8px 0 2px; font-size: 12px; color: var(--muted); font-weight: 600; }
p { margin: 4px 0; }
.small { font-size: 11px; }
.entry { display: flex; align-items: center; gap: 8px; width: 100%; padding: 3px 4px; background: transparent; color: var(--fg); border: 1px solid transparent; text-align: left; cursor: grab; }
.entry:hover, .entry:focus-visible { border-color: var(--border); background: var(--card); }
.detail { margin-left: 5px; }
.thumb { width: 34px; height: 24px; flex: none; pointer-events: none; }
</style>
