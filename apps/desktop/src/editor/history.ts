// Steps of the board editor: every edit is one entry with the document before and after it, so that a step back always gives exactly what was there.
import type { EditorDoc } from './document';

export interface Step {
  /** What was done, for the user. */
  readonly label: string;
  readonly before: EditorDoc;
  readonly after: EditorDoc;
}

export interface History {
  readonly doc: EditorDoc;
  readonly past: readonly Step[];
  readonly future: readonly Step[];
}

/** More than anybody goes back; a step shares with the others everything it did not change. */
const LIMIT = 500;

export const startHistory = (doc: EditorDoc): History => ({ doc, past: [], future: [] });

/** An edit; the same document is no step. */
export function commit(h: History, label: string, after: EditorDoc): History {
  if (after === h.doc) return h;
  return { doc: after, past: [...h.past.slice(-(LIMIT - 1)), { label, before: h.doc, after }], future: [] };
}

export function undo(h: History): History {
  const s = h.past[h.past.length - 1];
  return s === undefined ? h : { doc: s.before, past: h.past.slice(0, -1), future: [s, ...h.future] };
}

export function redo(h: History): History {
  const s = h.future[0];
  return s === undefined ? h : { doc: s.after, past: [...h.past, s], future: h.future.slice(1) };
}
