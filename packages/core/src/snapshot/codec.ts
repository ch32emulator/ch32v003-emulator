// JSON-safe encoding of snapshots and of the input journal (ZADANI.md §7.1, §7.4): the state of a board is plain data and typed
// arrays (§5.2 bod 7), which JSON cannot carry. Typed arrays become `{ "$t": "u8", "b64": … }`, the numbers JSON has no
// notation for (NaN, ±Infinity, −0) `{ "$n": "NaN" }`. `decode(encode(x))` gives back a structure with the same content; the
// encoding does not depend on the host (no Node `Buffer`, no `btoa`: core has neither, §3.2).
//
// Format of the encoding is part of the session file (docs/SESSION.md); a change needs a new `formatVersion` there.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INV = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_INV[B64.charCodeAt(i)] = i;

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + '==';
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + '=';
  }
  return out;
}

export function base64Decode(text: string): Uint8Array {
  let len = text.length;
  while (len > 0 && text[len - 1] === '=') len--;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    const v = c < 128 ? B64_INV[c]! : -1;
    if (v < 0) throw new Error(`invalid base64 character at ${i}`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

const ARRAYS = {
  i8: Int8Array,
  u8: Uint8Array,
  u8c: Uint8ClampedArray,
  i16: Int16Array,
  u16: Uint16Array,
  i32: Int32Array,
  u32: Uint32Array,
  f32: Float32Array,
  f64: Float64Array,
} as const;
type ArrayTag = keyof typeof ARRAYS;

function tagOf(v: ArrayBufferView): ArrayTag | null {
  for (const [tag, ctor] of Object.entries(ARRAYS) as Array<[ArrayTag, (typeof ARRAYS)[ArrayTag]]>) if (v instanceof ctor) return tag;
  return null;
}

/** Plain data and typed arrays → JSON-safe value. Throws on what cannot be encoded (functions, `bigint`, `Map`, …). */
export function encodeValue(v: unknown): Json {
  if (v === null) return null;
  switch (typeof v) {
    case 'boolean':
    case 'string':
      return v;
    case 'number':
      if (Number.isNaN(v)) return { $n: 'NaN' };
      if (v === Infinity) return { $n: 'Inf' };
      if (v === -Infinity) return { $n: '-Inf' };
      if (Object.is(v, -0)) return { $n: '-0' };
      return v;
    case 'undefined':
      return { $n: 'undef' };
    case 'object': {
      if (ArrayBuffer.isView(v)) {
        const tag = tagOf(v);
        if (tag === null) throw new Error('cannot encode this kind of typed array');
        return { $t: tag, b64: base64Encode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
      }
      if (Array.isArray(v)) return v.map(encodeValue);
      const out: { [k: string]: Json } = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k === '$t' || k === '$n') throw new Error(`key "${k}" is reserved by the session encoding`);
        if (x === undefined) continue; // an absent key reads as undefined anyway
        out[k] = encodeValue(x);
      }
      return out;
    }
    default:
      throw new Error(`cannot encode a value of type ${typeof v}`);
  }
}

export function decodeValue(j: Json): unknown {
  if (j === null || typeof j !== 'object') return j;
  if (Array.isArray(j)) return j.map(decodeValue);
  const o = j as { [k: string]: Json };
  if (typeof o.$n === 'string') {
    switch (o.$n) {
      case 'NaN': return NaN;
      case 'Inf': return Infinity;
      case '-Inf': return -Infinity;
      case '-0': return -0;
      case 'undef': return undefined;
      default: throw new Error(`unknown number tag "${o.$n}"`);
    }
  }
  if (typeof o.$t === 'string') {
    const ctor = ARRAYS[o.$t as ArrayTag];
    if (!ctor || typeof o.b64 !== 'string') throw new Error(`unknown typed array tag "${o.$t}"`);
    const bytes = base64Decode(o.b64);
    // a copy aligned for the element type (the decoded bytes start at offset 0 of their own buffer)
    return new ctor(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = decodeValue(x);
  return out;
}

/**
 * Approximate size of a state in bytes (typed arrays by their length, numbers 8, strings 2 per character, a little overhead per object
 * and array), for the memory budget of the checkpoints (§7.1). `seen` lets several values share what they share (the flash image of
 * consecutive checkpoints is one array): a shared object is counted once.
 */
export function estimateBytes(v: unknown, seen: Set<object> = new Set()): number {
  if (v === null || v === undefined) return 0;
  switch (typeof v) {
    case 'number': return 8;
    case 'boolean': return 4;
    case 'string': return 16 + 2 * v.length;
    case 'object': {
      if (seen.has(v)) return 0;
      seen.add(v);
      if (ArrayBuffer.isView(v)) return 32 + v.byteLength;
      if (Array.isArray(v)) {
        let n = 32;
        for (const x of v) n += estimateBytes(x, seen);
        return n;
      }
      let n = 32;
      for (const [k, x] of Object.entries(v)) n += 8 + 2 * k.length + estimateBytes(x, seen);
      return n;
    }
    default: return 0;
  }
}
