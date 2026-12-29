<script setup lang="ts">
// The drawing of a board: its parts, wires and pins, the content of an SVG (faze/F14-schema-a-web.md, M36). The one drawing for the board editor, the
// Board panel and the pictures of the documentation: whoever uses it adds only what is its own (a selection, the state of a part) through the slots.
import { computed } from 'vue';
import { viewOf } from '../../../editor/document';
import type { EditorDoc } from '../../../editor/document';
import { STEP, drawnParts, linePath, netLabels } from '../lib/editorView';
import PartSymbol from './editor/PartSymbol.vue';

type Classes = Readonly<Record<string, boolean>>;
const props = withDefaults(
  defineProps<{
    doc: EditorDoc;
    /** The program of a chip, under it. */
    programs?: Readonly<Record<string, string | undefined>>;
    /** The names of the nets are drawn. */
    names?: boolean;
    /** `data-tour` of the pins, for a lesson. */
    pinAnchor?: string;
    wireClass?: (index: number) => Classes;
    pinClass?: (key: string) => Classes;
  }>(),
  { programs: () => ({}), pinAnchor: undefined, wireClass: () => ({}), pinClass: undefined },
);

const placed = computed(() => viewOf(props.doc));
const parts = computed(() => drawnParts(props.doc, props.programs));
const labels = computed(() => (props.names ? netLabels(props.doc) : []));
</script>

<template>
  <g v-for="d in parts" :key="d.item.id" class="part" :data-part="d.item.id" :transform="`translate(${d.item.box.x * STEP} ${d.item.box.y * STEP})`">
    <slot name="under" :drawn="d" />
    <slot name="part" :drawn="d"><PartSymbol :shape="d.item.shape" :rotate="d.rotate" :name="d.name" :lines="d.lines" :color="d.color" :marks="d.marks" /></slot>
  </g>
  <path v-for="(p, k) in placed.paths" :key="k" class="wire" :class="wireClass(k)" :data-wire="k" :d="linePath(p)" />
  <circle v-for="(j, name) in doc.junctions" :key="name" class="junction" :cx="j.x * STEP" :cy="j.y * STEP" r="3" />
  <template v-for="d in parts" :key="d.item.id">
    <circle v-for="p in d.item.pins" :key="p.shape.number ?? p.key" class="pin" :class="pinClass?.(p.key)" :cx="p.x * STEP" :cy="p.y * STEP" r="2.6" :data-pin="p.key" :data-tour="p.shape.twin ? undefined : pinAnchor" :data-tour-id="pinAnchor === undefined ? undefined : p.key" />
  </template>
  <text v-for="n in labels" :key="n.id" class="net" :class="{ alone: n.alone }" :x="n.x * STEP" :y="n.y * STEP" :text-anchor="n.anchor">{{ n.id }}</text>
</template>

<style scoped>
.wire { fill: none; stroke: var(--ok); stroke-width: 1.6; stroke-linejoin: round; }
.junction { fill: var(--ok); }
.pin { fill: var(--card); stroke: var(--fg); stroke-width: 1.2; }
.pin.wired { fill: var(--ok); stroke: var(--ok); }
.net { font-family: var(--mono); font-size: 9px; fill: var(--ok); user-select: none; pointer-events: none; }
.net.alone { fill: var(--muted); }
/* the editor */
.wire.hot { stroke: var(--accent); stroke-width: 2.6; }
.wire.sel { stroke: var(--warn); stroke-width: 3; }
.pin.target { stroke: var(--accent); stroke-width: 2; }
.pin.hot { fill: var(--accent); stroke: var(--accent); }
/* the board that runs: its wires say their level only while it stands. What floats or shorts also looks different, not only by the colour */
.wire.high { stroke-width: 2.4; }
.wire.low { stroke: var(--accent); }
.wire.floating { stroke: var(--muted); stroke-dasharray: 4 3; }
.wire.short { stroke: var(--bad); stroke-width: 3.4; stroke-dasharray: 9 2; }
.wire.neutral { stroke: var(--muted); }
</style>
