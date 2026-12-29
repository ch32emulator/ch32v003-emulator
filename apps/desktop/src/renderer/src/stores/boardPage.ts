import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import type { BoardPayload } from '@ch32v003/core';
import { BoardFilesError, openBoardFiles } from '../../../shared/boardFiles';
import { webBoardText as T } from '../../../shared/webBoardText';
import { MAX_UNPACKED } from '../../../shared/zip';
import type { DraftStorage, KeptDraft } from '../lib/keptDraft';
import { useEditorStore } from './editor';
import type { EditorMode } from './editor';
import { useEmuStore } from './emu';

/** A change of the drawing is kept after this pause (ms). */
export const KEEP_AFTER_MS = 300;

/**
 * The page of the site with the emulator and the board editor (faze/F14-schema-a-web.md, M37): which of the two is seen, boards opened from files, and the
 * drawing that waits in the browser. The emulator runs on while the editor is seen, as it does in the application behind the window of the editor.
 */
export const useBoardPageStore = defineStore('boardPage', () => {
  const emu = useEmuStore();
  const editor = useEditorStore();
  const view = ref<'emulator' | 'editor'>('emulator');
  /** What the editor opens when it is seen for the first time. */
  const mode = ref<EditorMode>('new');
  /** A drawing of an earlier visit: the user is asked before anything else, so that a new one does not replace it. */
  const offer = shallowRef<KeptDraft | null>(null);
  const offerName = computed(() => (offer.value === null ? '' : nameOf(offer.value.board)));
  let storage: DraftStorage | null = null;
  /** This browser keeps the drawing. */
  const keeps = ref(false);
  /** A change that is not kept yet. */
  const pending = ref(false);
  /** Leaving the page would lose something: the drawing has changes and the browser does not have them. */
  const unsafe = computed(() => editor.dirty && editor.edited && (!keeps.value || pending.value));
  /** The drawing of a page that was left, for a browser that does not keep it. */
  let left: KeptDraft | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = false;

  function nameOf(board: BoardPayload): string {
    try {
      return (JSON.parse(board.text) as { name?: string }).name ?? '';
    } catch {
      return '';
    }
  }
  const draftNow = (): KeptDraft => ({ format: 1, board: editor.payload(true), at: Date.now() });

  async function start(drafts: DraftStorage): Promise<void> {
    storage = drafts;
    active = true;
    view.value = 'emulator';
    try {
      offer.value = await drafts.read();
      keeps.value = true;
    } catch {
      keeps.value = false;
    }
    offer.value ??= left;
    left = null;
  }
  /** The page is left inside of the site; the browser closing it is `flush`. */
  function stop(): void {
    if (editor.edited) left = draftNow();
    void flush();
    active = false;
    offer.value = null;
    editor.close();
  }

  // ------------------------------------------------------------ keeping the drawing

  function cancelTimer(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  /** Keep the last change now. */
  async function flush(): Promise<void> {
    if (!pending.value || storage === null) return;
    cancelTimer();
    const draft = draftNow();
    pending.value = false;
    try {
      await storage.write(draft);
      keeps.value = true;
    } catch {
      keeps.value = false;
    }
  }
  function forget(): void {
    cancelTimer();
    pending.value = false;
    void storage?.remove().catch(() => undefined);
  }
  let restoring = false;
  // another board in the editor: the drawing before it was saved, or the user let it go
  watch(() => editor.opened, () => void (active && !restoring && forget()), { flush: 'sync' });
  watch(
    () => [editor.doc, editor.images] as const,
    () => {
      if (!active || !editor.edited) return;
      pending.value = true;
      cancelTimer();
      timer = setTimeout(() => void flush(), KEEP_AFTER_MS);
    },
  );

  function answerOffer(what: 'continue' | 'again'): void {
    const draft = offer.value;
    offer.value = null;
    if (draft === null) return;
    if (what === 'again') return forget();
    restoring = true;
    try {
      editor.restoreBoard(draft.board);
      view.value = 'editor';
    } catch {
      emu.lastError = T.draftDamaged;
    } finally {
      restoring = false;
    }
  }

  // ------------------------------------------------------------ the emulator and the editor

  function openEditor(what: EditorMode): void {
    if (offer.value !== null) return;
    // back to the drawing of the board that runs, also one that was left with changes; anything else is opened, after a question about the changes
    if (!editor.ready) mode.value = what;
    else if (what === 'new' || !editor.ofRunning) void editor.open(what);
    view.value = 'editor';
  }
  const showEmulator = (): void => void (view.value = 'emulator');

  /** Open a board from files; whatever is wrong with them is said in the bar, and the board that was there stays. */
  async function openFiles(files: ReadonlyArray<{ readonly name: string; readonly size: number; arrayBuffer(): Promise<ArrayBuffer> }>): Promise<void> {
    if (offer.value !== null || files.length === 0) return;
    const say = (text: string): void => {
      emu.lastError = text;
      if (view.value === 'editor') editor.message = { text, bad: true };
    };
    try {
      // a file that is far too large is not even read
      if (files.reduce((n, f) => n + f.size, 0) > MAX_UNPACKED) throw new BoardFilesError(T.zip.tooLarge);
      const opened = await openBoardFiles(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
      const generation = emu.boardGeneration;
      emu.lastError = null;
      emu.openBoard(JSON.stringify(opened.spec), opened.programs.map((p) => ({ chipId: p.chipId, name: p.name, bytes: p.bytes!.slice().buffer as ArrayBuffer })));
      const answered = (): boolean => emu.boardGeneration !== generation || emu.lastError !== null;
      if (!answered()) {
        await new Promise<void>((resolve) => {
          const end = watch(
            answered,
            () => {
              end();
              resolve();
            },
            { flush: 'sync' },
          );
        });
      }
      if (emu.boardGeneration === generation) return say(emu.lastError!); // an ELF that cannot be loaded
      if (view.value === 'editor') await editor.open('edit');
      if (opened.problems.length > 0) say(opened.problems.join(' · '));
    } catch (e) {
      say(e instanceof BoardFilesError ? e.message : T.badBoard(e instanceof Error ? e.message : String(e)));
    }
  }

  return { view, mode, offer, offerName, keeps, unsafe, start, stop, flush, answerOffer, openEditor, showEmulator, openFiles };
});
