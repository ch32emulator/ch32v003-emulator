// Session file (ZADANI.md §7.4, M15): a recording of a run that can be replayed exactly on another computer. It holds the
// configuration of the board (profile, seed and variations are part of it), the fingerprints of the firmware images, the timing
// model and the fingerprint of its table, the starting snapshot (the oldest checkpoint) and the journal of the inputs that came
// after it (UI, console, analog sources, device values, `load` and writes of a debugger). Format and version: docs/SESSION.md.
//
// This module is the format: types, validation, errors. The board builds and applies it (`Board.exportSession`, `Board.importSession`).

export const SESSION_FORMAT = 'ch32v003-session';
export const SESSION_FORMAT_VERSION = 18;

/** A session cannot be used: a wrong file, another version, other firmware or another timing table than the recording had. */
export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionError';
  }
}

/** What the session says about one chip. */
export interface SessionChip {
  readonly id: string;
  /** Part: chip and package (§5.13.2). */
  readonly part: string;
  /** Firmware the chip had at the start of the recording. */
  readonly firmware: {
    /** Name of the file the host loaded (for the message), '' when the board does not know it. */
    readonly name: string;
    readonly size: number;
    /** SHA-256 of the file (`file`) or of the 16 KB flash image (`flash`, when the board did not load the firmware through its API). */
    readonly sha256: string;
    readonly source: 'file' | 'flash';
    /** The file itself (Base64) when the session was exported with `embedFirmware`. */
    readonly embedded?: string;
  };
  /** Timing model and the fingerprint of its table (§5.11): a replay with another table gives another run. */
  readonly timing: { readonly model: 'instruction' | 'calibrated'; readonly tableHash: string };
  /** Fingerprint of the layout of the packed chip state (`Machine.stateLayout`). */
  readonly stateLayout: string;
}

export interface SessionFile {
  readonly format: typeof SESSION_FORMAT;
  readonly formatVersion: number;
  /** Who wrote the file (informative). */
  readonly writtenBy: string;
  /** `BoardConfig` as plain data (`encodeValue`): chips, nets, components, profile, seed, variations, scheduler, batch length. */
  readonly config: unknown;
  readonly chips: readonly SessionChip[];
  /** The starting point: the cut, and the state of the board there (`encodeValue` of the checkpoint body, flash images included). */
  readonly start: {
    readonly cut: { readonly timeNs: number; readonly index: number };
    readonly state: unknown;
    /** State of the net drivers before the start, before the first of `changes` (the history before it is not in the file): `"net:driver"` → drive state. */
    readonly bases: Readonly<Record<string, number>>;
    /** Changes shortly before the start that a receiver still reads (a character under way): `"net:driver"` → time, index, order, drive state, time, … */
    readonly changes: Readonly<Record<string, readonly number[]>>;
  };
  /** Inputs after the start, in order (`encodeValue`); each says the cut where it applies (`timeNs`, `cutIndex`, §7.1). */
  readonly journal: readonly unknown[];
  /** The furthest cut the recording reaches. */
  readonly end: { readonly timeNs: number; readonly index: number };
}

/** Check the shape of a parsed session file; throws `SessionError` with a message that says what is wrong. */
export function checkSession(data: unknown): SessionFile {
  if (typeof data !== 'object' || data === null) throw new SessionError('not a session file: the content is not an object');
  const d = data as Record<string, unknown>;
  if (d.format !== SESSION_FORMAT) throw new SessionError(`not a session file of this emulator (format "${String(d.format)}", expected "${SESSION_FORMAT}")`);
  if (d.formatVersion !== SESSION_FORMAT_VERSION) {
    throw new SessionError(`session file format version ${String(d.formatVersion)} is not supported by this build (it reads version ${SESSION_FORMAT_VERSION})`);
  }
  for (const k of ['config', 'chips', 'start', 'journal', 'end'] as const) if (d[k] === undefined) throw new SessionError(`session file is incomplete: "${k}" is missing`);
  if (!Array.isArray(d.chips) || !Array.isArray(d.journal)) throw new SessionError('session file is damaged: "chips" and "journal" must be lists');
  const start = d.start as Record<string, unknown>;
  if (typeof start !== 'object' || start === null || start.cut === undefined || start.state === undefined || start.bases === undefined || start.changes === undefined) throw new SessionError('session file is damaged: "start" has no cut, state or drivers');
  return data as SessionFile;
}

/** Text of a session file (JSON). */
export function sessionToText(s: SessionFile): string {
  return JSON.stringify(s);
}

/** Parse the text of a session file; throws `SessionError` for text that is not JSON or not a session. */
export function parseSession(text: string): SessionFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new SessionError(`not a session file: ${e instanceof Error ? e.message : String(e)}`);
  }
  return checkSession(data);
}
