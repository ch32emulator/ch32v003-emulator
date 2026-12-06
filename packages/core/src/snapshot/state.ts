// Compact state with a fixed layout (ZADANI.md §7.1, §1.2 bod 3, M19).
//
// Everything that has a state (CPU, scheduler, peripherals, components) describes it ONCE, in `visitState(a)`: a list of named, typed
// fields. The same method saves and loads, so the two cannot drift apart:
//
//   visitState(a: StateArchive): void {
//     this.ctlr = a.num('ctlr', this.ctlr);
//     a.f64s('scanNs', this.scanNs);          // arrays of a fixed length are filled in place
//     this.input = a.list('input', this.input); // a list of a variable length
//   }
//
// `StateWriter` puts the fields into a buffer: fields of a fixed size at offsets that never change for one object (so that consecutive
// images can share the pages that did not change, snapshot/pages.ts), lists of a variable length behind them. `StateReader` reads them
// back. The SCHEMA (names, types, lengths) is recorded by the writer on demand; the readable description (`describeState`, tests, the
// UI of a debugger) and the fingerprint of the layout in a session file are generated from it.

export type FieldType = 'f64' | 'i32' | 'u32' | 'i8' | 'u8' | 'bool';

/** One field of the layout. `length` −1: a list of a variable length (its length is in the fixed part, its items in the variable part). */
export interface StateField {
  /** Path of the field: `usart.statr`. */
  readonly name: string;
  readonly type: FieldType;
  /** `scalar`: one value; `array`: a fixed number of items; `list`: a variable number. */
  readonly kind: 'scalar' | 'array' | 'list';
  readonly length: number;
}

export interface StateArchive {
  /** True while a state is being loaded (derived values must be recomputed afterwards). */
  readonly loading: boolean;
  /** A number, exactly (64 bits: registers, cycles, times, Infinity). */
  num(name: string, v: number): number;
  /** An integer 0…255. */
  u8(name: string, v: number): number;
  /** An integer −128…127. */
  i8(name: string, v: number): number;
  bool(name: string, v: boolean): boolean;
  /** Arrays of a fixed length, loaded in place. */
  f64s(name: string, v: Float64Array | number[]): void;
  i32s(name: string, v: Int32Array): void;
  u32s(name: string, v: Uint32Array): void;
  i8s(name: string, v: Int8Array | number[]): void;
  u8s(name: string, v: Uint8Array | number[]): void;
  /** Lists of a variable length: returns the list to use (a new one when loading). */
  list(name: string, v: readonly number[]): number[];
  byteList(name: string, v: readonly number[]): number[];
  /** The first `n` items of a growing typed array as a list of a variable length; a load returns the items, the owner puts them back. */
  head(name: string, v: Float64Array | Int32Array, n: number): number[] | null;
  /** A nested object. */
  part(name: string, p: Stateful): void;
}

export interface Stateful {
  visitState(a: StateArchive): void;
}

const WIDTH: Readonly<Record<FieldType, number>> = { f64: 8, i32: 4, u32: 4, i8: 1, u8: 1, bool: 1 };

/** A value does not fit the declared type of its field: a bug of the layout, never silently truncated. */
function misfit(name: string, type: string, v: unknown): never {
  throw new Error(`state field "${name}": ${String(v)} does not fit ${type}`);
}

export class StateWriter implements StateArchive {
  readonly loading = false;
  private buf = new ArrayBuffer(8192);
  u8a = new Uint8Array(this.buf);
  i32a = new Int32Array(this.buf);
  private i8a = new Int8Array(this.buf);
  private u32a = new Uint32Array(this.buf);
  private f64a = new Float64Array(this.buf);
  /** Write position in the fixed part, its end (the variable part starts there) and the position in the variable part. */
  private p = 0;
  private fixedEnd = 0;
  private q = 0;
  /** Recorded layout (null: not recorded). */
  private rec: StateField[] | null = null;
  private prefix = '';

