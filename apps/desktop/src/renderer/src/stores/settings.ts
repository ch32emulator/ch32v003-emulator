import { ref } from 'vue';
import { defineStore } from 'pinia';
import { inApplication } from '../lib/host';
import { PANEL_VIEW } from '../../../shared/ipc';
import { parseTheme, type Theme } from '../../../shared/theme';

const LOCAL_KEY = 'ch32v003-emulator-settings';

/** The panels that belong to a chip: they are folded for each chip, not for a window (M35). The others belong to the board. */
const CHIP_PANELS: ReadonlySet<string> = new Set(['console', 'serial', 'source', 'disasm', 'registers', 'pins', 'peripherals', 'memory']);
const FOLDED = 'foldedPanels';
const FOLDED_OF = `${FOLDED}@`;

/** What the user has chosen in the panels of a chip. It goes with the chip into its own window and back, and ends with the board; it is not saved. */
export interface PanelView {
  /** Source: the file that is shown, and whether it follows the pc. */
  readonly file?: string | null;
  readonly follow?: boolean;
  /** Memory: the address or the symbol. */
  readonly memory?: string;
  /** Peripherals: the one that is shown, and whether it is read all the time. */
  readonly peripheral?: string;
  readonly live?: boolean;
  /** Console, serial monitor (its own name instead of that of the chip): all the output. */
  readonly showAll?: boolean;
  /** Serial monitor: what ends a line that is sent, and whether every line has its board time. */
  readonly lineEnd?: 'none' | 'lf' | 'cr' | 'crlf';
  readonly times?: boolean;
}

export interface LessonProgress {
  readonly step: number;
  readonly done: boolean;
}

/**
 * Settings of the user's interface. The Electron app keeps them in `emulator-settings.json` next to the application (main process); in a plain
 * browser (the mock) they live in `localStorage`. Every panel is open until the user folds it.
 */
