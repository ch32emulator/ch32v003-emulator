// M39: the sound of a buzzer. A stand-in for Web Audio notes what is asked of it: nothing before a click, the pitch of the board, silence when the board
// stands, when the window hears nothing about it any more, and after the sound is turned off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BuzzerSound, STALE_MS, hertz } from '../src/renderer/src/lib/buzzerSound';

const made = { contexts: 0, hz: 0, volume: 0, playing: false };
function fakeContext(): AudioContext {
  made.contexts++;
  const gain = { gain: { value: 0, setTargetAtTime: (v: number) => (made.volume = v) }, connect: () => ({}), disconnect: () => {} };
  const oscillator = { type: '', frequency: { setValueAtTime: (v: number) => (made.hz = v) }, connect: () => gain, start: () => (made.playing = true), stop: () => (made.playing = false), onended: null };
  return { currentTime: 0, destination: {}, resume: () => Promise.resolve(), createOscillator: () => oscillator, createGain: () => gain } as unknown as AudioContext;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(made, { contexts: 0, hz: 0, volume: 0, playing: false });
});
afterEach(() => void vi.useRealTimers());

describe('the sound of a buzzer', () => {
  it('is not there before it is turned on, whatever the board plays', () => {
    const s = new BuzzerSound(fakeContext);
    s.play(440, 1);
    s.stop();
    expect(made).toEqual({ contexts: 0, hz: 0, volume: 0, playing: false });
    expect(s.on).toBe(false);
  });

  it('has the pitch and the loudness of the moment, and ends', () => {
    const s = new BuzzerSound(fakeContext);
    s.start();
    expect([made.playing, made.volume]).toEqual([true, 0]);
    s.play(440, 1);
    const full = made.volume;
    expect([made.hz, full > 0 && full <= 0.1]).toEqual([440, true]);
    s.play(880, 0.5);
    expect([made.hz, made.volume]).toEqual([880, full / 2]);
    s.play(0, 0);
    expect(made.volume).toBe(0);
    s.play(440, 1);
    s.stop();
    expect([made.volume, made.playing, s.on]).toEqual([0, false, false]);
  });

  it('what cannot be heard is silence', () => {
    const s = new BuzzerSound(fakeContext);
    s.start();
    for (const hz of [5, 40_000]) {
      s.play(1000, 1);
      s.play(hz, 1);
      expect(made.volume, String(hz)).toBe(0);
    }
  });

  it('a tone does not go on when nothing more comes from the board', () => {
    const s = new BuzzerSound(fakeContext);
    s.start();
    s.play(440, 1);
    vi.advanceTimersByTime(STALE_MS - 10);
    expect(made.volume).toBeGreaterThan(0);
    s.play(440, 1);
    vi.advanceTimersByTime(STALE_MS - 10);
    expect(made.volume).toBeGreaterThan(0);
    vi.advanceTimersByTime(20);
    expect(made.volume).toBe(0);
  });

  it('writes the frequency', () => {
    expect([0, 49.96, 440.4, 2300].map(hertz)).toEqual(['silent', '50.0 Hz', '440 Hz', '2300 Hz']);
  });
});
