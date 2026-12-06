// Immutable pages shared by the snapshots of a board (ZADANI.md §7.1, M19).
//
// A snapshot of a memory (SRAM, flash) or of a packed state (snapshot/state.ts) is a complete TABLE of references to immutable pages.
// A page that did not change since the previous snapshot is not copied: both tables refer to the same page. A restore copies the pages
// of ONE table; it never puts a chain of differences together, so its cost does not depend on how many snapshots there are or how old they
// are. Dropping a snapshot gives back only the pages nobody else refers to (reference counts).
//
// Pages live in slots of big chunks, not in an array object each (an array object costs about as much as a small page).
import type { StateReader, StateWriter, Stateful } from './state';

/** log2 of the page size. 256 B by the benchmark (docs/BENCHMARKS.md, M19). */
export const PAGE_SHIFT = 8;
export const PAGE_SIZE = 1 << PAGE_SHIFT;
const PAGE_WORDS = PAGE_SIZE >> 2;
const CHUNK_PAGES = 64;

/** Estimated memory of a table besides its references (object, array header, reference counts). */
const TABLE_OVERHEAD = 160;

export class PageStore {
  private readonly chunks: Int32Array[] = [];
  private refs = new Int32Array(CHUNK_PAGES);
  private free: number[] = [];
  /** Pages in use. */
  pages = 0;
  /** Memory of the live tables (bytes). */
  tableBytes = 0;

  /** Memory held by the live pages and tables (bytes). */
  get bytes(): number {
    return this.pages * PAGE_SIZE + this.tableBytes;
  }

  /** A new page with a copy of `src` from word `at` on; it has one reference. */
  alloc(src: Int32Array, at: number): number {
    if (this.free.length === 0) this.grow();
    const slot = this.free.pop()!;
    const c = this.chunks[(slot / CHUNK_PAGES) | 0]!;
    const base = (slot % CHUNK_PAGES) * PAGE_WORDS;
    const end = Math.min(src.length - at, PAGE_WORDS);
    for (let i = 0; i < end; i++) c[base + i] = src[at + i]!;
    for (let i = end; i < PAGE_WORDS; i++) c[base + i] = 0;
    this.refs[slot] = 1;
    this.pages++;
    return slot;
  }

  equals(slot: number, src: Int32Array, at: number): boolean {
    const c = this.chunks[(slot / CHUNK_PAGES) | 0]!;
    const base = (slot % CHUNK_PAGES) * PAGE_WORDS;
    const end = Math.min(src.length - at, PAGE_WORDS);
    for (let i = 0; i < end; i++) if (c[base + i] !== src[at + i]) return false;
    return true;
  }

  copyTo(slot: number, dst: Int32Array, at: number): void {
    const c = this.chunks[(slot / CHUNK_PAGES) | 0]!;
    const base = (slot % CHUNK_PAGES) * PAGE_WORDS;
    const end = Math.min(dst.length - at, PAGE_WORDS);
    for (let i = 0; i < end; i++) dst[at + i] = c[base + i]!;
  }

  retain(slot: number): void {
    this.refs[slot]!++;
  }

  release(slot: number): void {
    const n = --this.refs[slot]!;
    if (n > 0) return;
    if (n < 0) throw new Error('a page was released twice (bug)');
    this.free.push(slot);
    this.pages--;
  }

  private grow(): void {
    const first = this.chunks.length * CHUNK_PAGES;
    this.chunks.push(new Int32Array(CHUNK_PAGES * PAGE_WORDS));
    if (first + CHUNK_PAGES > this.refs.length) {
      const r = new Int32Array(this.refs.length * 2);
      r.set(this.refs);
      this.refs = r;
    }
    for (let i = CHUNK_PAGES - 1; i >= 0; i--) this.free.push(first + i);
  }
}

/** A complete table of pages; shared (reference counted) by the snapshots between which nothing changed. */
export class PageTable {
  private refs = 1;
  /** Takes over one reference to every page in `slots`. */
  constructor(
    private readonly store: PageStore,
    readonly slots: Int32Array,
  ) {
    store.tableBytes += TABLE_OVERHEAD + 4 * slots.length;
  }

  retain(): this {
    this.refs++;
    return this;
  }

  release(): void {
    if (--this.refs > 0) return;
    if (this.refs < 0) throw new Error('a page table was released twice (bug)');
    for (let i = 0; i < this.slots.length; i++) this.store.release(this.slots[i]!);
    this.store.tableBytes -= TABLE_OVERHEAD + 4 * this.slots.length;
  }

  /** Copy of the first `bytes` bytes (session file, tests). */
  toBytes(bytes: number): Uint8Array {
    const w = new Int32Array(this.slots.length * PAGE_WORDS);
    for (let i = 0; i < this.slots.length; i++) this.store.copyTo(this.slots[i]!, w, i * PAGE_WORDS);
    return new Uint8Array(w.buffer, 0, bytes).slice();
  }

  static fromBytes(store: PageStore, bytes: Uint8Array): PageTable {
    const w = new Int32Array((bytes.length + 3) >> 2);
    new Uint8Array(w.buffer).set(bytes);
    const slots = new Int32Array((bytes.length + PAGE_SIZE - 1) >> PAGE_SHIFT);
    for (let i = 0; i < slots.length; i++) slots[i] = store.alloc(w, i * PAGE_WORDS);
    return new PageTable(store, slots);
  }
}

