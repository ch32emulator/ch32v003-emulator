// GDB Remote Serial Protocol framing (https://sourceware.org/gdb/onlinedocs/gdb/Overview.html#Overview):
// `$<payload>#<2 hex digits of the sum of the payload bytes modulo 256>`, `+` / `-` acknowledgements,
// 0x03 = interrupt (Ctrl-C), `}` escaping (the byte after it is XORed with 0x20) in binary payloads.

export function checksum(payload: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < payload.length; i++) sum = (sum + payload[i]!) & 0xff;
  return sum;
}

const HEX = '0123456789abcdef';
export const hex2 = (n: number): string => HEX[(n >> 4) & 15]! + HEX[n & 15]!;

/** Bytes of `$payload#cs`. A string payload is written as Latin-1 (every RSP text packet is ASCII). */
export function encodePacket(payload: string | Uint8Array): Uint8Array {
  const body = typeof payload === 'string' ? Uint8Array.from(payload, (c) => c.charCodeAt(0) & 0xff) : payload;
  const out = new Uint8Array(body.length + 4);
  out[0] = 0x24; // $
  out.set(body, 1);
  out[body.length + 1] = 0x23; // #
  const cs = hex2(checksum(body));
  out[body.length + 2] = cs.charCodeAt(0);
  out[body.length + 3] = cs.charCodeAt(1);
  return out;
}

export type Incoming =
  | { readonly kind: 'packet'; readonly payload: Uint8Array; readonly checksumOk: boolean }
  | { readonly kind: 'ack' }
  | { readonly kind: 'nack' }
  | { readonly kind: 'interrupt' };

/**
 * Incremental parser: feed it whatever the socket delivers (packets may be split or glued together);
 * it returns the complete items. Garbage between packets is ignored, as GDB does.
 */
export class PacketParser {
  private state: 'idle' | 'payload' | 'cs1' | 'cs2' = 'idle';
  private buf: number[] = [];
  private cs1 = 0;

  push(chunk: Uint8Array): Incoming[] {
    const out: Incoming[] = [];
    for (const b of chunk) {
      switch (this.state) {
        case 'idle':
          if (b === 0x24) {
            this.state = 'payload';
            this.buf = [];
          } else if (b === 0x2b) out.push({ kind: 'ack' });
          else if (b === 0x2d) out.push({ kind: 'nack' });
          else if (b === 0x03) out.push({ kind: 'interrupt' });
          break;
        case 'payload':
          if (b === 0x23) this.state = 'cs1';
          else this.buf.push(b);
          break;
        case 'cs1':
          this.cs1 = hexVal(b);
          this.state = 'cs2';
          break;
        case 'cs2': {
          const want = this.cs1 < 0 || hexVal(b) < 0 ? -1 : (this.cs1 << 4) | hexVal(b);
          const payload = Uint8Array.from(this.buf);
          out.push({ kind: 'packet', payload, checksumOk: want === checksum(payload) });
          this.state = 'idle';
          break;
        }
      }
    }
    return out;
  }

  /** Forget a half-received packet (new connection). */
  reset(): void {
    this.state = 'idle';
    this.buf = [];
  }
}

export function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x61 && c <= 0x66) return c - 0x61 + 10;
  if (c >= 0x41 && c <= 0x46) return c - 0x41 + 10;
  return -1;
}

export function toHex(bytes: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += hex2(bytes[i]!);
  return s;
}

/** Hex string → bytes; `null` when it is not valid hex of even length. */
export function fromHex(text: string): Uint8Array | null {
  if (text.length % 2 !== 0) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = hexVal(text.charCodeAt(2 * i));
    const lo = hexVal(text.charCodeAt(2 * i + 1));
    if (hi < 0 || lo < 0) return null;
    out[i] = (hi << 4) | lo;
  }
  return out;
}

/** A 32-bit value as the 8 hex digits of its little-endian bytes (register packets). */
export function u32le(v: number): string {
  return hex2(v) + hex2(v >>> 8) + hex2(v >>> 16) + hex2(v >>> 24);
}

export function parseU32le(text: string): number | null {
  const b = fromHex(text);
  if (!b || b.length !== 4) return null;
  return (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;
}

/** Undo the `}` escaping of binary payloads (the `X` packet). */
export function unescapeBinary(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; i++) {
    if (data[i] === 0x7d && i + 1 < data.length) out.push(data[++i]! ^ 0x20);
    else out.push(data[i]!);
  }
  return Uint8Array.from(out);
}
