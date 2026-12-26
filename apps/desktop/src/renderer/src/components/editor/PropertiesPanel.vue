<script setup lang="ts">
// Properties of what is selected in the board editor: a chip (package, program), a component (parameters of the catalog), a wire (its net), or the board.
import { computed, ref } from 'vue';
import { CHIPS, DEFAULT_PART, componentDesc, partNames, partOf } from '@ch32v003/core';
import { useEditorStore } from '../../stores/editor';
import { useSettingsStore } from '../../stores/settings';
import { chipOf, componentOf, keyOf, netAt, wireGroups } from '../../../../editor/document';
import { idProblem, netNameProblem } from '../../../../editor/edits';
import type { AlignTo } from '../../../../editor/groups';
import { editorText as T } from '../../../../shared/editorText';
import { isMeasuredPart, offeredParts } from '../../../../shared/measured';
import { openHelp, partHelp } from '../../lib/help';
import { measuredText } from '../../lib/strings';
import NameField from './NameField.vue';
import ParamField from './ParamField.vue';

const editor = useEditorStore();
const settings = useSettingsStore();
/** One part or one wire has properties; of more of them only what can be done with a group. */
const single = computed(() => editor.count === 1);
const id = computed(() => (single.value ? (editor.selection.parts[0] ?? null) : null));
const chip = computed(() => (id.value === null ? undefined : chipOf(editor.doc, id.value)));
const component = computed(() => (id.value === null ? undefined : componentOf(editor.doc, id.value)));
const desc = computed(() => (component.value === undefined ? undefined : componentDesc(component.value.type)));

/** The parts offered for a chip, by the family of the chip: the package is chosen with the part. */
const families = computed(() => {
  const offered = new Set(offeredParts(partNames(), settings.showUnmeasured, chip.value?.part ?? DEFAULT_PART));
  return CHIPS.map((c) => ({ name: c.family, parts: [...c.parts.keys()].filter((p) => offered.has(p)).map((p) => ({ name: p, label: `${partOf(p).package.name} (${isMeasuredPart(p) ? p : measuredText.option(p)})` })) })).filter((f) => f.parts.length > 0);
});
const image = computed(() => (chip.value === undefined ? null : editor.imageOf(chip.value.id)));
const elfInput = ref<HTMLInputElement | null>(null);
function onElf(e: Event): void {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (f && chip.value) void editor.openElf(chip.value.id, f);
  input.value = '';
}

/** The net of the selected wire. */
const wireNet = computed(() => {
  const wire = editor.selection.wires[0];
  if (!single.value || wire === undefined) return undefined;
  const key = wireGroups(editor.doc).find((g) => g.wires.includes(wire))?.keys[0];
  return key === undefined ? undefined : netAt(editor.doc, key);
});
/** The nets at the pins of the selected part. */
const partNets = computed(() => {
  if (id.value === null) return [];
  const own = id.value;
  return editor.doc.nets.flatMap((n) => {
    const pins = n.pins.filter((p) => p.startsWith(`${own}.`)).map((p) => p.slice(own.length + 1));
    return pins.length === 0 ? [] : [{ id: n.id, pins, others: n.pins.filter((p) => !p.startsWith(`${own}.`)) }];
  });
});
const isWired = (terminal: string): boolean => id.value !== null && netAt(editor.doc, keyOf(editor.doc, `${id.value}.${terminal}`) ?? '') !== undefined;
const ALIGN = Object.keys(T.align) as AlignTo[];
const checkId = (text: string): string | null => idProblem(editor.doc, text, id.value ?? '');
const checkNet = (current: string) => (text: string): string | null => netNameProblem(editor.doc, text, current);
</script>