  /** Write the state of `target`; `fixedLen` is the size of its fixed part (`measure`). Returns the length of the image in bytes. */
  write(target: Stateful, fixedLen: number): number {
    this.begin(fixedLen);
    target.visitState(this);
    return this.end();
  }

  /** The words of the image just written, with zeros behind its `length` bytes up to a multiple of `page`. */
  tail(length: number, page: number): Int32Array {
    const end = Math.ceil(length / page) * page;
    this.ensure(end);
    this.u8a.fill(0, length, end);
    return this.i32a;
  }

  /** Size of the fixed part of the state of `target` (a multiple of 8): constant for one object. */
  measure(target: Stateful): number {
    this.begin(1 << 22);
    target.visitState(this);
    return (this.p + 7) & ~7;
  }

  /** The layout of `target`. */
  schema(target: Stateful): StateField[] {
    const rec: StateField[] = [];
    this.begin(1 << 22);
    this.rec = rec;
    try {
      target.visitState(this);
    } finally {
      this.rec = null;
      this.prefix = '';
    }
    return rec;
  }

  begin(fixedLen: number): void {
    this.p = 0;
    this.fixedEnd = fixedLen;
    this.q = fixedLen;
    // (measuring writes nothing into the variable part that anybody reads: it starts behind any real layout)
    this.measuring = fixedLen === 1 << 22;
    if (this.measuring) this.q = 0;
    else this.ensure(fixedLen);
  }

  end(): number {
    if (this.p > this.fixedEnd) throw new Error(`the fixed part of a state grew: ${this.p} bytes, ${this.fixedEnd} measured`);
    return this.q;
  }

  private measuring = false;

  private ensure(end: number): void {
    if (end <= this.buf.byteLength) return;
    let n = this.buf.byteLength;
    while (n < end) n *= 2;
    const old = this.u8a;
    this.buf = new ArrayBuffer(n);
    this.u8a = new Uint8Array(this.buf);
    this.i8a = new Int8Array(this.buf);
    this.i32a = new Int32Array(this.buf);
    this.u32a = new Uint32Array(this.buf);
    this.f64a = new Float64Array(this.buf);
    this.u8a.set(old);
  }

  /** Reserve `n` items of `width` bytes in the fixed part (aligned); returns the byte offset. */
  private take(width: number, n: number): number {
    const at = (this.p + width - 1) & -width;
    this.p = at + width * n;
    if (this.p > this.buf.byteLength) this.ensure(this.p);
    return at;
  }

  private note(name: string, type: FieldType, kind: StateField['kind'], length: number): void {
    this.rec!.push({ name: this.prefix + name, type, kind, length });
  }

