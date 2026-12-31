import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { componentDesc } from '@ch32v003/core';
import type { EmuCommand } from '@ch32v003/core';
import { evaluate, lineAddresses, needsOf, symbolAddress } from '../../../lessons/conditions';
import type { ChipFacts, LessonState } from '../../../lessons/conditions';
import { anchorName, boardFirmware } from '../../../lessons/format';
import type { Lesson, LessonStep, SolutionAction } from '../../../lessons/format';
import { sketchOf } from '../../../lessons/assets';
import type { LessonAssets } from '../../../lessons/assets';
import { ARDUINO_EXAMPLES } from '../../../lessons/arduinoExamples';
import { PART_EXAMPLES } from '../../../lessons/partExamples';
import { allExamples, allLessons } from '../../../lessons/registry';
import type { Example } from '../../../lessons/registry';
import { boardIsMeasured } from '../../../shared/measured';
import { inApplication } from '../lib/host';
import { useAnalyzerStore } from './analyzer';
import { useChipsStore } from './chips';
import { useEmuStore } from './emu';
import { useSettingsStore } from './settings';

/** Waits until `pred` holds; false when `timeoutMs` pass first. The tests replace it by a function that moves the fake clock of the board. */
export type Waiter = (pred: () => boolean, timeoutMs?: number) => Promise<boolean>;

/**
 * The guide of the application (ZADANI.md §12.1): the lessons and the examples, the lesson the user is in, and the evaluation of the condition of the
 * step. Conditions are declarative (`lessons/format.ts`) and are evaluated here over the state the other stores already hold (events of the board);
 * nothing in a component talks to the port. The panel (`GuidePanel.vue`) and the highlight (`TourOverlay.vue`) only show what is here.
 */
