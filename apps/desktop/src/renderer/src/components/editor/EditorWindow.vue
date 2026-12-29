<script setup lang="ts">
// The window of the board editor (faze/F12-editor-desky.md, M29): the bar, the list of parts, the area and the properties. The state and the edits are
// in `stores/editor.ts` and `src/editor`; files and windows go through `window.emuHost`, so that a plain page can show the editor too (R4).
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useEditorStore } from '../../stores/editor';
import type { EditorDraft, EditorMode, NewPart } from '../../stores/editor';
import { useEmuStore } from '../../stores/emu';
import { editorText as T } from '../../../../shared/editorText';
import { webBoardText } from '../../../../shared/webBoardText';
import { EDITOR_GUIDE, openHelp } from '../../lib/help';
import { inApplication } from '../../lib/host';
import { NOTHING_SELECTED } from '../../../../editor/groups';
import type { Point } from '../../../../editor/geometry';
import EditorCanvas from './EditorCanvas.vue';
import EditorMenu from './EditorMenu.vue';
import PartsList from './PartsList.vue';
import ProblemsList from './ProblemsList.vue';
import PropertiesPanel from './PropertiesPanel.vue';

/** `page`: it is a part of a page of the site (M37), which has the emulator beside it and looks after the drawing. */
const props = withDefaults(defineProps<{ mode: EditorMode; page?: boolean }>(), { page: false });
const emit = defineEmits<{ back: []; applied: [] }>();
const app = inApplication();
const emu = useEmuStore();
const editor = useEditorStore();
const canvas = ref<InstanceType<typeof EditorCanvas> | null>(null);
const add = (what: NewPart): void => editor.add(what, canvas.value!.center(), false);
const status = computed(() => editor.message ?? { text: editor.draft !== null ? T.wireHint : T.idleHint, bad: false });

const menu = ref<{ x: number; y: number } | null>(null);
const help = ref(false);
/** A question or a list of keys lies over the board. */
const covered = computed(() => help.value || editor.waitingMode !== null || editor.waitingPart !== null);
const inField = (e: Event): boolean => e.target instanceof HTMLElement && e.target.closest('input, select, textarea') !== null;

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** Keys act on the board, not on a field that is being typed into or on an open question. */
function onKey(e: KeyboardEvent): void {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  // saving works from everywhere
  if (ctrl && key === 's' && !covered.value) {
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement && inField(e)) document.activeElement.blur(); // the value being typed belongs to the board
    if (editor.ready) void editor.save(e.shiftKey);
    return;
  }
  if (e.key === 'Escape' && (menu.value !== null || help.value)) {
    menu.value = null;
    help.value = false;
    return e.preventDefault();
  }
  if (e.altKey || inField(e) || covered.value || !editor.ready) return;
  const arrow = ARROWS[key];
  if (ctrl) {
    if (key === 'z') (e.shiftKey ? editor.forth : editor.back)();
    else if (key === 'y') editor.forth();
    else if (key === 'd') editor.duplicate();
    else if (key === 'a') editor.selectAll();
    else return; // Ctrl+C, X and V come as events of the clipboard
  } else if (arrow !== undefined) {
    const by = e.shiftKey ? 5 : 1;
    editor.nudge({ x: arrow[0] * by, y: arrow[1] * by });
  } else if (key === 'Escape') {
    if (editor.preview !== null) editor.cancelDrag();
    else if (editor.draft !== null) editor.cancelWire();
    else editor.selection = NOTHING_SELECTED;
  } else if (key === 'Delete' || key === 'Backspace') editor.remove();
  else if (key === 'r') editor.rotate();
  else if (key === '?') help.value = true;
  else return;
  e.preventDefault();
}

// ------------------------------------------------------------ clipboard

const boardHasIt = (e: Event): boolean => !inField(e) && !covered.value && editor.ready && editor.draft === null;
/** Copied here last: the menu falls back to it when the page may not read the clipboard of the system. */
let last = '';
function onCopy(e: ClipboardEvent): void {
  if (!boardHasIt(e)) return;
  const text = editor.copyText();
  if (text === null || e.clipboardData === null) return;
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
  last = text;
  if (e.type === 'cut') editor.remove();
}
function onPaste(e: ClipboardEvent): void {
  if (!boardHasIt(e)) return;
  if (editor.pasteText(e.clipboardData?.getData('text/plain') ?? '', canvas.value?.pointer() ?? null)) e.preventDefault();
}
/** Commands of the menu: copying goes the way of the keys, reading has to ask the system. */
async function runMenu(command: 'cut' | 'copy' | 'paste', at: Point | null): Promise<void> {
  if (command !== 'paste') return void document.execCommand(command);
  const text = await navigator.clipboard.readText().catch(() => last);
  editor.pasteText(text, at);
}
/** The place of the menu: what is pasted from it comes there. */
let menuAt: Point | null = null;
function openMenu(at: { x: number; y: number }): void {
  menuAt = canvas.value?.pointer() ?? null;
  menu.value = at;
}

// the first board is opened as soon as the host answers
watch(() => emu.connected, (on) => void (on && !editor.ready && begin()), { immediate: true });
async function begin(): Promise<void> {
  const draft = ((await window.emuHost?.draft?.()) ?? null) as EditorDraft | null;
  if (draft !== null) editor.restore(draft);
  else await editor.open(props.mode);
}
watch(() => editor.keptDraft, (draft) => void (draft !== null && window.emuHost?.keepDraft?.(draft)));
watch([() => editor.name, () => editor.dirty], ([name, dirty]) => window.emuHost?.setEditorState?.({ name, dirty }), { immediate: true });

