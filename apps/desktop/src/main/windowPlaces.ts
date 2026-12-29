// Where the window of a chip was when it was last open (faze/F14-schema-a-web.md, M35, U3), per name of the chip. Kept in the settings of the
// application under a key only the main process writes. Under Wayland a window neither knows nor sets its position (tried with Electron 45 and GNOME):
// there only the size and the maximised state come back.
export const PLACES_KEY = 'windowPlaces';

export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** The place of the window that is not maximised, and whether it was. */
export interface WindowPlace extends Area {
  readonly maximized: boolean;
}

/** This much of the title bar has to be on a display, so that the user can take the window and move it (px). */
const GRIP = { width: 100, height: 15 };
const TITLE_BAR = 30;
const SMALLEST = { width: 300, height: 200 };

type Settings = Readonly<Record<string, unknown>>;

function placesOf(settings: Settings): Readonly<Record<string, unknown>> {
  const all = settings[PLACES_KEY];
  return typeof all === 'object' && all !== null && !Array.isArray(all) ? (all as Record<string, unknown>) : {};
}

/** The remembered place of the window of the chip; null: none, or not one (the file can be edited). */
export function placeOf(settings: Settings, chipId: string): WindowPlace | null {
  const places = placesOf(settings);
  const p = Object.hasOwn(places, chipId) ? (places[chipId] as Partial<Record<keyof WindowPlace, unknown>> | null) : null;
  if (typeof p !== 'object' || p === null) return null;
  const { x, y, width, height } = p;
  if (![x, y, width, height].every((v) => Number.isSafeInteger(v))) return null;
  return { x: x as number, y: y as number, width: width as number, height: height as number, maximized: p.maximized === true };
}

/** The patch of the settings with the place of this window, or null when nothing has changed. */
export function placePatch(settings: Settings, chipId: string, place: WindowPlace): Record<string, unknown> | null {
  const old = placeOf(settings, chipId);
  if (old !== null && (Object.keys(place) as Array<keyof WindowPlace>).every((k) => old[k] === place[k])) return null;
  return { [PLACES_KEY]: { ...placesOf(settings), [chipId]: place } };
}

const overlap = (a: number, aLength: number, b: number, bLength: number): number => Math.min(a + aLength, b + bLength) - Math.max(a, b);

/** Where to open the window: the same place when it can be reached on a display that is connected, else the middle of the primary one. */
export function fitPlace(place: Area, displays: readonly Area[], primary: Area): Area {
  const on = displays.find((d) => overlap(place.x, place.width, d.x, d.width) >= GRIP.width && overlap(place.y, TITLE_BAR, d.y, d.height) >= GRIP.height);
  const d = on ?? primary;
  const width = Math.min(Math.max(place.width, SMALLEST.width), d.width);
  const height = Math.min(Math.max(place.height, SMALLEST.height), d.height);
  if (on !== undefined) return { x: place.x, y: place.y, width, height };
  return { x: d.x + Math.round((d.width - width) / 2), y: d.y + Math.round((d.height - height) / 2), width, height };
}
