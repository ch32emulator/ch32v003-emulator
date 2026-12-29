// The drawing of the board editor kept in the browser between visits of the site (faze/F14-schema-a-web.md, M37, R4). IndexedDB, because the programs of
// the chips belong to it. It is kept in the format of a board file, which stays readable for ever, not as the insides of the editor.
import type { BoardPayload } from '@ch32v003/core';

export interface KeptDraft {
  readonly format: 1;
  readonly board: BoardPayload;
  /** `Date.now()` of the last change. */
  readonly at: number;
}
export interface DraftStorage {
  read(): Promise<KeptDraft | null>;
  write(draft: KeptDraft): Promise<void>;
  remove(): Promise<void>;
}

const DATABASE = 'ch32v003-emulator';
const STORE = 'editor';
const KEY = 'draft';

function done<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB'));
  });
}

/** Rejects where there is no storage (a window without a history in some browsers, storage switched off). */
export function browserDrafts(): DraftStorage {
  let database: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(DATABASE, 1);
      r.onupgradeneeded = () => void r.result.createObjectStore(STORE);
      r.onblocked = () => reject(new Error('IndexedDB is blocked'));
      done(r).then(resolve, reject);
    });
    return database;
  };
  const change = async (what: (s: IDBObjectStore) => void): Promise<void> => {
    const t = (await open()).transaction(STORE, 'readwrite');
    what(t.objectStore(STORE));
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error ?? new Error('IndexedDB')); // (also when the disk is full)
    });
  };
  return {
    async read() {
      const d = (await done((await open()).transaction(STORE).objectStore(STORE).get(KEY))) as Partial<KeptDraft> | undefined;
      return d?.format === 1 && typeof d.at === 'number' && typeof d.board?.text === 'string' && Array.isArray(d.board.programs) ? (d as KeptDraft) : null;
    },
    write: (draft) => change((s) => void s.put(draft, KEY)),
    remove: () => change((s) => void s.delete(KEY)),
  };
}
