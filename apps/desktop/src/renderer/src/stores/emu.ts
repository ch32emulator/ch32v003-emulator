import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { BoardStateEvent, EmuEvent, SpeedMode } from '@ch32v003/core';
import { createEmuLink, listenForEmuPort } from '../emuLink';
import type { EmuLink, PortLike } from '../emuLink';

export interface PongInfo {
  readonly seq: number;
  readonly host: string;
  readonly rttMs: number;
}

/** Connection to the utility process: ping/pong in M0, board state later. */
export const useEmuStore = defineStore('emu', () => {
  const connected = ref(false);
  const pingsSent = ref(0);
  const lastPong = ref<PongInfo | null>(null);
  const link = shallowRef<EmuLink | null>(null);
  const board = ref<BoardStateEvent | null>(null);
  const sentAt = new Map<number, number>();

  const pongCount = ref(0);
  const status = computed(() =>
    !connected.value ? 'connecting…' : lastPong.value ? `pong from ${lastPong.value.host}` : 'connected',
  );

  function onEvent(event: EmuEvent): void {
    if (event.type === 'boardState') {
      board.value = event;
    } else if (event.type === 'pong') {
      const t0 = sentAt.get(event.seq);
      sentAt.delete(event.seq);
      pongCount.value++;
      lastPong.value = { seq: event.seq, host: event.host, rttMs: t0 === undefined ? NaN : performance.now() - t0 };
    }
  }

  function attach(port: PortLike): void {
    link.value?.close();
    link.value = createEmuLink(port, onEvent);
    connected.value = true;
  }

  function ping(): void {
    if (!link.value) return;
    const seq = ++pingsSent.value;
    sentAt.set(seq, performance.now());
    link.value.send({ type: 'ping', seq });
  }

  function run(): void {
    link.value?.send({ type: 'run' });
  }
  function pause(): void {
    link.value?.send({ type: 'pause' });
  }
  function setSpeed(mode: SpeedMode, factor = 1): void {
    link.value?.send({ type: 'setSpeed', mode, factor });
  }

  /** Start listening for the MessagePort delivered by main/preload. */
  function init(): () => void {
    return listenForEmuPort(attach);
  }

  return { connected, pingsSent, pongCount, lastPong, status, board, attach, ping, run, pause, setSpeed, init };
});
