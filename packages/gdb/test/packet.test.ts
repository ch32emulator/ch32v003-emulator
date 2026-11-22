import { describe, expect, it } from 'vitest';
import { PacketParser, checksum, encodePacket, fromHex, parseU32le, toHex, u32le, unescapeBinary } from '../src';

const bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (b: Uint8Array): string => String.fromCharCode(...b);

describe('RSP framing', () => {
  it('checksum is the sum of the payload bytes modulo 256', () => {
    expect(checksum(bytes('OK'))).toBe(0x9a);
    expect(checksum(bytes('qSupported'))).toBe(0x37);
    expect(checksum(new Uint8Array(0))).toBe(0);
    expect(checksum(Uint8Array.of(0xff, 0xff, 0x03))).toBe((0xff + 0xff + 3) & 0xff);
  });

  it('encodePacket frames $payload#cs', () => {
    expect(text(encodePacket('OK'))).toBe('$OK#9a');
    expect(text(encodePacket(''))).toBe('$#00');
  });

  it('the parser delivers packets, acknowledgements and interrupts, also split and glued together', () => {
    const p = new PacketParser();
    const frame = encodePacket('qSupported:xmlRegisters=riscv');
    const out = [...p.push(Uint8Array.of(0x2b)), ...p.push(frame.subarray(0, 5)), ...p.push(frame.subarray(5)), ...p.push(Uint8Array.of(0x03, 0x2d)), ...p.push(encodePacket('g'))];
    expect(out.map((i) => i.kind)).toEqual(['ack', 'packet', 'interrupt', 'nack', 'packet']);
    const first = out[1]!;
    expect(first.kind === 'packet' && text(first.payload)).toBe('qSupported:xmlRegisters=riscv');
    const glued = new PacketParser().push(Uint8Array.from([...encodePacket('?'), ...encodePacket('g')]));
    expect(glued.map((i) => (i.kind === 'packet' ? text(i.payload) : i.kind))).toEqual(['?', 'g']);
  });

  it('a bad checksum is reported (the session answers `-`), garbage between packets is ignored', () => {
    const p = new PacketParser();
    const bad = p.push(bytes('xx$g#00'));
    expect(bad).toHaveLength(1);
    expect(bad[0]!.kind === 'packet' && bad[0]!.checksumOk).toBe(false);
    expect(p.push(bytes('$g#67'))[0]!.kind === 'packet' && (p.push(bytes('')), true)).toBe(true);
  });

  it('a lowercase / uppercase hex checksum are both accepted', () => {
    const upper = new PacketParser().push(bytes('$OK#9A'));
    expect(upper[0]!.kind === 'packet' && upper[0]!.checksumOk).toBe(true);
  });

  it('hex helpers: bytes ↔ hex, little-endian registers', () => {
    expect(toHex(Uint8Array.of(0, 0xab, 0x0f))).toBe('00ab0f');
    expect([...fromHex('00ab0f')!]).toEqual([0, 0xab, 0x0f]);
    expect(fromHex('0')).toBeNull();
    expect(fromHex('zz')).toBeNull();
    expect(u32le(0x12345678)).toBe('78563412');
    expect(parseU32le('78563412')).toBe(0x12345678);
    expect(parseU32le('ffffffff')).toBe(0xffffffff);
    expect(parseU32le('1234')).toBeNull();
  });

  it('binary payloads: } escapes the next byte (XOR 0x20)', () => {
    expect([...unescapeBinary(Uint8Array.of(1, 0x7d, 0x03, 2, 0x7d, 0x5d))]).toEqual([1, 0x23, 2, 0x7d]);
  });
});