  num(name: string, v: number): number {
    const at = this.take(8, 1);
    this.f64a[at >> 3] = v;
    if (this.rec !== null) this.note(name, 'f64', 'scalar', 1);
    return v;
  }
  u8(name: string, v: number): number {
    const at = this.take(1, 1);
    this.u8a[at] = v;
    if (this.u8a[at] !== v) misfit(name, 'u8', v);
    if (this.rec !== null) this.note(name, 'u8', 'scalar', 1);
    return v;
  }
  i8(name: string, v: number): number {
    const at = this.take(1, 1);
    this.i8a[at] = v;
    if (this.i8a[at] !== v) misfit(name, 'i8', v);
    if (this.rec !== null) this.note(name, 'i8', 'scalar', 1);
    return v;
  }
  bool(name: string, v: boolean): boolean {
    this.u8a[this.take(1, 1)] = v ? 1 : 0;
    if (this.rec !== null) this.note(name, 'bool', 'scalar', 1);
    return v;
  }
  f64s(name: string, v: Float64Array | number[]): void {
    const n = v.length;
    const at = this.take(8, n) >> 3;
    const a = this.f64a;
    for (let i = 0; i < n; i++) a[at + i] = v[i]!;
    if (this.rec !== null) this.note(name, 'f64', 'array', n);
  }
  i32s(name: string, v: Int32Array): void {
    const n = v.length;
    const at = this.take(4, n) >> 2;
    const a = this.i32a;
    for (let i = 0; i < n; i++) a[at + i] = v[i]!;
    if (this.rec !== null) this.note(name, 'i32', 'array', n);
  }
  u32s(name: string, v: Uint32Array): void {
    const n = v.length;
    const at = this.take(4, n) >> 2;
    const a = this.u32a;
    for (let i = 0; i < n; i++) a[at + i] = v[i]!;
    if (this.rec !== null) this.note(name, 'u32', 'array', n);
  }
  i8s(name: string, v: Int8Array | number[]): void {
    const n = v.length;
    const at = this.take(1, n);
    const a = this.i8a;
    for (let i = 0; i < n; i++) {
      a[at + i] = v[i]!;
      if (a[at + i] !== v[i]) misfit(name, 'i8', v[i]);
    }
    if (this.rec !== null) this.note(name, 'i8', 'array', n);
  }
  u8s(name: string, v: Uint8Array | number[]): void {
    const n = v.length;
    const at = this.take(1, n);
    const a = this.u8a;
    for (let i = 0; i < n; i++) {
      a[at + i] = v[i]!;
      if (a[at + i] !== v[i]) misfit(name, 'u8', v[i]);
    }
    if (this.rec !== null) this.note(name, 'u8', 'array', n);
  }

  list(name: string, v: readonly number[]): number[] {
    const n = v.length;
    this.i32a[this.take(4, 1) >> 2] = n;
    if (!this.measuring) {
      this.ensure(this.q + 8 * n);
      const at = this.q >> 3;
      const a = this.f64a;
      for (let i = 0; i < n; i++) a[at + i] = v[i]!;
      this.q += 8 * n;
    }
    if (this.rec !== null) this.note(name, 'f64', 'list', -1);
    return v as number[];
  }
  byteList(name: string, v: readonly number[]): number[] {
    const n = v.length;
    this.i32a[this.take(4, 1) >> 2] = n;
    if (!this.measuring) {
      const padded = (n + 7) & ~7;
      this.ensure(this.q + padded);
      const at = this.q;
      const a = this.u8a;
      for (let i = 0; i < n; i++) {
        a[at + i] = v[i]!;
        if (a[at + i] !== v[i]) misfit(name, 'u8', v[i]);
      }
      a.fill(0, at + n, at + padded);
      this.q += padded;
    }
    if (this.rec !== null) this.note(name, 'u8', 'list', -1);
    return v as number[];
  }
  head(name: string, v: Float64Array | Int32Array, n: number): null {
    this.i32a[this.take(4, 1) >> 2] = n;
    if (!this.measuring) {
      this.ensure(this.q + 8 * n);
      const at = this.q >> 3;
      const a = this.f64a;
      for (let i = 0; i < n; i++) a[at + i] = v[i]!;
      this.q += 8 * n;
    }
    if (this.rec !== null) this.note(name, 'f64', 'list', -1);
    return null;
  }
  part(name: string, p: Stateful): void {
    if (this.rec === null) {
      p.visitState(this);
      return;
    }
    const outer = this.prefix;
    this.prefix = `${outer}${name}.`;
    p.visitState(this);
    this.prefix = outer;
  }
}

export class StateReader implements StateArchive {
  readonly loading = true;
  private buf = new ArrayBuffer(8192);
  u8a = new Uint8Array(this.buf);
  i32a = new Int32Array(this.buf);
  private i8a = new Int8Array(this.buf);
  private u32a = new Uint32Array(this.buf);
  private f64a = new Float64Array(this.buf);
  private p = 0;
  private q = 0;