/**
 * A live memory with a dirty flag per page. `table` is the last captured or restored image: a page whose flag is clear still equals it.
 * EVERY write to the memory must show: in the flag of its page (`markRange`) or in what `written` answers (asked once before the flags are
 * used; `Bus` derives it for SRAM from the decode cache).
 */
export class PagedMemory {
  readonly dirty: Uint8Array;
  private readonly words: Int32Array;
  private table: PageTable | null = null;
  private store: PageStore | null = null;

  constructor(
    buf: ArrayBuffer,
    private readonly written: ((off: number, len: number) => boolean) | null = null,
  ) {
    this.words = new Int32Array(buf);
    this.dirty = new Uint8Array((buf.byteLength + PAGE_SIZE - 1) >> PAGE_SHIFT).fill(1);
  }

  markRange(off: number, len: number): void {
    if (len > 0) this.dirty.fill(1, off >> PAGE_SHIFT, ((off + len - 1) >> PAGE_SHIFT) + 1);
  }

  markAll(): void {
    this.dirty.fill(1);
  }

  private collect(): void {
    const { written, dirty } = this;
    if (written !== null) for (let i = 0; i < dirty.length; i++) if (written(i << PAGE_SHIFT, PAGE_SIZE)) dirty[i] = 1;
  }

  /** The complete table of the present content (the caller owns one reference). Only pages that were written are looked at. */
  capture(store: PageStore): PageTable {
    if (this.store !== store) {
      this.table = null; // (another board: its tables mean nothing here)
      this.store = store;
    }
    this.collect();
    const dirty = this.dirty;
    const old = this.table;
    let slots: Int32Array | null = old === null ? new Int32Array(dirty.length) : null;
    for (let i = 0; i < dirty.length; i++) {
      if (old !== null && (dirty[i] === 0 || store.equals(old.slots[i]!, this.words, i * PAGE_WORDS))) {
        dirty[i] = 0;
        continue;
      }
      slots ??= old!.slots.slice();
      slots[i] = -1 - store.alloc(this.words, i * PAGE_WORDS); // (negative: a new page, its reference already counts)
      dirty[i] = 0;
    }
    if (slots === null) return old!.retain();
    for (let i = 0; i < slots.length; i++) {
      if (slots[i]! < 0) slots[i] = -1 - slots[i]!;
      else store.retain(slots[i]!);
    }
    old?.release();
    this.table = new PageTable(store, slots);
    return this.table.retain();
  }

  /** Put the content of `table` back; `changed(offset, length)` is called for every page that was written. */
  restore(store: PageStore, table: PageTable, changed: (off: number, len: number) => void): void {
    const old = this.store === store ? this.table : null;
    this.collect();
    const dirty = this.dirty;
    for (let i = 0; i < dirty.length; i++) {
      if (dirty[i] === 0 && old !== null && old.slots[i] === table.slots[i]) continue;
      store.copyTo(table.slots[i]!, this.words, i * PAGE_WORDS);
      dirty[i] = 0;
      changed(i << PAGE_SHIFT, PAGE_SIZE);
    }
    table.retain();
    old?.release();
    this.table = table;
    this.store = store;
  }
}

/** What the snapshots of one board share: the pages and the buffers of the packing. */
export interface SnapshotContext {
  readonly store: PageStore;
  readonly writer: StateWriter;
  readonly reader: StateReader;
}

/** The packed state of one object as a table of pages. */
export class StateImage {
  constructor(
    readonly table: PageTable,
    readonly length: number,
  ) {}
  retain(): this {
    this.table.retain();
    return this;
  }
  release(): void {
    this.table.release();
  }
}

/** Packs the state of one object into images that share the pages that did not change since the previous image. */
export class StateImager {
  private fixedLen = -1;
  private prev: StateImage | null = null;
  constructor(private readonly target: Stateful) {}

  capture(ctx: SnapshotContext): StateImage {
    const { store, writer } = ctx;
    if (this.fixedLen < 0) this.fixedLen = writer.measure(this.target);
    const length = writer.write(this.target, this.fixedLen);
    const pages = (length + PAGE_SIZE - 1) >> PAGE_SHIFT;
    const src = writer.tail(length, PAGE_SIZE);
    const prev = this.prev;
    const old = prev === null ? null : prev.table.slots;
    const reusable = old === null ? 0 : Math.min(old.length, pages);
    // the first page that differs (often none: then the previous image is the image)
    let first = 0;
    while (first < reusable && store.equals(old![first]!, src, first * PAGE_WORDS)) first++;
    if (prev !== null && first === pages && prev.length === length) return prev.retain();
    const slots = new Int32Array(pages);
    for (let i = 0; i < pages; i++) {
      if (i < first || (i > first && i < reusable && store.equals(old![i]!, src, i * PAGE_WORDS))) {
        slots[i] = old![i]!;
        store.retain(old![i]!);
      } else slots[i] = store.alloc(src, i * PAGE_WORDS);
    }
    prev?.release();
    this.prev = new StateImage(new PageTable(store, slots), length);
    return this.prev.retain();
  }

  restore(ctx: SnapshotContext, image: StateImage): void {
    const { store, reader, writer } = ctx;
    if (this.fixedLen < 0) this.fixedLen = writer.measure(this.target);
    reader.prepare(image.table.slots.length * PAGE_SIZE);
    const slots = image.table.slots;
    for (let i = 0; i < slots.length; i++) store.copyTo(slots[i]!, reader.i32a, i * PAGE_WORDS);
    reader.read(this.target, this.fixedLen);
    // the next image is likely to look like this one
    image.retain();
    this.prev?.release();
    this.prev = image;
  }
}