export const useSettingsStore = defineStore('settings', () => {
  /** Ids of the folded panels: those of the board, and those of a chip nobody has folded anything for yet (as they were folded last). */
  const folded = ref<readonly string[]>([]);
  /** Per name of the chip: its folded panels, in whichever window it is shown. */
  const foldedOf = ref<Readonly<Record<string, readonly string[]>>>({});
  const panelViews = ref<Readonly<Record<string, PanelView>>>({});
  /** Progress in the lessons (M17): per lesson id the step the user has reached (0-based) and whether the lesson was finished. */
  const lessonProgress = ref<Readonly<Record<string, LessonProgress>>>({});
  /** "Show me" is on: the element a step is about is highlighted from the start of the step (the user can switch it off). */
  const guideHighlight = ref(true);
  /** Colours of the application (shared/theme.ts); only the application has the switch, the documentation site has its own. */
  const theme = ref<Theme>('system');
  /**
   * The parts, the lesson and the example boards of chips that were not measured on a chip (CH32V00x) are offered (ZADANI.md §1.1, P30 a; off by
   * default). A board file with such a chip opens either way (`shared/measured.ts`).
   */
  const showUnmeasured = ref(false);
  /** Pause a board that is too busy for the window and ask (M33, R3). */
  const askWhenBusy = ref(true);
  /** Height of the drawing in the Board panel (pixels) when the user has pulled its edge; null: it follows the board (M36). */
  const boardHeight = ref<number | null>(null);
  const loaded = ref(false);

  /** `chipId`: this is the window of that chip (M35). From now on it has its own folded panels: what is folded in the main window is about another one. */
  async function load(chipId: string | null = null): Promise<void> {
    let data: Record<string, unknown> = {};
    try {
      const host = window.emuHost?.settings;
      if (host) data = await host.get();
      else data = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, unknown>;
    } catch {
      /* no stored settings: the defaults */
    }
    take(data);
    window.emuHost?.settings.onChange?.(take); // another window has changed something
    if (chipId !== null && foldedOf.value[chipId] === undefined) saveFolded(chipId, foldedIn(chipId));
    loaded.value = true;
  }

  const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);

  /** Takes over the settings that are in `data`; the others stay. */
  function take(data: Readonly<Record<string, unknown>>): void {
    folded.value = strings(data[FOLDED]) ?? folded.value;
    for (const [key, value] of Object.entries(data)) {
      const list = key.startsWith(FOLDED_OF) ? strings(value) : null;
      if (list !== null) foldedOf.value = { ...foldedOf.value, [key.slice(FOLDED_OF.length)]: list };
      if (key.startsWith(PANEL_VIEW)) panelViews.value = { ...panelViews.value, [key.slice(PANEL_VIEW.length)]: (value ?? {}) as PanelView };
    }
    const lp = data['lessonProgress'];
    if (typeof lp === 'object' && lp !== null && !Array.isArray(lp)) {
      const out: Record<string, LessonProgress> = {};
      for (const [id, p] of Object.entries(lp as Record<string, unknown>)) {
        const q = p as { step?: unknown; done?: unknown };
        if (typeof q?.step === 'number' && q.step >= 0) out[id] = { step: Math.floor(q.step), done: q.done === true };
      }
      lessonProgress.value = out;
    }
    if (typeof data['guideHighlight'] === 'boolean') guideHighlight.value = data['guideHighlight'];
    const height = data['boardHeight'];
    if ('boardHeight' in data) boardHeight.value = typeof height === 'number' && height > 0 ? height : null;
    if ('theme' in data) theme.value = parseTheme(data['theme']);
    if ('showUnmeasured' in data) showUnmeasured.value = data['showUnmeasured'] === true;
    if ('askWhenBusy' in data) askWhenBusy.value = data['askWhenBusy'] !== false;
  }

  /** Saves only what this window has changed: what another window saved in the meantime stays. */
  function save(patch: Readonly<Record<string, unknown>>): void {
    try {
      const host = window.emuHost?.settings;
      if (host) host.set(patch);
      else localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as object), ...patch }));
    } catch {
      /* the setting is kept for this session only */
    }
  }

  const foldedIn = (chipId: string): readonly string[] => foldedOf.value[chipId] ?? folded.value.filter((id) => CHIP_PANELS.has(id));
  function saveFolded(chipId: string, list: readonly string[]): void {
    foldedOf.value = { ...foldedOf.value, [chipId]: list };
    save({ [FOLDED_OF + chipId]: [...list] });
  }

  /** `chipId`: the chip the panel belongs to, or the one that is shown; the panels of the board do not depend on it. */
  const isOpen = (id: string, chipId: string | null = null): boolean => !(chipId !== null && CHIP_PANELS.has(id) ? foldedIn(chipId) : folded.value).includes(id);

  function setOpen(id: string, open: boolean, chipId: string | null = null): void {
    const change = (list: readonly string[]): string[] => (open ? list.filter((x) => x !== id) : [...list.filter((x) => x !== id), id]);
    if (chipId !== null && CHIP_PANELS.has(id)) saveFolded(chipId, change(foldedIn(chipId)));
    folded.value = change(folded.value);
    save({ [FOLDED]: [...folded.value] });
  }

  function setPanelView(chipId: string, change: PanelView): void {
    const next = { ...panelViews.value[chipId], ...change };
    panelViews.value = { ...panelViews.value, [chipId]: next };
    if (inApplication()) save({ [PANEL_VIEW + chipId]: next });
  }
  /**
   * Another board: its chips are not the ones the choices were about, although they may have the same names. Every window hears of the board and
   * forgets for itself; the main one also tells the main process, which does not pass it on (another window may have made a new choice already).
   */
  function forgetPanelViews(): void {
    const ids = Object.keys(panelViews.value);
    panelViews.value = {};
    if (inApplication() && !window.emuHost!.panelOf && ids.length > 0) save(Object.fromEntries(ids.map((id) => [PANEL_VIEW + id, null])));
  }

  /** Remember how far the user is in a lesson (`id` null with `reset`: forget all lessons). */
  function setLessonProgress(id: string, progress: LessonProgress | null): void {
    const next = { ...lessonProgress.value };
    if (progress === null) delete next[id];
    else next[id] = progress;
    lessonProgress.value = next;
    save({ lessonProgress: { ...next } });
  }

  function resetLessons(): void {
    lessonProgress.value = {};
    save({ lessonProgress: {} });
  }

  function setGuideHighlight(on: boolean): void {
    guideHighlight.value = on;
    save({ guideHighlight: on });
  }

  function setTheme(t: Theme): void {
    theme.value = t;
    save({ theme: t });
  }

  function setShowUnmeasured(on: boolean): void {
    showUnmeasured.value = on;
    save({ showUnmeasured: on });
  }

  function setAskWhenBusy(on: boolean): void {
    askWhenBusy.value = on;
    save({ askWhenBusy: on });
  }

  function setBoardHeight(height: number | null): void {
    boardHeight.value = height;
    save({ boardHeight: height });
  }

  return { boardHeight, setBoardHeight, theme, setTheme, showUnmeasured, setShowUnmeasured, askWhenBusy, setAskWhenBusy, folded, foldedOf, loaded, load, isOpen, setOpen, panelViews, setPanelView, forgetPanelViews, lessonProgress, guideHighlight, setGuideHighlight, setLessonProgress, resetLessons };
});