  /** Make room for an image of `len` bytes; the caller copies it to the start of `u8a` / `i32a`. */
  prepare(len: number): void {
    if (len <= this.buf.byteLength) return;
    let n = this.buf.byteLength;
    while (n < len) n *= 2;
    this.buf = new ArrayBuffer(n);
    this.u8a = new Uint8Array(this.buf);
    this.i8a = new Int8Array(this.buf);
    this.i32a = new Int32Array(this.buf);
    this.u32a = new Uint32Array(this.buf);
    this.f64a = new Float64Array(this.buf);
  }

  /** Load the image in the buffer into `target`. */
  read(target: Stateful, fixedLen: number): void {
    this.p = 0;
    this.q = fixedLen;
    target.visitState(this);
    if (((this.p + 7) & ~7) !== fixedLen) throw new Error(`the layout of a state does not match: ${this.p} bytes read, ${fixedLen} written`);
  }

  private take(width: number, n: number): number {
    const at = (this.p + width - 1) & -width;
    this.p = at + width * n;
    return at;
  }

  num(_name: string, _v: number): number {
    return this.f64a[this.take(8, 1) >> 3]!;
  }
  u8(_name: string, _v: number): number {
    return this.u8a[this.take(1, 1)]!;
  }
  i8(_name: string, _v: number): number {
    return this.i8a[this.take(1, 1)]!;
  }
  bool(_name: string, _v: boolean): boolean {
    return this.u8a[this.take(1, 1)] !== 0;
  }
  f64s(_name: string, v: Float64Array | number[]): void {
    const at = this.take(8, v.length) >> 3;
    for (let i = 0; i < v.length; i++) v[i] = this.f64a[at + i]!;
  }
  i32s(_name: string, v: Int32Array): void {
    const at = this.take(4, v.length) >> 2;
    for (let i = 0; i < v.length; i++) v[i] = this.i32a[at + i]!;
  }
  u32s(_name: string, v: Uint32Array): void {
    const at = this.take(4, v.length) >> 2;
    for (let i = 0; i < v.length; i++) v[i] = this.u32a[at + i]!;
  }
  i8s(_name: string, v: Int8Array | number[]): void {
    const at = this.take(1, v.length);
    for (let i = 0; i < v.length; i++) v[i] = this.i8a[at + i]!;
  }
  u8s(_name: string, v: Uint8Array | number[]): void {
    const at = this.take(1, v.length);
    for (let i = 0; i < v.length; i++) v[i] = this.u8a[at + i]!;
  }
  list(_name: string, _v: readonly number[]): number[] {
    const n = this.i32a[this.take(4, 1) >> 2]!;
    const at = this.q >> 3;
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = this.f64a[at + i]!;
    this.q += 8 * n;
    return out;
  }
  byteList(_name: string, _v: readonly number[]): number[] {
    const n = this.i32a[this.take(4, 1) >> 2]!;
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = this.u8a[this.q + i]!;
    this.q += (n + 7) & ~7;
    return out;
  }
  head(name: string, _v: Float64Array | Int32Array, _n: number): number[] {
    return this.list(name, []);
  }
  part(_name: string, p: Stateful): void {
    p.visitState(this);
  }
}

// ----------------------------------------------------------------------------- readable form (tests, debugging)

export type StateValue = number | boolean | number[] | StateObject;
export interface StateObject {
  [name: string]: StateValue;
}

/** An object that plays back values in the order of a schema: the other direction of `describeState`. */
class ObjectSource implements Stateful {
  constructor(
    private readonly schema: readonly StateField[],
    private readonly values: ReadonlyArray<number | boolean | number[]>,
  ) {}
  visitState(a: StateArchive): void {
    this.schema.forEach((f, i) => {
      const v = this.values[i]!;
      if (f.kind === 'list') {
        if (f.type === 'u8') a.byteList(f.name, v as number[]);
        else a.list(f.name, v as number[]);
      } else if (f.kind === 'array') {
        const n = v as number[];
        if (n.length !== f.length) throw new Error(`state field "${f.name}": ${n.length} items, ${f.length} expected`);
        if (f.type === 'f64') a.f64s(f.name, n);
        else if (f.type === 'i32') a.i32s(f.name, Int32Array.from(n));
        else if (f.type === 'u32') a.u32s(f.name, Uint32Array.from(n));
        else if (f.type === 'i8') a.i8s(f.name, n);
        else a.u8s(f.name, n);
      } else if (f.type === 'bool') a.bool(f.name, v as boolean);
      else if (f.type === 'u8') a.u8(f.name, v as number);
      else if (f.type === 'i8') a.i8(f.name, v as number);
      else a.num(f.name, v as number);
    });
  }
}

