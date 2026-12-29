import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { checkDrawing, parseBoardJson, refsOfWarning } from '@ch32v003/core';
import type { BoardFinding, BoardPayload } from '@ch32v003/core';
import { editorText as T } from '../../../shared/editorText';
import { guardText } from '../../../shared/guardText';
import { EditError, addPart, addWire, joinedWith, partChange, renameBoard, renameNet, renamePart, setParam, setPart, setProgram } from '../../../editor/edits';
import type { PartChange, WireTarget } from '../../../editor/edits';
import { keyOf, lostNames, toSpec, toText } from '../../../editor/document';
import type { EditorDoc } from '../../../editor/document';
import { cutOut, paste, readClip, writeClip } from '../../../editor/clipboard';
import { NOTHING_SELECTED, alignGroup, everything, moveGroup, removeGroup, rotateGroup, spreadGroup } from '../../../editor/groups';
import type { AlignTo, Selection } from '../../../editor/groups';
import { extent } from '../../../editor/hit';
import { commit, redo, startHistory, undo } from '../../../editor/history';
import type { History } from '../../../editor/history';
import { newBoard, openBoard } from '../../../editor/layout';
import type { OpenedBoard } from '../../../editor/layout';
import type { Point } from '../../../editor/geometry';
import { boardToZip, zipName } from '../../../shared/boardFiles';
import { webBoardText } from '../../../shared/webBoardText';
import { saveFile } from '../lib/download';
import { inApplication } from '../lib/host';
import { useChipsStore } from './chips';
import { useEmuStore } from './emu';

