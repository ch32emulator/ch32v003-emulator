// M35: every window saves only what it has changed, the window of a chip has its own folded panels, and it opens where it was.
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fitPlace, placeOf, placePatch } from '../src/main/windowPlaces';
import { useSettingsStore } from '../src/renderer/src/stores/settings';

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };

describe('settings of several windows', () => {
  let stored: Record<string, unknown>;
  const open = async (chipId: string | null = null): Promise<ReturnType<typeof useSettingsStore>> => {
    setActivePinia(createPinia());
    const s = useSettingsStore();
    await s.load(chipId);
    return s;
  };
  beforeEach(() => {
    stored = {};
    g.window = { emuHost: { settings: { get: () => Promise.resolve(structuredClone(stored)), set: (patch: Record<string, unknown>) => void (stored = { ...stored, ...structuredClone(patch) }) } } };
  });
  afterEach(() => {
    delete g.window;
    delete g.localStorage;
  });

  it('what each of two windows changes stays', async () => {
    const a = await open();
    const b = await open();
    a.setTheme('dark');
    b.setAskWhenBusy(false);
    a.setOpen('pins', false);
    b.setLessonProgress('01-first-run', { step: 2, done: false });
    expect(stored).toEqual({ theme: 'dark', askWhenBusy: false, foldedPanels: ['pins'], lessonProgress: { '01-first-run': { step: 2, done: false } } });
  });

  it('the window of a chip takes over the folded panels of the main window once, then each has its own', async () => {
    stored = { foldedPanels: ['pins'], theme: 'dark' }; // the file of version 1.3.0
    const main = await open();
    expect([main.isOpen('pins'), main.isOpen('memory'), main.theme]).toEqual([false, true, 'dark']);
    const a = await open('a');
    expect(a.isOpen('pins')).toBe(false);
    a.setOpen('memory', false);
    main.setOpen('pins', true);
    main.setOpen('console', false);
    const b = await open('b');
    b.setOpen('registers', false);
    expect(stored).toMatchObject({ foldedPanels: ['console'], 'foldedPanels@a': ['pins', 'memory'], 'foldedPanels@b': ['console', 'registers'] });
    expect((await open('a')).folded).toEqual(['pins', 'memory']);
    expect((await open()).folded).toEqual(['console']);
  });

  it('a browser keeps what is stored already, too', async () => {
    let text = '{ "theme": "dark" }';
    g.window = {};
    g.localStorage = { getItem: () => text, setItem: (_key: string, value: string) => (text = value) };
    (await open()).setOpen('pins', false);
    expect(JSON.parse(text)).toEqual({ theme: 'dark', foldedPanels: ['pins'] });
  });
});

describe('the place of the window of a chip', () => {
  const left = { x: 0, y: 0, width: 1920, height: 1040 };
  const right = { x: 1920, y: 0, width: 1280, height: 1000 };
  const place = { x: 2000, y: 100, width: 700, height: 500, maximized: true };

  it('is kept per name of the chip, and written only when it changes', () => {
    const settings = { theme: 'dark', ...placePatch({}, 'a', place) };
    expect(placeOf(settings, 'a')).toEqual(place);
    expect(placeOf(settings, 'b')).toBeNull();
    expect(placeOf(settings, 'constructor')).toBeNull();
    expect(placePatch(settings, 'a', { ...place })).toBeNull();
    const two = { ...settings, ...placePatch(settings, 'b', { ...place, maximized: false }) };
    expect([placeOf(two, 'a')?.maximized, placeOf(two, 'b')?.maximized]).toEqual([true, false]);
  });

  it('that is not one is passed over', () => {
    for (const bad of [null, 1, [], { a: null }, { a: 'x' }, { a: { x: 1, y: 2, width: '3', height: 4 } }, { a: { x: 1.5, y: 2, width: 3, height: 4 } }]) expect(placeOf({ windowPlaces: bad }, 'a')).toBeNull();
  });

  it('is the same on the display where it was, also when a part of the window is outside', () => {
    expect(fitPlace(place, [left, right], left)).toEqual({ x: 2000, y: 100, width: 700, height: 500 });
    expect(fitPlace({ ...place, x: 3080 }, [left, right], left).x).toBe(3080);
    expect(fitPlace({ ...place, x: -7, y: 0 }, [left], left)).toMatchObject({ x: -7, y: 0 });
  });

  it('is in the middle of the primary display when its display is gone or its title bar cannot be reached', () => {
    const middle = { x: 610, y: 270, width: 700, height: 500 };
    expect(fitPlace(place, [left], left)).toEqual(middle);
    expect(fitPlace({ ...place, x: 100, y: -200 }, [left], left)).toEqual(middle);
    expect(fitPlace({ ...place, x: 100, y: 1035 }, [left], left)).toEqual(middle);
    expect(fitPlace({ ...place, x: 1900 }, [left], left)).toEqual(middle);
  });

  it('fits on the display', () => {
    expect(fitPlace({ x: 10, y: 10, width: 5000, height: 10 }, [left], left)).toEqual({ x: 10, y: 10, width: 1920, height: 200 });
  });
});