/** Reads an image by its schema into plain values, in the order of the schema. */
export function decodeImage(schema: readonly StateField[], image: Uint8Array, fixedLen: number): Array<number | boolean | number[]> {
  const buf = new ArrayBuffer((image.length + 7) & ~7);
  new Uint8Array(buf).set(image);
  const dv = new DataView(buf);
  const item = (type: FieldType, at: number): number => {
    switch (type) {
      case 'f64': return dv.getFloat64(at, true);
      case 'i32': return dv.getInt32(at, true);
      case 'u32': return dv.getUint32(at, true);
      case 'i8': return dv.getInt8(at);
      default: return dv.getUint8(at);
    }
  };
  let p = 0;
  let q = fixedLen;
  return schema.map((f) => {
    const w = WIDTH[f.type];
    if (f.kind === 'list') {
      p = (p + 3) & ~3;
      const n = dv.getInt32(p, true);
      p += 4;
      const at = q;
      q += (n * w + 7) & ~7;
      return Array.from({ length: n }, (_, i) => item(f.type, at + i * w));
    }
    p = (p + w - 1) & -w;
    const at = p;
    p += w * f.length;
    if (f.kind === 'array') return Array.from({ length: f.length }, (_, i) => item(f.type, at + i * w));
    const v = item(f.type, at);
    return f.type === 'bool' ? v !== 0 : v;
  });
}

/** The state of `target` as a readable object, generated from its schema; what it shows is exactly what an image of it stores. */
export function describeState(target: Stateful): StateObject {
  const w = new StateWriter();
  const schema = w.schema(target);
  const fixed = w.measure(target);
  const len = w.write(target, fixed);
  const values = decodeImage(schema, w.u8a.subarray(0, len), fixed);
  const out: StateObject = {};
  schema.forEach((f, i) => {
    const path = f.name.split('.');
    let o = out;
    for (const k of path.slice(0, -1)) o = (o[k] ??= {}) as StateObject;
    o[path[path.length - 1]!] = values[i]!;
  });
  return out;
}

/** Load a readable state (`describeState`, also after a trip through JSON, which turns Infinity into null) into `target`. */
export function applyState(target: Stateful, state: unknown): void {
  const w = new StateWriter();
  const schema = w.schema(target);
  const values = schema.map((f) => {
    let o: unknown = state;
    for (const k of f.name.split('.')) o = (o as Record<string, unknown> | null | undefined)?.[k];
    if (o === undefined) throw new Error(`state field "${f.name}" is missing`);
    const fix = (x: unknown): number => (x === null ? Infinity : (x as number));
    return Array.isArray(o) || ArrayBuffer.isView(o) ? Array.from(o as ArrayLike<unknown>, fix) : typeof o === 'boolean' ? o : fix(o);
  });
  const source = new ObjectSource(schema, values);
  const fixed = w.measure(source);
  const len = w.write(source, fixed);
  const r = new StateReader();
  r.prepare(len);
  r.u8a.set(w.u8a.subarray(0, len));
  r.read(target, fixed);
}

/** One line per field: the text form of a layout, the input of its fingerprint (session file). */
export function schemaText(schema: readonly StateField[]): string {
  return schema.map((f) => `${f.name}:${f.type}${f.kind === 'scalar' ? '' : f.kind === 'list' ? '[]' : `[${f.length}]`}`).join('\n');
}