export const useGuideStore = defineStore('guide', () => {
  const emu = useEmuStore();
  const chips = useChipsStore();
  const analyzer = useAnalyzerStore();
  const settings = useSettingsStore();

  const lessons = shallowRef<readonly Lesson[]>([]);
  const examples = shallowRef<readonly Example[]>([]);
  let assets: LessonAssets | null = null;

  /** The guide panel is shown. */
  const visible = ref(false);
  /** What the panel shows: the list of lessons, the gallery of examples, or the lesson in progress. */
  const view = ref<'lessons' | 'examples' | 'lesson'>('lessons');
  const lessonId = ref<string | null>(null);
  const stepIndex = ref(0);
  const finished = ref(false);
  const loading = ref(false);
  const message = ref<string | null>(null);
  /** Pause before the guide goes on after a step is done (the user sees the tick); 0 in tests. */
  const autoAdvanceMs = ref(700);
  let suppressAuto = false;

  /**
   * Where the board editor is on the site (M37): on this page, or on another one that is opened with the lesson and its step. Null: there is none. (The
   * application always has it.)
   */
  const editorPlace = shallowRef<'here' | ((lessonId: string, step: number) => void) | null>(null);

  /** Load the lessons and the examples and the files they use. Called once at the start of the application. */
  function init(a: LessonAssets): void {
    assets = a;
    try {
      lessons.value = allLessons();
      examples.value = allExamples();
    } catch (e) {
      message.value = `The lessons could not be read: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  /**
   * The lessons and the examples the panel offers: those on chips measured on a chip, all of them with the setting "Show unmeasured chips"
   * (ZADANI.md §1.1, P31 a); a lesson about the board editor only where there is one. A lesson that is hidden can still be opened by its id (a page of the documentation does).
   */
  const shownLessons = computed(() => lessons.value.filter((l) => (settings.showUnmeasured || boardIsMeasured(l.board)) && (!l.editor || inApplication() || editorPlace.value !== null)));
  const shownExamples = computed(() => (settings.showUnmeasured ? examples.value : examples.value.filter((e) => boardIsMeasured(e.board))));
  /** The example of every component of the board editor, and the boards that are not one of them. */
  const partExamples = computed(() =>
    PART_EXAMPLES.flatMap((p) => {
      const example = shownExamples.value.find((e) => e.id === p.board);
      return example === undefined ? [] : [{ ...p, name: componentDesc(p.type)!.name, example }];
    }),
  );
  /** The examples made from Arduino sketches, a section of their own (F16, R10). */
  const arduinoExamples = computed(() =>
    ARDUINO_EXAMPLES.flatMap((a) => {
      const example = shownExamples.value.find((e) => e.id === a.board);
      return example === undefined ? [] : [{ ...a, example }];
    }),
  );
  const boardExamples = computed(() => shownExamples.value.filter((e) => ![...PART_EXAMPLES, ...ARDUINO_EXAMPLES].some((p) => p.board === e.id)));

  const lesson = computed(() => lessons.value.find((l) => l.id === lessonId.value) ?? null);
  const step = computed<LessonStep | null>(() => (finished.value ? null : (lesson.value?.steps[stepIndex.value] ?? null)));

  /** "Show me" is on (a setting of the user, on by default): the anchor of the step is lit from the moment the step starts. */
  const highlightOn = computed(() => settings.guideHighlight);
  /** The anchor to light up now: the one of the step in progress, while the panel is open and "Show me" is on. */
  const highlight = computed<string | null>(() => (visible.value && view.value === 'lesson' && highlightOn.value ? (step.value?.anchor ?? null) : null));

  // ------------------------------------------------ what the conditions ask the board

  /** Answers of the board to what a condition needs and the stores do not hold: edges of nets, bytes of variables. */
  const edgeCounts = ref<Readonly<Record<string, number>>>({});
  const variableValues = ref<Readonly<Record<string, number>>>({});
  let refreshing = false;
  let refreshAgain = false;

  async function refreshNeeds(): Promise<void> {
    const st = step.value;
    if (st === null || !emu.connected) return;
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    const needs = needsOf(st.done);
    if (needs.nets.size === 0 && needs.variables.length === 0) return;
    refreshing = true;
    try {
      do {
        refreshAgain = false;
        if (needs.nets.size > 0) {
          const r = await emu.readWaveforms([...needs.nets], 0, emu.board?.timeNs ?? 0);
          const next = { ...edgeCounts.value };
          for (const w of r.nets) next[w.name] = w.edges.length;
          edgeCounts.value = next;
        }
        for (const v of needs.variables) {
          const sym = symbolAddress(chips.views.find((c) => c.chipId === v.chip)?.info?.symbols ?? [], v.symbol);
          if (sym === null) continue;
          const bytes = await emu.readMemory(v.chip, sym.addr, v.size);
          let x = 0;
          for (let i = v.size - 1; i >= 0; i--) x = x * 256 + (bytes[i] ?? 0);
          variableValues.value = { ...variableValues.value, [`${v.chip}|${v.symbol}|${v.size}`]: x };
        }
      } while (refreshAgain);
    } finally {
      refreshing = false;
    }
  }

  /** The state the conditions are evaluated on: the stores of the window. */
  const state: LessonState = {
    chip(chipId): ChipFacts | null {
      const v = chips.views.find((c) => c.chipId === chipId);
      if (v === undefined || v.state === null) return null;
      return { state: v.state.state, haltReason: v.state.haltReason, regs: v.state.regs, breakpoints: v.state.breakpoints, console: v.console, lines: v.lines, symbols: v.info?.symbols ?? [] };
    },
    boardRunning: () => emu.board?.running === true,
    boardTimeNs: () => emu.board?.timeNs ?? 0,
    speedMode: () => emu.board?.mode ?? 'realtime',
    timeline: () => emu.board?.timeline ?? null,
    pinLevel(pin) {
      const dot = pin.indexOf('.');
      const p = chips.pins.find((c) => c.chipId === pin.slice(0, dot))?.pins.find((x) => x.name === pin.slice(dot + 1));
      return p === undefined ? null : p.level;
    },
    component: (id) => chips.components.find((c) => c.id === id) ?? null,
    componentsOn(type, pin) {
      const dot = pin.indexOf('.');
      const net = chips.pins.find((c) => c.chipId === pin.slice(0, dot))?.pins.find((x) => x.name === pin.slice(dot + 1))?.net;
      return net === undefined ? [] : chips.components.filter((c) => c.type === type && c.net === net);
    },
    netEdges: (net) => edgeCounts.value[net] ?? null,
    variable: (chipId, symbol, size) => variableValues.value[`${chipId}|${symbol}|${size}`] ?? null,
    panelOpen: (panel) => settings.isOpen(panel, chips.current?.chipId ?? null),
    selectedChip: () => chips.current?.chipId ?? null,
    analyzerNets: () => analyzer.selected,
  };

  /** Does the condition of the current step hold? */
  const stepDone = computed(() => step.value !== null && evaluate(step.value.done, state));

  // ------------------------------------------------ moving through the lesson

  function saveProgress(): void {
    if (lessonId.value !== null) settings.setLessonProgress(lessonId.value, { step: stepIndex.value, done: finished.value });
  }

  /** A step the user went back to: its condition holds already, and the guide does not push on until the user moves (or the condition lapses and comes back). */
  let holdIndex = -1;
  let autoTimer: ReturnType<typeof setTimeout> | null = null;

  /** The guide goes on from step `from` once the condition holds: at once, or after `autoAdvanceMs` so that the user sees the step done. */
  function scheduleAuto(from: number): void {
    if (autoTimer !== null) clearTimeout(autoTimer);
    autoTimer = null;
    // a step that waits for Next (`advance: manual`) shows it is done, the user moves on
    if (suppressAuto || holdIndex === from || lesson.value?.steps[from]?.advance === 'manual') return;
    if (autoAdvanceMs.value <= 0) advanceFrom(from);
    else autoTimer = setTimeout(() => stepDone.value && stepIndex.value === from && advanceFrom(from), autoAdvanceMs.value);
  }

  /** Go on from step `from` (a no-op when the lesson is no longer at that step: the auto-advance and a click may both ask). */
  function advanceFrom(from: number): void {
    const l = lesson.value;
    if (l === null || finished.value || stepIndex.value !== from) return;
    holdIndex = -1;
    if (from + 1 >= l.steps.length) finished.value = true;
    else stepIndex.value = from + 1;
    saveProgress();
    // a step whose condition holds already when it starts (the user has done it) is done at once
    if (!finished.value && stepDone.value) scheduleAuto(stepIndex.value);
  }
  const next = (): void => advanceFrom(stepIndex.value);
  function back(): void {
    // hold the step before the guide moves to it: the watcher of the condition runs synchronously with the change
    holdIndex = finished.value ? stepIndex.value : Math.max(0, stepIndex.value - 1);
    if (finished.value) finished.value = false;
    else if (stepIndex.value > 0) stepIndex.value--;
    saveProgress();
  }

  watch(
    stepDone,
    (done) => {
      if (!done) {
        if (autoTimer !== null) clearTimeout(autoTimer);
        autoTimer = null;
        if (holdIndex === stepIndex.value) holdIndex = -1; // the condition lapsed: it is a new chance
        return;
      }
      scheduleAuto(stepIndex.value);
    },
    { flush: 'sync' },
  );

  // what the board has to answer is asked again whenever the board moves or the step changes
  watch(
    () => [emu.board?.timeNs, emu.board?.running, step.value?.id, emu.connected] as const,
    () => void refreshNeeds(),
    { flush: 'sync' },
  );

  // ------------------------------------------------ doing what a step says

  /** One action of a reference solution, through the same actions the user's clicks use. */
  function perform(a: SolutionAction): void {
    switch (a.do) {
      case 'send': {
        const c = a.command as unknown as EmuCommand & { chipId?: string; timeNs?: number };
        // a time jump goes through the guard of the window (one at a time)
        if (c.type === 'stepBack') emu.stepBack(c.chipId!);
        else if (c.type === 'reverseContinue') emu.reverseContinue();
        else if (c.type === 'seek') emu.seek(c.timeNs!);
        else emu.send(c);
        break;
      }
      case 'breakAtLine': {
        const v = chips.views.find((c) => c.chipId === a.chip);
        for (const addr of lineAddresses(v?.lines ?? null, a.line)) emu.setBreakpoint(a.chip, addr, true);
        break;
      }
      case 'breakAtSymbol': {
        const s = symbolAddress(chips.views.find((c) => c.chipId === a.chip)?.info?.symbols ?? [], a.symbol);
        if (s !== null) emu.setBreakpoint(a.chip, s.addr, true);
        break;
      }
      case 'seek': {
        const t = emu.board?.timeline;
        if (t?.enabled) emu.seek(Math.round(t.startNs + a.fraction * (t.endNs - t.startNs)));
        break;
      }
      case 'selectChip':
        chips.selected = a.chip;
        break;
      case 'applyBoard':
        // what Apply of the board editor does: the programs stay in the chips
        void emu.boardGet().then((r) => r.board && emu.boardApply({ text: JSON.stringify(a.board), file: null, unsaved: true, programs: r.board.programs }));
        break;
      case 'openPanel':
        settings.setOpen(a.panel, true, chips.current?.chipId ?? null);
        break;
      case 'showNets':
        for (const n of a.nets) if (!analyzer.selected.includes(n)) analyzer.toggle(n);
        void analyzer.refresh();
        break;
    }
  }

  /** "Do it for me": what the user would do in this step. */
  function doIt(): void {
    const st = step.value;
    if (st === null) return;
    for (const a of st.solution) perform(a);
  }

  /** "Show me": light up the anchor of the step. */
  function showMe(): void {
    settings.setGuideHighlight(true);
  }
  const hideHighlight = (): void => settings.setGuideHighlight(false);

  /** Default waiter: the condition becomes true by itself while the board runs. */
  const realWaiter: Waiter = (pred, timeoutMs = 60_000) =>
    new Promise((resolve) => {
      if (pred()) return resolve(true);
      const timer = setTimeout(() => {
        stop();
        resolve(false);
      }, timeoutMs);
      const stop = watch(pred, (v) => {
        if (v) {
          clearTimeout(timer);
          stop();
          resolve(true);
        }
      });
    });

  /**
   * Bring the lesson to step `to`: for every step before it do what the solution says and wait until the step is done. "Continue" of a lesson that was
   * left half way uses it (the board is a fresh one), and the tests walk the whole lesson with it. Returns the message of a step that did not complete.
   */
  async function fastForward(to: number, wait: Waiter = realWaiter): Promise<string | null> {
    suppressAuto = true;
    try {
      while (stepIndex.value < to && !finished.value) {
        const i = stepIndex.value;
        const st = lesson.value!.steps[i]!;
        doIt();
        if (!(await wait(() => stepDone.value))) return `Step ${i + 1} ("${st.title}") did not complete`;
        advanceFrom(i);
      }
      return null;
    } finally {
      suppressAuto = false;
    }
  }

  // ------------------------------------------------ opening lessons and examples

  async function readAssets(firmware: ReadonlyArray<{ chipId: string; name: string }>, sourceNames: readonly string[]) {
    if (assets === null) throw new Error('the guide has no files to open a board from');
    const fw = await Promise.all(
      firmware.map(async (f) => {
        const bytes = await assets!.firmware(f.name);
        return { chipId: f.chipId, name: f.name, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
      }),
    );
    const own = await Promise.all(sourceNames.map(async (name) => ({ name, text: await assets!.source(name) })));
    // the library code (start-up, Delay_Ms, printf) is shown too, on any computer (LessonAssets.library)
    const sketches = [...new Set(firmware.flatMap((f) => sketchOf(f.name) ?? []))];
    const sources = [...own, ...(await assets.library()), ...(await Promise.all(sketches.map((s) => assets!.arduino(s)))).flat()];
    return { fw, sources };
  }

  /** Start a lesson on a fresh board (`from` > 0: continue, the steps before it are done for the user at the top speed). */
  async function openLesson(id: string, from = 0): Promise<void> {
    const l = lessons.value.find((x) => x.id === id);
    if (l === undefined) return;
    if (l.editor && typeof editorPlace.value === 'function') return editorPlace.value(id, from);
    message.value = null;
    loading.value = true;
    try {
      const { fw, sources } = await readAssets(boardFirmware(l.board), l.sources);
      lessonId.value = id;
      holdIndex = -1;
      stepIndex.value = 0;
      finished.value = false;
      edgeCounts.value = {};
      variableValues.value = {};
      view.value = 'lesson';
      const generation = emu.boardGeneration;
      emu.openBoard(l.boardText, fw, sources);
      emu.setSpeed(l.speed === 'max' ? 'max' : 'realtime');
      if (from > 0) {
        emu.setSpeed('max');
        // the solutions look up lines and symbols in the programs of the chips: the board has to be there first
        await realWaiter(() => emu.boardGeneration > generation && chips.views.some((v) => v.info !== null), 10_000);
        const problem = await fastForward(Math.min(from, l.steps.length - 1));
        emu.setSpeed(l.speed === 'max' ? 'max' : 'realtime');
        if (problem !== null) message.value = problem;
      }
      saveProgress();
    } catch (e) {
      message.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  /** Open the board of a lesson without starting the lesson (a page of the documentation that shows the board to try things out). */
  async function openLessonBoard(id: string): Promise<void> {
    const l = lessons.value.find((x) => x.id === id);
    if (l === undefined) {
      message.value = `no lesson ${id}`;
      return;
    }
    message.value = null;
    loading.value = true;
    try {
      const { fw, sources } = await readAssets(boardFirmware(l.board), l.sources);
      lessonId.value = null;
      finished.value = false;
      view.value = 'lessons';
      emu.openBoard(l.boardText, fw, sources);
      emu.setSpeed(l.speed === 'max' ? 'max' : 'realtime');
    } catch (e) {
      message.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  /** Open the board of an example of the gallery (no lesson). */
  async function openExample(ex: Example): Promise<void> {
    message.value = null;
    loading.value = true;
    try {
      const { fw, sources } = await readAssets(boardFirmware(ex.board), []);
      lessonId.value = null;
      finished.value = false;
      emu.openBoard(ex.boardText, fw, sources);
      view.value = 'examples';
    } catch (e) {
      message.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  function closeLesson(): void {
    lessonId.value = null;
    view.value = 'lessons';
  }

  function resetProgress(id?: string): void {
    if (id === undefined) settings.resetLessons();
    else settings.setLessonProgress(id, null);
  }

  const progressOf = (id: string): { step: number; done: boolean } | null => settings.lessonProgress[id] ?? null;

  return {
    editorPlace,
    lessons, examples, shownLessons, shownExamples, partExamples, arduinoExamples, boardExamples, visible, view, lessonId, lesson, step, stepIndex, finished, stepDone, highlight, highlightOn, loading, message, autoAdvanceMs,
    init, openLesson, openLessonBoard, openExample, closeLesson, next, back, doIt, showMe, hideHighlight, fastForward, resetProgress, progressOf, anchorName,
  };
});
