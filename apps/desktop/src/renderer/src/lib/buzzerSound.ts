// The sound of a buzzer (faze/F15-soucastky.md, M39, R4). It belongs to the window that turned it on: it is no input of the board and is not recorded. The
// pitch is that of the board time, so it is right when the emulator runs slower, too; the tone only lasts longer. Nothing is created before the first click.

/** What the ear and the loudspeaker of a notebook take; outside there is silence. */
const LOWEST_HZ = 30;
const HIGHEST_HZ = 16_000;
/** A square wave is loud: a small part of the full range. */
const VOLUME = 0.05;
/** The volume changes within a few milliseconds: at once it would click. */
const RAMP_S = 0.004;
/** The window hears nothing about the board for this long (it is hidden, or the emulator is stuck): silence, not the last tone for ever. */
export const STALE_MS = 500;

let shared: AudioContext | null = null;
const sharedContext = (): AudioContext => (shared ??= new AudioContext());

export class BuzzerSound {
  private voice: { readonly context: AudioContext; readonly oscillator: OscillatorNode; readonly gain: GainNode } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly context: () => AudioContext = sharedContext) {}

  get on(): boolean {
    return this.voice !== null;
  }

  /** Only from a click or a key: a browser plays nothing otherwise. */
  start(): void {
    if (this.voice !== null) return;
    const context = this.context();
    void context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'square';
    gain.gain.value = 0;
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    this.voice = { context, oscillator, gain };
  }

  /** The tone of the moment; `hz` 0: silence. It holds until the next call, at most STALE_MS. */
  play(hz: number, loud: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.voice === null) return;
    const { context, oscillator, gain } = this.voice;
    const heard = hz >= LOWEST_HZ && hz <= HIGHEST_HZ;
    if (heard) oscillator.frequency.setValueAtTime(hz, context.currentTime);
    gain.gain.setTargetAtTime(heard ? VOLUME * loud : 0, context.currentTime, RAMP_S);
    if (heard) this.timer = setTimeout(() => this.play(0, 0), STALE_MS);
  }

  stop(): void {
    this.play(0, 0);
    if (this.voice === null) return;
    const { context, oscillator, gain } = this.voice;
    oscillator.stop(context.currentTime + 10 * RAMP_S);
    oscillator.onended = () => gain.disconnect();
    this.voice = null;
  }
}

/** The frequency under the part. */
export const hertz = (hz: number): string => (hz === 0 ? 'silent' : `${hz < 100 ? hz.toFixed(1) : Math.round(hz)} Hz`);
