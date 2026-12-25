<script setup lang="ts">
// The window of the board editor (faze/F12-editor-desky.md, M29): the bar, the list of parts, the area and the properties. The state and the edits are
// in `stores/editor.ts` and `src/editor`; files and windows go through `window.emuHost`, so that a plain page can show the editor too (R4).
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useEditorStore } from '../../stores/editor';
import type { EditorMode, NewPart } from '../../stores/editor';
import { useEmuStore } from '../../stores/emu';
import { editorText as T } from '../../../../shared/editorText';
import EditorCanvas from './EditorCanvas.vue';
import PartsList from './PartsList.vue';
import PropertiesPanel from './PropertiesPanel.vue';

const props = defineProps<{ mode: EditorMode }>();
const emu = useEmuStore();
const editor = useEditorStore();
const canvas = ref<InstanceType<typeof EditorCanvas> | null>(null);
const add = (what: NewPart): void => editor.add(what, canvas.value!.center(), false);
const status = computed(() => editor.message ?? { text: editor.draft !== null ? T.wireHint : T.idleHint, bad: false });

/** Keys act on the board, not on a field that is being typed into or on an open question. */
function onKey(e: KeyboardEvent): void {
  const field = e.target instanceof HTMLElement && e.target.closest('input, select, textarea') !== null;
  if (e.ctrlKey || e.metaKey || e.altKey || field || editor.waitingMode !== null || editor.waitingPart !== null) return;
  if (e.key === 'Escape') {
    if (editor.preview !== null) editor.cancelDrag();
    else if (editor.draft !== null) editor.cancelWire();
    else editor.selection = null;
  } else if (e.key === 'Delete' || e.key === 'Backspace') editor.remove();
  else if (e.key === 'r' || e.key === 'R') editor.rotate();
  else return;
  e.preventDefault();
}

// the first board is opened as soon as the host answers
watch(() => emu.connected, (on) => void (on && !editor.ready && editor.open(props.mode)), { immediate: true });
watch([() => editor.name, () => editor.dirty], ([name, dirty]) => window.emuHost?.setEditorState?.({ name, dirty }), { immediate: true });

/** A reload must not lose changes; closing the window asks first (main/editorWindow.ts). */
const onUnload = (e: BeforeUnloadEvent): void => void (editor.dirty && e.preventDefault());

onMounted(() => {
  window.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', onUnload);
  window.emuHost?.onEditorOpen?.((mode) => void editor.open(mode));
  window.emuHost?.onEditorSave?.(() => void editor.save().then((ok) => window.emuHost!.editorSaved(ok)));
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('beforeunload', onUnload);
});
</script>

<template>
  <main class="editor" data-testid="editor">
    <header class="bar row">
      <button type="button" :disabled="!editor.ready || editor.busy" :title="T.applyTitle" data-tour="editor-apply" data-testid="editor-apply" @click="editor.apply()">{{ T.apply }}</button>
      <button type="button" class="secondary" :disabled="!editor.ready || editor.busy" :title="T.saveTitle(editor.file)" data-tour="editor-save" data-testid="editor-save" @click="editor.save()">{{ T.save }}</button>
      <button type="button" class="secondary" :disabled="!editor.ready || editor.busy" :title="T.saveAsTitle" data-testid="editor-save-as" @click="editor.save(true)">{{ T.saveAs }}</button>
      <span class="sep" />
      <button type="button" class="secondary" :title="T.zoomOut" data-testid="editor-zoom-out" @click="canvas?.zoomBy(1 / 1.25)">−</button>
      <button type="button" class="secondary" :title="T.zoomIn" data-testid="editor-zoom-in" @click="canvas?.zoomBy(1.25)">+</button>
      <button type="button" class="secondary" :title="T.fitTitle" data-testid="editor-fit" @click="canvas?.fit()">{{ T.fit }}</button>
      <span class="sep" />
      <strong class="cut" :title="editor.name" data-testid="editor-board">{{ editor.name }}</strong>
      <span class="badge warn" :class="{ ghost: !editor.dirty }" data-testid="editor-dirty">{{ T.unsaved }}</span>
      <span v-if="editor.ready" class="muted cut" data-testid="editor-running">{{ editor.running ? T.applied : T.notApplied }}</span>
    </header>
    <PartsList @add="add" />
    <EditorCanvas v-if="editor.ready" ref="canvas" />
    <p v-else class="muted wait">{{ T.waiting }}</p>
    <PropertiesPanel />
    <footer :class="{ bad: status.bad }" data-testid="editor-status">{{ status.text }}</footer>

    <div v-if="editor.waitingPart" class="veil">
      <section class="card question" role="dialog" data-testid="editor-package-question">
        <strong>{{ T.changePackage(editor.waitingPart.part) }}</strong>
        <template v-if="editor.waitingPart.change.missing.length > 0">
          <p>{{ T.missingPins }}</p>
          <ul class="mono"><li v-for="m in editor.waitingPart.change.missing" :key="m.pin">{{ T.missingPin(m.pin, m.net) }}</li></ul>
        </template>
        <template v-if="editor.waitingPart.change.joined.length > 0">
          <p>{{ T.joinedPins }}</p>
          <ul class="mono"><li v-for="j in editor.waitingPart.change.joined" :key="j.pins[0]">{{ T.joinedPin(j.pins, j.nets) }}</li></ul>
        </template>
        <div class="row">
          <button type="button" data-testid="editor-package-yes" @click="editor.confirmPart(true)">{{ T.change }}</button>
          <button type="button" class="secondary" data-testid="editor-package-no" @click="editor.confirmPart(false)">{{ T.cancel }}</button>
        </div>
      </section>
    </div>
    <div v-if="editor.waitingMode" class="veil">
      <section class="card question" role="dialog" data-testid="editor-discard-question">
        <strong>{{ T.discard }}</strong>
        <p>{{ T.discardDetail }}</p>
        <div class="row">
          <button type="button" data-testid="editor-discard-save" @click="editor.answerOpen('save')">{{ T.save }}</button>
          <button type="button" class="secondary" data-testid="editor-discard-yes" @click="editor.answerOpen('discard')">{{ T.dontSave }}</button>
          <button type="button" class="secondary" data-testid="editor-discard-no" @click="editor.answerOpen('stay')">{{ T.keepEditing }}</button>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.editor { height: 100vh; display: grid; grid-template: auto minmax(0, 1fr) auto / 230px minmax(0, 1fr) 240px; }
.bar { flex-wrap: nowrap; white-space: nowrap; min-width: 0; grid-column: 1 / -1; padding: 6px 10px; border-bottom: 1px solid var(--border); }
.cut { overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
.sep { flex: none; width: 1px; align-self: stretch; background: var(--border); }
.wait { padding: 20px; margin: 0; }
footer { grid-column: 1 / -1; padding: 4px 10px; border-top: 1px solid var(--border); color: var(--muted); min-height: 26px; }
footer.bad { color: var(--bad); }
.veil { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; z-index: 10; }
.question { padding: 14px 18px; max-width: 460px; }
</style>
