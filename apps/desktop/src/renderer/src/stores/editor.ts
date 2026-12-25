import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { parseBoardJson } from '@ch32v003/core';
import type { BoardPayload } from '@ch32v003/core';
import { editorText as T } from '../../../shared/editorText';
import { EditError, addPart, addWire, joinedWith, movePart, partChange, removePart, removeWire, renameBoard, renameNet, renamePart, rotatePart, setParam, setPart, setProgram } from '../../../editor/edits';
import type { PartChange, WireTarget } from '../../../editor/edits';
import { lostNames, toText } from '../../../editor/document';
import type { EditorDoc } from '../../../editor/document';
import { commit, redo, startHistory, undo } from '../../../editor/history';
import type { History } from '../../../editor/history';
import { newBoard, openBoard } from '../../../editor/layout';
import type { Point } from '../../../editor/geometry';
import { saveTextFile } from '../lib/download';
import { inApplication } from '../lib/host';
import { useEmuStore } from './emu';

/** The program of a chip; the document names it, so that a step back also takes back a chosen program. */
export interface ProgramImage {
  readonly name: string;
  readonly path: string | null;
  readonly bytes: Uint8Array | null;
}
export type EditorMode = 'edit' | 'new';
export type Selection = { readonly kind: 'part'; readonly id: string } | { readonly kind: 'wire'; readonly index: number };
/** What a part of the list makes: a chip of a part, or a component of a type. */
export type NewPart = { readonly part: string } | { readonly type: string };

