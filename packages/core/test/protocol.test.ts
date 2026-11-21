import { describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '../src';

describe('protocol types', () => {
  it('ping and pong are discriminated by `type` and carry a sequence number', () => {
    const ping: EmuCommand = { type: 'ping', seq: 1 };
    const pong: EmuEvent = { type: 'pong', seq: ping.seq, host: 'test' };
    expect(pong.seq).toBe(ping.seq);
  });
});