<template>
  <aside class="props" data-tour="editor-properties" data-testid="editor-properties">
    <template v-if="chip">
      <h3>{{ partOf(chip.part ?? DEFAULT_PART).chip.family }}</h3>
      <button type="button" class="secondary" data-testid="editor-part-help" @click="openHelp(partHelp('chip'))">{{ T.partHelp }}</button>
      <NameField :key="`id-${chip.id}`" :label="T.name" :value="chip.id" :check="checkId" testid="editor-name" @change="editor.rename(chip.id, $event)" />
      <label class="field">
        <span class="muted">{{ T.package }}</span>
        <select :value="chip.part ?? DEFAULT_PART" data-testid="editor-package" data-tour="editor-package" @change="editor.choosePart(chip.id, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = chip.part ?? DEFAULT_PART">
          <optgroup v-for="f in families" :key="f.name" :label="f.name"><option v-for="p in f.parts" :key="p.name" :value="p.name">{{ p.label }}</option></optgroup>
        </select>
      </label>
      <div class="field">
        <span class="muted">{{ T.program }}</span>
        <span class="mono" data-testid="editor-program">{{ image === null ? T.noProgram : image.bytes === null ? T.programMissing(image.name) : image.name }}</span>
        <button type="button" class="secondary" :title="T.openElfTitle(chip.id)" data-testid="editor-open-elf" data-tour="editor-open-elf" @click="elfInput?.click()">{{ T.openElf }}</button>
        <input ref="elfInput" type="file" accept=".elf,application/x-elf" hidden data-testid="editor-elf-input" @change="onElf" />
      </div>
    </template>
    <template v-else-if="component && desc">
      <h3>{{ desc.name }}</h3>
      <p class="muted small">{{ desc.description }}</p>
      <button type="button" class="secondary" data-testid="editor-part-help" @click="openHelp(partHelp(desc.type))">{{ T.partHelp }}</button>
      <NameField :key="`id-${component.id}`" :label="T.name" :value="component.id" :check="checkId" testid="editor-name" @change="editor.rename(component.id, $event)" />
      <ParamField
        v-for="p in desc.params"
        :key="`${component.id}.${p.name}`"
        :param="p"
        :value="component[p.name]"
        :disabled="p.unlessWired !== undefined && isWired(p.unlessWired)"
        :note="T.asWired"
        @change="editor.param(component.id, p.name, p.title, $event)"
      />
    </template>
    <template v-else-if="wireNet">
      <h3>{{ T.wire }}</h3>
      <NameField :key="`net-${wireNet.id}`" :label="T.net" :value="wireNet.id" :check="checkNet(wireNet.id)" :hint="T.netHint" testid="editor-net-name" @change="editor.nameNet(wireNet.id, $event)" />
      <div class="field"><span class="muted">{{ T.netPins }}</span><span v-for="p in wireNet.pins" :key="p" class="mono">{{ p }}</span></div>
    </template>
    <template v-else-if="editor.count > 1">
      <h3 data-testid="editor-selected">{{ T.selected(editor.selection.parts.length, editor.selection.wires.length) }}</h3>
      <div v-if="editor.selection.parts.length > 1" class="field">
        <span class="muted">{{ T.alignTitle }}</span>
        <div class="align"><button v-for="a in ALIGN" :key="a" type="button" class="secondary" :data-align="a" @click="editor.align(a)">{{ T.align[a] }}</button></div>
        <div class="align" :title="T.spreadTitle">
          <button type="button" class="secondary" :disabled="editor.selection.parts.length < 3" data-testid="editor-spread-x" @click="editor.spread('x')">{{ T.spreadX }}</button>
          <button type="button" class="secondary" :disabled="editor.selection.parts.length < 3" data-testid="editor-spread-y" @click="editor.spread('y')">{{ T.spreadY }}</button>
        </div>
      </div>
    </template>
    <template v-else>
      <h3>{{ T.properties }}</h3>
      <NameField :label="T.boardName" :value="editor.doc.rest.name ?? ''" :check="() => null" :placeholder="T.boardNameHint" testid="editor-board-name" @change="editor.nameBoard($event)" />
      <p class="muted">{{ T.nothingSelected }}</p>
    </template>
    <div v-if="editor.count > 0" class="row">
      <button v-if="editor.selection.parts.length > 0" type="button" class="secondary" :title="T.rotateTitle" data-testid="editor-rotate" @click="editor.rotate()">{{ T.rotate }}</button>
      <button type="button" class="secondary" :title="T.removeTitle" data-testid="editor-delete" @click="editor.remove()">{{ T.remove }}</button>
    </div>
    <div v-if="partNets.length > 0" class="nets">
      <span class="muted">{{ T.net }}</span>
      <div v-for="n in partNets" :key="n.id" class="mono small" :title="n.others.join(', ')">{{ n.pins.join(', ') }}: {{ n.id }}</div>
    </div>
  </aside>
</template>

<style scoped>
.props { overflow-y: auto; padding: 8px 10px; border-left: 1px solid var(--border); background: var(--bg); display: flex; flex-direction: column; gap: 8px; }
h3 { margin: 0; font-size: 13px; }
p { margin: 0; }
.small { font-size: 11px; }
.field { display: flex; flex-direction: column; gap: 2px; align-items: stretch; }
.align { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-bottom: 4px; }
.align button { padding: 3px 4px; }
.nets { display: flex; flex-direction: column; gap: 1px; }
</style>