/** The board editor (faze/F12-editor-desky.md, M29): the document with its steps, what is selected and what is being drawn, and the talk to the host. */
export const useEditorStore = defineStore('editor', () => {
  const emu = useEmuStore();
  const history = shallowRef<History>(startHistory(newBoard()));
  const doc = computed(() => history.value.doc);
  const ready = ref(false);
  /** Counts the boards opened: the window then shows the whole of the new one. */
  const opened = ref(0);
  const file = ref<string | null>(null);
  /** The document that is in the file, and the one that the emulator runs (null: none of the steps). */
  const saved = shallowRef<EditorDoc | null>(null);
  const applied = shallowRef<EditorDoc | null>(null);
  /** `emu.boardGeneration` of the board that `applied` is; another one means that a window opened another board. */
  const appliedGeneration = ref(-1);
  const images = shallowRef<Readonly<Record<string, ProgramImage>>>({});
  /** The image that runs in a chip of the emulator, by the id of the chip there. */
  let slots = new Map<string, string>();
  let imageCount = 0;
  const selection = shallowRef<Selection | null>(null);
  /** The wire that is being drawn. */
  const draft = shallowRef<{ readonly from: WireTarget; readonly bends: readonly Point[] } | null>(null);
  /** The document while a part is dragged; it becomes one step when the part is dropped. */
  const preview = shallowRef<EditorDoc | null>(null);
  const message = shallowRef<{ readonly text: string; readonly bad: boolean } | null>(null);
  const busy = ref(false);
  /** A board that waits for the answer what to do with the changes of this one. */
  const waitingMode = ref<EditorMode | null>(null);
  /** Another package of a chip that waits for a confirmation, because it takes wires away. */
  const waitingPart = shallowRef<{ readonly id: string; readonly part: string; readonly change: PartChange } | null>(null);

  const shown = computed(() => preview.value ?? doc.value);
  const dirty = computed(() => ready.value && doc.value !== saved.value);
  const running = computed(() => applied.value === doc.value && appliedGeneration.value === emu.boardGeneration);
  const name = computed(() => doc.value.rest.name ?? file.value?.split(/[\\/]/).pop() ?? T.untitled);

  const say = (text: string, bad = false): void => void (message.value = { text, bad });
  const imageOf = (chipId: string): ProgramImage | null => images.value[doc.value.programs[chipId] ?? ''] ?? null;
  function keep(image: ProgramImage): string {
    const key = `image${++imageCount}`;
    images.value = { ...images.value, [key]: image };
    return key;
  }

  function start(next: EditorDoc, of: { file: string | null; saved: boolean; running: boolean }): void {
    history.value = startHistory(next);
    file.value = of.file;
    saved.value = of.saved ? next : null;
    applied.value = of.running ? next : null;
    appliedGeneration.value = of.running ? emu.boardGeneration : -1;
    selection.value = null;
    draft.value = null;
    preview.value = null;
    waitingPart.value = null;
    ready.value = true;
    opened.value++;
  }

  async function load(mode: EditorMode): Promise<void> {
    waitingMode.value = null;
    message.value = null;
    slots = new Map();
    images.value = {};
    if (mode === 'new') return start(newBoard(), { file: null, saved: true, running: false });
    const r = await emu.boardGet();
    if (r.error !== null || r.board === undefined) {
      // the recording of a session file has no board to edit
      start(newBoard(), { file: null, saved: true, running: false });
      return say(r.error ?? '', true);
    }
    const programs = Object.fromEntries(r.board.programs.map(({ chipId, ...image }) => [chipId, keep(image)]));
    const b = openBoard(parseBoardJson(r.board.text), programs);
    start(b.doc, { file: r.board.file, saved: !r.board.unsaved, running: true });
    slots = new Map(Object.entries(programs));
    if (b.added + b.removed > 0) say(T.drawingFixed(b.added, b.removed));
  }

  /** Open the board that runs or a new one; a board with changes is asked about first. */
  async function open(mode: EditorMode): Promise<void> {
    if (dirty.value) waitingMode.value = mode;
    else await load(mode);
  }

  // a program loaded in another window belongs to the board here too, as long as the emulator runs this board
  watch(
    () => emu.programGeneration,
    async () => {
      if (applied.value === null || appliedGeneration.value !== emu.boardGeneration) return;
      const generation = emu.boardGeneration;
      const r = await emu.boardGet();
      if (r.board === undefined || generation !== emu.boardGeneration || generation !== appliedGeneration.value) return;
      const next = { ...images.value };
      const programs: Record<string, string> = {};
      for (const { chipId, ...image } of r.board.programs) {
        const key = slots.get(chipId);
        if (key !== undefined) next[key] = image;
        else programs[chipId] = `image${++imageCount}`;
        if (key === undefined) next[programs[chipId]!] = image;
      }
      images.value = next;
      // a chip that had no program: it gets one in every step, for it is no edit of the drawing
      if (Object.keys(programs).length === 0) return;
      for (const [chipId, key] of Object.entries(programs)) slots.set(chipId, key);
      const known = new Map<EditorDoc, EditorDoc>();
      const add = (d: EditorDoc): EditorDoc => {
        let x = known.get(d);
        if (x === undefined) known.set(d, (x = { ...d, programs: { ...Object.fromEntries(Object.entries(programs).filter(([id]) => d.chips.some((c) => c.id === id))), ...d.programs } }));
        return x;
      };
      const h = history.value;
      const steps = (list: History['past']): History['past'] => list.map((s) => ({ ...s, before: add(s.before), after: add(s.after) }));
      history.value = { doc: add(h.doc), past: steps(h.past), future: steps(h.future) };
      if (saved.value !== null) saved.value = add(saved.value);
      if (applied.value !== null) applied.value = add(applied.value);
    },
  );

  // ------------------------------------------------------------ edits

  /** One edit: a step that can be taken back. Returns false (and says why) when it cannot be done. */
  function edit(label: string, change: (d: EditorDoc) => EditorDoc): boolean {
    const before = doc.value;
    try {
      const after = change(before);
      preview.value = null;
      if (after === before) return true;
      history.value = commit(history.value, label, after);
      if (after.wires !== before.wires && selection.value?.kind === 'wire') selection.value = null;
      const lost = lostNames(before, after)[0];
      message.value = lost === undefined ? null : { text: T.netsJoined(lost.lost, lost.now), bad: false };
      return true;
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      preview.value = null;
      say(e.message, true);
      return false;
    }
  }

  function add(what: NewPart, at: Point, exact: boolean): void {
    let id = '';
    const next = (d: EditorDoc): EditorDoc => {
      const r = addPart(d, what, at, exact);
      id = r.id;
      return r.doc;
    };
    const label = addPart(doc.value, what, at, exact).id;
    if (edit(T.steps.add(label), next)) selection.value = { kind: 'part', id };
  }
  /** A part under the pointer while it is dragged (`drop` makes the step). */
  const drag = (id: string, to: Point): void => void (preview.value = movePart(doc.value, id, to));
  function drop(id: string): void {
    const at = preview.value?.items[id];
    if (at !== undefined) edit(T.steps.move(id), (d) => movePart(d, id, at));
  }
  const cancelDrag = (): void => void (preview.value = null);
  function rotate(): void {
    const s = selection.value;
    if (s?.kind === 'part') edit(T.steps.rotate(s.id), (d) => rotatePart(d, s.id));
  }
  function remove(): void {
    const s = selection.value;
    if (s === null) return;
    if (s.kind === 'part' ? edit(T.steps.remove(s.id), (d) => removePart(d, s.id)) : edit(T.steps.removeWire, (d) => removeWire(d, s.index))) selection.value = null;
  }

  function startWire(from: WireTarget): void {
    selection.value = null;
    message.value = null;
    draft.value = { from, bends: [] };
  }
  const bend = (p: Point): void => void (draft.value !== null && (draft.value = { ...draft.value, bends: [...draft.value.bends, p] }));
  function endWire(to: WireTarget): void {
    const w = draft.value;
    if (w === null) return;
    // the pin the wire starts at, once more: nothing is drawn
    if ('pin' in to && 'pin' in w.from && to.pin === w.from.pin) return cancelWire();
    if (edit(T.steps.wire, (d) => addWire(d, w.from, w.bends, to))) draft.value = null;
  }
  const cancelWire = (): void => void (draft.value = null);

  const rename = (id: string, to: string): void => {
    if (id !== to && edit(T.steps.rename(id, to), (d) => renamePart(d, id, to))) selection.value = { kind: 'part', id: to };
  };
  const nameNet = (id: string, to: string): boolean => edit(T.steps.rename(id, to), (d) => renameNet(d, id, to));
  const param = (id: string, key: string, title: string, value: unknown): boolean => edit(T.steps.param(id, title), (d) => setParam(d, id, key, value));
  const nameBoard = (to: string): boolean => edit(T.steps.boardName, (d) => renameBoard(d, to.trim()));

  /** Another part (package) for a chip; when it takes wires away or joins nets, the window asks first. */
  function choosePart(id: string, part: string): void {
    const change = partChange(doc.value, id, part);
    if (change.missing.length + change.joined.length > 0) waitingPart.value = { id, part, change };
    else edit(T.steps.part(id, part), (d) => setPart(d, id, part));
  }
  function confirmPart(yes: boolean): void {
    const w = waitingPart.value;
    waitingPart.value = null;
    if (w !== null && yes) edit(T.steps.part(w.id, w.part), (d) => setPart(d, w.id, w.part));
  }

  async function openElf(chipId: string, f: File): Promise<void> {
    const path = inApplication() ? window.emuHost!.pathForFile(f) : '';
    const key = keep({ name: f.name, path: path === '' ? null : path, bytes: new Uint8Array(await f.arrayBuffer()) });
    edit(T.steps.program(chipId), (d) => setProgram(d, chipId, key));
  }

  const back = (): void => void (history.value = undo(history.value));
  const forth = (): void => void (history.value = redo(history.value));

  // ------------------------------------------------------------ host

  const payload = (unsaved: boolean): BoardPayload => ({
    text: toText(doc.value),
    file: file.value,
    unsaved,
    programs: doc.value.chips.flatMap((c) => {
      const image = imageOf(c.id);
      return image === null ? [] : [{ chipId: c.id, ...image }];
    }),
  });

  /** Build the board of the emulator again from this one (R1); it stands at the time 0. */
  async function apply(): Promise<boolean> {
    if (busy.value) return false;
    busy.value = true;
    const now = doc.value;
    const r = await emu.boardApply(payload(dirty.value));
    busy.value = false;
    if (r.error !== null) {
      say(r.error, true);
      return false;
    }
    applied.value = now;
    appliedGeneration.value = emu.boardGeneration;
    slots = new Map(Object.entries(now.programs));
    say(T.appliedNow);
    return true;
  }

  /** Save to the file of the board, or ask where (`as`, or a board without a file). False when it was not saved. */
  async function save(as = false): Promise<boolean> {
    if (busy.value) return false;
    const app = inApplication();
    const path = !app ? null : as || file.value === null ? await window.emuHost!.saveBoardDialog(as ? T.saveAs : T.save, file.value ?? undefined) : file.value;
    if (app && path === null) return false;
    busy.value = true;
    const now = doc.value;
    const r = await emu.boardSave(payload(false), running.value, path ?? undefined);
    busy.value = false;
    if (r.error !== null) {
      say(r.error, true);
      return false;
    }
    saved.value = now;
    if (path !== null) {
      file.value = path;
      say(T.saved(path, r.copied?.length ?? 0));
    } else saveTextFile('board.json', r.text ?? '');
    return true;
  }

  /** The answer to the question about the changes: save them, leave them, or stay with this board. */
  async function answerOpen(what: 'save' | 'discard' | 'stay'): Promise<void> {
    const mode = waitingMode.value;
    if (mode === null) return;
    if (what === 'stay') waitingMode.value = null;
    else if (what === 'discard' || (await save())) await load(mode);
  }

  return {
    doc, shown, ready, opened, file, name, dirty, running, images, imageOf, selection, draft, preview, message, busy, waitingMode, waitingPart, history,
    open, answerOpen, edit, add, drag, drop, cancelDrag, rotate, remove, startWire, bend, endWire, cancelWire, rename, nameNet, param, nameBoard, choosePart, confirmPart, openElf, back, forth, apply, save, joinedWith,
  };
});