/** A reload must not lose changes; closing the window asks first (main/editorWindow.ts). */
const onUnload = (e: BeforeUnloadEvent): void => void (!props.page && editor.dirty && e.preventDefault());

async function apply(): Promise<void> {
  if (await editor.apply()) emit('applied');
}

onMounted(() => {
  window.addEventListener('keydown', onKey);
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCopy);
  document.addEventListener('paste', onPaste);
  window.addEventListener('beforeunload', onUnload);
  window.emuHost?.onEditorOpen?.((mode) => void editor.open(mode));
  window.emuHost?.onEditorSave?.(() => void editor.save().then((ok) => window.emuHost!.editorSaved(ok)));
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKey);
  document.removeEventListener('copy', onCopy);
  document.removeEventListener('cut', onCopy);
  document.removeEventListener('paste', onPaste);
  window.removeEventListener('beforeunload', onUnload);
});
</script>

<template>
  <main class="editor" data-testid="editor">
    <header class="bar row">
      <button v-if="page" type="button" class="secondary" :title="webBoardText.backTitle" data-testid="editor-back" @click="emit('back')">{{ webBoardText.back }}</button>
      <button type="button" :disabled="!editor.ready || editor.busy" :title="T.applyTitle" data-tour="editor-apply" data-testid="editor-apply" @click="apply">{{ T.apply }}</button>
      <button type="button" class="secondary" :disabled="!editor.ready || editor.busy" :title="app ? T.saveTitle(editor.file) : webBoardText.saveTitle" data-tour="editor-save" data-testid="editor-save" @click="editor.save()">{{ T.save }}</button>
      <button v-if="app" type="button" class="secondary" :disabled="!editor.ready || editor.busy" :title="T.saveAsTitle" data-testid="editor-save-as" @click="editor.save(true)">{{ T.saveAs }}</button>
      <span class="sep" />
      <button type="button" class="secondary" :disabled="editor.backLabel === null" :title="T.undoTitle(editor.backLabel)" data-tour="editor-undo" data-testid="editor-undo" @click="editor.back()">{{ T.undo }}</button>
      <button type="button" class="secondary" :disabled="editor.forthLabel === null" :title="T.redoTitle(editor.forthLabel)" data-testid="editor-redo" @click="editor.forth()">{{ T.redo }}</button>
      <span class="sep" />
      <button type="button" class="secondary" :title="T.zoomOut" data-testid="editor-zoom-out" @click="canvas?.zoomBy(1 / 1.25)">−</button>
      <button type="button" class="secondary" :title="T.zoomIn" data-testid="editor-zoom-in" @click="canvas?.zoomBy(1.25)">+</button>
      <button type="button" class="secondary" :title="T.fitTitle" data-testid="editor-fit" @click="canvas?.fit()">{{ T.fit }}</button>
      <button type="button" class="secondary" :title="T.helpTitle" data-tour="editor-keys" data-testid="editor-help" @click="help = true">{{ T.help }}</button>
      <span class="sep" />
      <strong class="cut boardname" :title="editor.name" data-testid="editor-board">{{ editor.name }}</strong>
      <span class="badge warn" :class="{ ghost: !editor.dirty }" data-testid="editor-dirty">{{ T.unsaved }}</span>
      <span v-if="editor.ready" class="muted cut" data-testid="editor-running">{{ editor.running ? T.applied : T.notApplied }}</span>
    </header>
    <PartsList @add="add" />
    <EditorCanvas v-if="editor.ready" ref="canvas" @menu="openMenu" />
    <p v-else class="muted wait">{{ T.waiting }}</p>
    <PropertiesPanel />
    <ProblemsList @show="canvas?.show($event)" />
    <footer :class="{ bad: status.bad }" data-testid="editor-status">{{ status.text }}</footer>

    <EditorMenu v-if="menu" :key="`${menu.x},${menu.y}`" :x="menu.x" :y="menu.y" @close="menu = null" @run="runMenu($event, menuAt)" />
    <div v-if="help" class="veil" @click.self="help = false">
      <section class="card question keys" role="dialog" data-testid="editor-keys">
        <strong>{{ T.helpTitle }}</strong>
        <table><tbody><tr v-for="[keys, what] in T.shortcuts" :key="keys"><td>{{ keys }}</td><td class="muted">{{ what }}</td></tr></tbody></table>
        <div class="row"><button type="button" data-testid="editor-keys-close" @click="help = false">{{ T.close }}</button><button type="button" class="secondary" data-testid="editor-guide" @click="openHelp(EDITOR_GUIDE)">{{ T.guide }}</button></div>
      </section>
    </div>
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
.editor { height: var(--editor-height, 100vh); display: grid; grid-template: auto minmax(0, 1fr) auto auto / 230px minmax(0, 1fr) 240px; }
.bar { flex-wrap: nowrap; white-space: nowrap; min-width: 0; grid-column: 1 / -1; padding: 6px 10px; border-bottom: 1px solid var(--border); }
.cut { overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
.boardname { flex-shrink: 0; max-width: 34%; }
.sep { flex: none; width: 1px; align-self: stretch; background: var(--border); }
.wait { padding: 20px; margin: 0; }
footer { grid-column: 1 / -1; padding: 4px 10px; border-top: 1px solid var(--border); color: var(--muted); min-height: 26px; }
footer.bad { color: var(--bad); }
.veil { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; z-index: 10; }
.question { padding: 14px 18px; max-width: 460px; }
.keys { max-width: 640px; max-height: 90vh; overflow: auto; }
.keys td { padding: 2px 14px 2px 0; vertical-align: top; }
</style>
