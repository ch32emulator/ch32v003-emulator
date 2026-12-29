<script setup lang="ts">
// The page "Emulator" (faze/F14-schema-a-web.md, M37): the emulator over the whole page and, in its place, the board editor. One emulator behind both, it
// runs on while the editor is seen. The state is in the store of the application's code (`stores/boardPage.ts`); here are the browser, its files and
// its storage. Nothing the user opens is sent anywhere.
import { computed, onBeforeUnmount, onMounted, provide, ref } from 'vue';
import BusyQuestion from '@desktop/renderer/src/components/BusyQuestion.vue';
import EmulatorView from '@desktop/renderer/src/components/EmulatorView.vue';
import GuidePanel from '@desktop/renderer/src/components/GuidePanel.vue';
import TourOverlay from '@desktop/renderer/src/components/TourOverlay.vue';
import EditorWindow from '@desktop/renderer/src/components/editor/EditorWindow.vue';
import { BOARD_PAGE } from '@desktop/renderer/src/lib/host';
import { browserDrafts } from '@desktop/renderer/src/lib/keptDraft';
import { useBoardPageStore } from '@desktop/renderer/src/stores/boardPage';
import { useChipsStore } from '@desktop/renderer/src/stores/chips';
import { useEditorStore } from '@desktop/renderer/src/stores/editor';
import { useGuideStore } from '@desktop/renderer/src/stores/guide';
import { editorText } from '@desktop/shared/editorText';
import { webBoardText as T } from '@desktop/shared/webBoardText';
import StuckQuestion from './StuckQuestion.vue';
import { navBottom, until, usePageEmulator } from './pageEmulator';

const chips = useChipsStore();
const editor = useEditorStore();
const guide = useGuideStore();
const board = useBoardPageStore();
const page = usePageEmulator();
const { stuck } = page;
const state = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref('');
/** Files are held over the page. */
const dropping = ref(false);
const offerDetail = computed(() => (board.offer === null ? '' : T.draftDetail(board.offerName || editorText.untitled, new Date(board.offer.at).toLocaleString())));

provide(BOARD_PAGE, { openEditor: board.openEditor, openFiles: (files) => void board.openFiles(files) });

const hasFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') === true;
function onDragOver(e: DragEvent): void {
  if (!hasFiles(e)) return; // (a part of the list of the editor)
  e.preventDefault();
  dropping.value = true;
}
function onDragLeave(e: DragEvent): void {
  if (e.relatedTarget === null) dropping.value = false; // out of the window
}
function onDrop(e: DragEvent): void {
  dropping.value = false;
  if (!hasFiles(e)) return;
  e.preventDefault();
  void board.openFiles([...e.dataTransfer!.files]);
}
/** The page may be closed right after it is hidden. */
const onHidden = (): void => void (document.visibilityState === 'hidden' && board.flush());
const onUnload = (e: BeforeUnloadEvent): void => {
  void board.flush();
  if (board.unsafe) e.preventDefault();
};

onMounted(async () => {
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop);
  window.addEventListener('beforeunload', onUnload);
  document.addEventListener('visibilitychange', onHidden);
  try {
    guide.visible = false;
    chips.onEvent({ type: 'boardReplaced', chipIds: [] }); // the stores still hold the board of the page that was here before
    await page.start();
    await until(() => chips.current !== null, 10_000);
    state.value = 'ready';
    await board.start(browserDrafts());
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    state.value = 'error';
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('dragover', onDragOver);
  window.removeEventListener('dragleave', onDragLeave);
  window.removeEventListener('drop', onDrop);
  window.removeEventListener('beforeunload', onUnload);
  document.removeEventListener('visibilitychange', onHidden);
  board.stop();
  guide.visible = false;
  page.stop();
});
</script>

<template>
  <ClientOnly>
    <div class="emu-widget emulator-page" data-testid="live-emulator" :data-state="state" :data-view="board.view">
      <div v-if="state === 'error'" class="card pad err" data-testid="live-error">The live emulator could not start: {{ error }}</div>
      <div v-if="state === 'loading'" class="card pad muted" data-testid="live-loading">Starting the emulator…</div>
      <template v-if="state === 'ready'">
        <div v-show="board.view === 'emulator'" class="shell">
          <p class="muted" data-testid="privacy">{{ T.privacy }}</p>
          <EmulatorView />
        </div>
        <template v-if="board.view === 'editor'">
          <EditorWindow page :mode="board.mode" @back="board.showEmulator" @applied="board.showEmulator" />
          <p v-if="!board.keeps && editor.dirty" class="not-kept" data-testid="not-kept">{{ T.notKept }}</p>
        </template>
      </template>
      <template v-if="board.view === 'emulator'">
        <GuidePanel />
        <TourOverlay :top-inset="navBottom" />
      </template>
      <BusyQuestion />
      <StuckQuestion v-if="stuck" @wait="page.wait" @restart="page.restart" />
      <div v-if="board.offer" class="busy-veil">
        <section class="card question" role="alertdialog" aria-modal="true" :aria-label="T.draftTitle" data-testid="draft-question">
          <strong>{{ T.draftTitle }}</strong>
          <p>{{ offerDetail }} {{ T.startAgainDetail }}</p>
          <div class="row">
            <button type="button" data-testid="draft-continue" @click="board.answerOffer('continue')">{{ T.continueDraft }}</button>
            <button type="button" class="secondary" data-testid="draft-again" @click="board.answerOffer('again')">{{ T.startAgain }}</button>
          </div>
        </section>
      </div>
      <div v-if="dropping" class="busy-veil drop" data-testid="drop-files"><strong class="card question">{{ T.drop }}</strong></div>
    </div>
    <template #fallback>
      <div class="muted">The live emulator needs JavaScript.</div>
    </template>
  </ClientOnly>
</template>

<style scoped>
.emulator-page { margin: 0; --editor-height: calc(100dvh - var(--vp-nav-height)); }
/* a narrow screen: the editor keeps a place to draw on and is moved sideways */
.emulator-page[data-view='editor'] { overflow-x: auto; }
.emulator-page :deep(.editor) { min-width: 900px; }
.emulator-page[data-view='emulator'] { max-width: 1328px; margin: 0 auto; padding: 12px 24px 40px; }
.pad { padding: 8px 12px; }
.err { color: var(--bad); }
.shell { display: flex; flex-direction: column; gap: 8px; }
.not-kept { position: fixed; right: 12px; bottom: 34px; margin: 0; color: var(--warn); }
/* as BusyQuestion.vue */
.busy-veil { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; padding: 12px; }
.question { padding: 14px 18px; max-width: 660px; }
.question p { margin: 8px 0; }
.drop { pointer-events: none; }
</style>