/** The program of a chip; the document names it, so that a step back also takes back a chosen program. */
export interface ProgramImage {
  readonly name: string;
  readonly path: string | null;
  readonly bytes: Uint8Array | null;
}
/** Something the user should look at: found in the drawing, or said by the board while it runs. */
export interface Problem extends BoardFinding {
  readonly key: string;
  readonly running: boolean;
}
export type EditorMode = 'edit' | 'new';
/** The drawing as the main process keeps it for a page that is loaded again (R7): plain data. */
export interface EditorDraft {
  readonly doc: EditorDoc;
  readonly images: Readonly<Record<string, ProgramImage>>;
  readonly file: string | null;
  readonly dirty: boolean;
}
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
  const selection = shallowRef<Selection>(NOTHING_SELECTED);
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

  /** What was copied here last: the programs of its chips with the files they came from, which the text in the clipboard does not have. */
  let copied: { readonly text: string; readonly programs: Readonly<Record<string, ProgramImage>> } | null = null;
  /** The last step was made with the arrows by this group: the next press belongs to it. */
  let nudged: { readonly doc: EditorDoc; readonly parts: string } | null = null;

  const shown = computed(() => preview.value ?? doc.value);
  const dirty = computed(() => ready.value && doc.value !== saved.value);
  /** There is a step to take back or forth: the user has drawn something. */
  const edited = computed(() => ready.value && history.value.past.length + history.value.future.length > 0);
  /** The drawing belongs to the board that is in the emulator, with changes or without. */
  const ofRunning = computed(() => ready.value && appliedGeneration.value === emu.boardGeneration);
  const running = computed(() => applied.value === doc.value && appliedGeneration.value === emu.boardGeneration);
  const name = computed(() => doc.value.rest.name ?? file.value?.split(/[\\/]/).pop() ?? T.untitled);

  const selectPart = (id: string): void => void (selection.value = { parts: [id], wires: [] });
  const count = computed(() => selection.value.parts.length + selection.value.wires.length);

  // ------------------------------------------------------------ problems (M31)

  /** The problem the user has chosen in the list. */
  const shownProblem = ref<string | null>(null);
  const drawn = computed(() => (ready.value ? checkDrawing(toSpec(doc.value)) : []));
  /** The findings of the drawing, then those of the running board, as long as it is this drawing that runs. */
  const problems = computed((): Problem[] => {
    const d = doc.value;
    const pins = (refs: readonly string[]): string[] => [...new Set(refs.map((r) => keyOf(d, r) ?? r))];
    const out = drawn.value.map((f, k): Problem => ({ ...f, refs: pins(f.refs), key: `${f.id} ${k}`, running: false }));
    if (!running.value) return out;
    const spec = toSpec(d);
    for (const w of useChipsStore().warnings) {
      if (!w.id.startsWith('ERC-') && w.id !== 'A-016') continue;
      const refs = pins(refsOfWarning(spec, w));
      // the board says again what the drawing says already
      if (out.some((p) => p.id === w.id && (p.message === w.message || p.refs.some((r) => refs.includes(r))))) continue;
      out.push({ id: w.id, severity: 'warning', message: w.message, refs, key: `run ${w.id} ${w.chipId ?? ''} ${w.message}`, running: true });
    }
    return out;
  });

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
    selection.value = NOTHING_SELECTED;
    shownProblem.value = null;
    draft.value = null;
    preview.value = null;
    waitingPart.value = null;
    ready.value = true;
    opened.value++;
  }

  /** The document of a board with its programs, which are kept here from now on. */
  function take(board: BoardPayload): OpenedBoard & { readonly programs: Record<string, string> } {
    const spec = parseBoardJson(board.text);
    const programs = Object.fromEntries(board.programs.map(({ chipId, ...image }) => [chipId, keep(image)]));
    return { ...openBoard(spec, programs), programs };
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
    const { programs, ...b } = take(r.board);
    start(b.doc, { file: r.board.file, saved: !r.board.unsaved, running: true });
    slots = new Map(Object.entries(programs));
    if (b.added + b.removed > 0) say(T.drawingFixed(b.added, b.removed));
  }

  /** The window was loaded again: the drawing as it was (R7), without its steps. */
  function restore(d: EditorDraft): void {
    images.value = d.images;
    imageCount = Math.max(0, ...Object.keys(d.images).map((k) => Number(k.replace('image', ''))));
    slots = new Map();
    start(d.doc, { file: d.file, saved: !d.dirty, running: false });
    say(guardText.drawingKept);
  }
  /** The drawing this browser has kept (`stores/boardPage.ts`, M37). Throws when it cannot be read. */
  function restoreBoard(board: BoardPayload): void {
    images.value = {};
    slots = new Map();
    start(take(board).doc, { file: null, saved: false, running: false });
    say(webBoardText.draftKept);
  }
  /** The page is left: the next one starts without a drawing. */
  function close(): void {
    start(newBoard(), { file: null, saved: true, running: false });
    images.value = {};
    slots = new Map();
    waitingMode.value = null;
    message.value = null;
    ready.value = false;
  }
  const keptDraft = computed((): EditorDraft | null => (ready.value ? { doc: doc.value, images: images.value, file: file.value, dirty: dirty.value } : null));
  // the emulator was started again with the same board (M34): what ran before runs now
  watch(
    () => emu.restarts,
    () => {
      if (appliedGeneration.value === emu.boardGeneration - 1) appliedGeneration.value = emu.boardGeneration;
    },
    { flush: 'sync' },
  );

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
      if (after.wires.length !== before.wires.length) selection.value = { ...selection.value, wires: [] }; // (a wire is known by its place in the list)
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
    if (edit(T.steps.add(label), next)) selectPart(id);
  }
  /** The selected parts under the pointer while they are dragged (`drop` makes the step). */
  const drag = (by: Point): void => void (preview.value = moveGroup(doc.value, selection.value.parts, by));
  function drop(by: Point): void {
    const { parts } = selection.value;
    edit(T.steps.move(names(parts)), (d) => moveGroup(d, parts, by));
    preview.value = null;
  }
  const cancelDrag = (): void => void (preview.value = null);
  /** `r1`, or `3 parts`. */
  const names = (parts: readonly string[]): string => (parts.length === 1 ? parts[0]! : T.parts(parts.length));

  /** Move by the arrows; presses in a row are one step. */
  function nudge(by: Point): void {
    const { parts } = selection.value;
    if (parts.length === 0) return;
    const again = nudged !== null && nudged.doc === doc.value && nudged.parts === parts.join() && saved.value !== doc.value && applied.value !== doc.value;
    const last = history.value.past[history.value.past.length - 1];
    if (again && last !== undefined) {
      const after = moveGroup(doc.value, parts, by);
      history.value = { doc: after, past: [...history.value.past.slice(0, -1), { ...last, after }], future: [] };
    } else edit(T.steps.move(names(parts)), (d) => moveGroup(d, parts, by));
    nudged = { doc: doc.value, parts: parts.join() };
  }

  function rotate(): void {
    const { parts } = selection.value;
    if (parts.length > 0) edit(T.steps.rotate(names(parts)), (d) => rotateGroup(d, parts));
  }
  const align = (to: AlignTo): boolean => edit(T.steps.align, (d) => alignGroup(d, selection.value.parts, to));
  const spread = (along: 'x' | 'y'): boolean => edit(T.steps.spread, (d) => spreadGroup(d, selection.value.parts, along));
  function remove(): boolean {
    const s = selection.value;
    if (count.value === 0) return false;
    if (!edit(s.parts.length > 0 ? T.steps.remove(names(s.parts)) : T.steps.removeWire, (d) => removeGroup(d, s))) return false;
    selection.value = NOTHING_SELECTED;
    return true;
  }
  const selectAll = (): void => void (selection.value = everything(doc.value));

  // ------------------------------------------------------------ copying

  /** The selected parts as text for the clipboard, or null when no part is selected. */
  function copyText(): string | null {
    const { parts } = selection.value;
    if (parts.length === 0) return null;
    const clip = cutOut(doc.value, parts);
    const programs = Object.fromEntries(clip.chips.flatMap((c) => (imageOf(c.id) === null ? [] : [[c.id, imageOf(c.id)!]])));
    const text = writeClip({ doc: clip, programs });
    copied = { text, programs };
    return text;
  }
  /** Put the parts of the text with their middle at `at`, or beside the place they came from; a foreign text does nothing. */
  function pasteText(text: string, at: Point | null, label: (n: string) => string = T.steps.paste): boolean {
    const clip = readClip(text);
    if (clip === null) return false;
    const box = extent(clip.doc)!;
    const by = at === null ? { x: 2, y: 2 } : { x: at.x - box.x - box.w / 2, y: at.y - box.y - box.h / 2 };
    // the same text as copied here: the programs are referred to by their files
    const known = copied?.text === text ? copied.programs : {};
    const programs = Object.fromEntries(Object.entries(clip.programs).map(([id, p]) => [id, keep(known[id] ?? { ...p, path: null })]));
    let added: string[] = [];
    const n = clip.doc.chips.length + clip.doc.components.length;
    const done = edit(label(n === 1 ? (clip.doc.chips[0] ?? clip.doc.components[0])!.id : T.parts(n)), (d) => {
      const r = paste(d, clip.doc, by, programs);
      added = [...r.names.values()];
      return r.doc;
    });
    if (done) selection.value = { parts: added, wires: doc.value.wires.flatMap((w, k) => ([w.from, w.to].every((e) => added.includes(e.slice(0, Math.max(0, e.indexOf('.'))))) ? [k] : [])) };
    return done;
  }
  /** A copy beside the original; the clipboard keeps what it has. */
  function duplicate(): void {
    const before = copied;
    const text = copyText();
    if (text !== null) pasteText(text, null, T.steps.duplicate);
    copied = before;
  }

  function startWire(from: WireTarget): void {
    selection.value = NOTHING_SELECTED;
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
    if (id !== to && edit(T.steps.rename(id, to), (d) => renamePart(d, id, to))) selectPart(to);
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

  /** After a step back or forth: what is not there any more is not selected. */
  function goTo(h: History): void {
    if (h === history.value) return;
    history.value = h;
    preview.value = null;
    message.value = null;
    waitingPart.value = null;
    selection.value = { parts: selection.value.parts.filter((id) => h.doc.items[id] !== undefined), wires: [] };
  }
  /** While a wire is drawn, a step back takes its last bend away, then the wire. */
  function back(): void {
    const w = draft.value;
    if (w === null) goTo(undo(history.value));
    else draft.value = w.bends.length > 0 ? { ...w, bends: w.bends.slice(0, -1) } : null;
  }
  const forth = (): void => void (draft.value === null && goTo(redo(history.value)));
  const backLabel = computed(() => history.value.past[history.value.past.length - 1]?.label ?? null);
  const forthLabel = computed(() => history.value.future[0]?.label ?? null);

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

  /** Save to the file of the board, or ask where (`as`, or a board without a file); on the site download a ZIP. False when it was not saved. */
  async function save(as = false): Promise<boolean> {
    if (busy.value) return false;
    if (!inApplication()) {
      const zip = zipName(doc.value.rest.name);
      saveFile(zip, boardToZip(payload(false), new Date()) as Uint8Array<ArrayBuffer>, 'application/zip');
      saved.value = doc.value;
      say(webBoardText.saved(zip));
      return true;
    }
    const path = as || file.value === null ? await window.emuHost!.saveBoardDialog(as ? T.saveAs : T.save, file.value ?? undefined) : file.value;
    if (path === null) return false;
    busy.value = true;
    const now = doc.value;
    const r = await emu.boardSave(payload(false), running.value, path);
    busy.value = false;
    if (r.error !== null) {
      say(r.error, true);
      return false;
    }
    saved.value = now;
    file.value = path;
    say(T.saved(path, r.copied?.length ?? 0));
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
    edited, ofRunning, payload, restoreBoard, close,
    open, restore, keptDraft, answerOpen, edit, add, drag, drop, cancelDrag, rotate, remove, startWire, bend, endWire, cancelWire, rename, nameNet, param, nameBoard, choosePart, confirmPart, openElf, back, forth, backLabel, forthLabel, apply, save, joinedWith,
    problems, shownProblem,
    count, selectPart, selectAll, nudge, align, spread, copyText, pasteText, duplicate,
  };
});
