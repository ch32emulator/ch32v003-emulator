import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { BoardStateEvent, EmuCommand, EmuEvent, SpeedMode } from '@ch32v003/core';
import { createEmuLink, listenForEmuPort } from '../emuLink';
import type { EmuLink, PortLike } from '../emuLink';
import { useChipsStore } from './chips';

export interface PongInfo {
  readonly seq: number;
  readonly host: string;
  readonly rttMs: number;
}

/**
 * Connection to the utility process and the board-level state. The ONLY place that talks to the
 * MessagePort (through `emuLink`); every component uses the actions below (ZADANI.md §3, §4).
 */
export const useEmuStore = defineStore('emu', () => {
  const connected = ref(false);
  const pingsSent = ref(0);
  const lastPong = ref<PongInfo | null>(null);
  const link = shallowRef<EmuLink | null>(null);
  const board = ref<BoardStateEvent | null>(null);
  const lastError = ref<string | null>(null);
  const sentAt = new Map<number, number>();
  const memoryWaiters = new Map<number, (bytes: Uint8Array) => void>();
  let reqCounter = 0;

  const pongCount = ref(0);
  const status = computed(() => (!connected.value ? 'connecting…' : lastPong.value ? `pong from ${lastPong.value.host}` : 'connected'));
  /** Who keeps the board stopped, as text for the status line (ZADANI.md §10.2). */
  const waitingFor = computed(() => {
    const holds = board.value?.holds ?? [];
    return holds.map((h) => (h.owner === 'gdb' ? `GDB session of ${h.chipId}` : `UI (${h.chipId} is stopped)`));
  });

  function onEvent(event: EmuEvent): void {
    switch (event.type) {
      case 'boardState':
        board.value = event;
        break;
      case 'pong': {
        const t0 = sentAt.get(event.seq);
        sentAt.delete(event.seq);
        pongCount.value++;
        lastPong.value = { seq: event.seq, host: event.host, rttMs: t0 === undefined ? NaN : performance.now() - t0 };
        break;
      }
      case 'memory': {
        const w = memoryWaiters.get(event.reqId);
        memoryWaiters.delete(event.reqId);
        w?.(event.bytes);
        break;
      }
      case 'error':
        lastError.value = event.message;
        break;
      default:
        useChipsStore().onEvent(event);
    }
  }

  function attach(port: PortLike): void {
    link.value?.close();
    link.value = createEmuLink(port, onEvent);
    connected.value = true;
  }

  function send(command: EmuCommand): void {
    link.value?.send(command);
  }

  function ping(): void {
    if (!link.value) return;
    const seq = ++pingsSent.value;
    sentAt.set(seq, performance.now());
    send({ type: 'ping', seq });
  }

  const run = (): void => send({ type: 'run' });
  const pause = (): void => send({ type: 'pause' });
  const setSpeed = (mode: SpeedMode, factor = 1): void => send({ type: 'setSpeed', mode, factor });
  const step = (chipId: string): void => send({ type: 'step', chipId });
  const reset = (cold = false): void => send({ type: 'reset', cold });
  const resetChip = (chipId: string, halt = false): void => send({ type: 'resetChip', chipId, halt });
  const consoleInput = (chipId: string, text: string): void => send({ type: 'consoleInput', chipId, text });
  const setBreakpoint = (chipId: string, addr: number, enabled: boolean): void => send({ type: 'setBreakpoint', chipId, addr, enabled });
  const loadElf = (chipId: string, bytes: ArrayBuffer, name: string): void => send({ type: 'loadElf', chipId, bytes, name });
  const clearWarnings = (): void => send({ type: 'clearWarnings' });
  const setButton = (componentId: string, pressed: boolean): void => send({ type: 'setButton', componentId, pressed });
  const setPin = (chipId: string, pin: string, drive: 'z' | '0' | '1'): void => send({ type: 'setPin', chipId, pin, drive });
  const loadBoard = (path: string): void => send({ type: 'loadBoard', path });

  /** Read memory of a chip (no side effects). Resolves when the utility process answers. */
  function readMemory(chipId: string, addr: number, len: number): Promise<Uint8Array> {
    return new Promise((resolve) => {
      const reqId = ++reqCounter;
      memoryWaiters.set(reqId, resolve);
      send({ type: 'readMemory', chipId, addr, len, reqId });
    });
  }

  /** Start listening for the MessagePort delivered by main/preload. */
  function init(): () => void {
    return listenForEmuPort(attach);
  }

  return {
    connected, pingsSent, pongCount, lastPong, status, board, lastError, waitingFor,
    attach, ping, run, pause, setSpeed, step, reset, resetChip, consoleInput, setBreakpoint, loadElf, clearWarnings, setButton, setPin, loadBoard, readMemory, init,
  };
});
