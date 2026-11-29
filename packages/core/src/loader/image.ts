// Intel HEX and raw BIN images (ZADANI.md §8.6, §9, M14): a firmware without ELF, loaded into the flash by physical address like the PT_LOAD segments of an ELF.
// Intel HEX records: 00 data, 01 end of file, 02 extended segment address, 04 extended linear address; 03 / 05 (start address) are ignored. Every record is verified
// (length, checksum); a defect is an error with the number of the line.

export interface ImageSegment {
  /** Physical address of the first byte (0x0000_0000 alias or 0x0800_0000 flash). */
  readonly addr: number;
  readonly data: Uint8Array;
}

export class ImageError extends Error {}

/** Parse Intel HEX text into contiguous segments (ascending addresses, adjacent records merged). */
export function parseIntelHex(text: string): ImageSegment[] {
  const bytes = new Map<number, number>();
  let base = 0;
  let eof = false;
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (line === '') return;
    const where = `line ${i + 1}`;
    if (eof) throw new ImageError(`${where}: data after the end-of-file record`);
    if (line[0] !== ':' || line.length < 11 || line.length % 2 === 0 || !/^:[0-9a-fA-F]+$/.test(line)) throw new ImageError(`${where}: not an Intel HEX record`);
    const rec: number[] = [];
    for (let p = 1; p < line.length; p += 2) rec.push(parseInt(line.slice(p, p + 2), 16));
    const len = rec[0]!;
    if (rec.length !== len + 5) throw new ImageError(`${where}: the record length ${len} does not match the line`);
    if (rec.reduce((a, b) => a + b, 0) % 256 !== 0) throw new ImageError(`${where}: checksum error`);
    const offset = (rec[1]! << 8) | rec[2]!;
    const type = rec[3]!;
    const data = rec.slice(4, 4 + len);
    switch (type) {
      case 0:
        for (let k = 0; k < len; k++) bytes.set(((base + offset + k) >>> 0), data[k]!);
        break;
      case 1: eof = true; break;
      case 2:
        if (len !== 2) throw new ImageError(`${where}: extended segment address needs 2 bytes`);
        base = ((data[0]! << 8) | data[1]!) * 16;
        break;
      case 4:
        if (len !== 2) throw new ImageError(`${where}: extended linear address needs 2 bytes`);
        base = (((data[0]! << 8) | data[1]!) << 16) >>> 0;
        break;
      case 3: case 5: break;
      default: throw new ImageError(`${where}: unknown record type ${type}`);
    }
  });
  if (!eof) throw new ImageError('the end-of-file record is missing');
  const addrs = [...bytes.keys()].sort((a, b) => a - b);
  const out: ImageSegment[] = [];
  let start = -1;
  let cur: number[] = [];
  const flush = (): void => {
    if (start >= 0) out.push({ addr: start, data: Uint8Array.from(cur) });
  };
  for (const a of addrs) {
    if (start >= 0 && a === start + cur.length) cur.push(bytes.get(a)!);
    else {
      flush();
      start = a;
      cur = [bytes.get(a)!];
    }
  }
  flush();
  return out;
}

/** A raw binary image at `addr` (configuration of the chip). */
export function binSegment(bytes: Uint8Array, addr: number): ImageSegment[] {
  return bytes.length === 0 ? [] : [{ addr: addr >>> 0, data: bytes }];
}

/** Intel HEX text of segments (for tools and tests): 16 bytes per record, extended linear addresses. */
export function toIntelHex(segments: readonly ImageSegment[]): string {
  const out: string[] = [];
  const rec = (len: number, off: number, type: number, data: readonly number[]): string => {
    const b = [len, (off >> 8) & 0xff, off & 0xff, type, ...data];
    const sum = (256 - (b.reduce((x, y) => x + y, 0) % 256)) % 256;
    return ':' + [...b, sum].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  let upper = -1;
  for (const s of segments) {
    for (let o = 0; o < s.data.length; o += 16) {
      const a = (s.addr + o) >>> 0;
      if (a >>> 16 !== upper) {
        upper = a >>> 16;
        out.push(rec(2, 0, 4, [(upper >> 8) & 0xff, upper & 0xff]));
      }
      const chunk = Array.from(s.data.subarray(o, Math.min(s.data.length, o + 16)));
      out.push(rec(chunk.length, a & 0xffff, 0, chunk));
    }
  }
  out.push(rec(0, 0, 1, []));
  return out.join('\n') + '\n';
}
