import { ref } from 'vue';
import { defineStore } from 'pinia';
import { parseTheme, type Theme } from '../../../shared/theme';

const LOCAL_KEY = 'ch32v003-emulator-settings';

export interface LessonProgress {
  readonly step: number;
  readonly done: boolean;
}

/**
 * Settings of the user's interface. The Electron app keeps them in `emulator-settings.json` next to the application (main process); in a plain
 * browser (the mock) they live in `localStorage`. Every panel is open until the user folds it.
 */
export const useSettingsStore = defineStore('settings', () => {
  /** Ids of the folded panels of this window. */
  const folded = ref<readonly string[]>([]);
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
  const loaded = ref(false);
  /** Where the folded panels of this window are kept. */
  let foldedKey = 'foldedPanels';

  /** `chipId`: this is the window of that chip (M35). It keeps its own folded panels, the first time those of the main window. */
  async function load(chipId: string | null = null): Promise<void> {
    if (chipId !== null) foldedKey = `foldedPanels@${chipId}`;
    let data: Record<string, unknown> = {};
    try {
      const host = window.emuHost?.settings;
      if (host) data = await host.get();
      else data = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, unknown>;
    } catch {
      /* no stored settings: the defaults */
    }
    const f = data[foldedKey] ?? data['foldedPanels'];
    if (Array.isArray(f)) folded.value = f.filter((x): x is string => typeof x === 'string');
    if (chipId !== null && data[foldedKey] === undefined) save({ [foldedKey]: [...folded.value] });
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
    theme.value = parseTheme(data['theme']);
    showUnmeasured.value = data['showUnmeasured'] === true;
    askWhenBusy.value = data['askWhenBusy'] !== false;
    loaded.value = true;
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

  const isOpen = (id: string): boolean => !folded.value.includes(id);

  function setOpen(id: string, open: boolean): void {
    const rest = folded.value.filter((x) => x !== id);
    folded.value = open ? rest : [...rest, id];
    save({ [foldedKey]: [...folded.value] });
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

  return { theme, setTheme, showUnmeasured, setShowUnmeasured, askWhenBusy, setAskWhenBusy, folded, loaded, load, isOpen, setOpen, lessonProgress, guideHighlight, setGuideHighlight, setLessonProgress, resetLessons };
});
