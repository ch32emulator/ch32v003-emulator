import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import type { BoardPayload, BoardStateEvent, EmuCommand, EmuEvent, OverloadAnswer, SourceRoot, SpeedMode, WaveformInfo } from '@ch32v003/core';
import type { PortReason } from '../../../shared/guard';
import { guardText } from '../../../shared/guardText';
import { createEmuLink, listenForEmuPort } from '../emuLink';
import { webBoardText } from '../../../shared/webBoardText';
import { saveFile, saveTextFile } from '../lib/download';
import { inApplication } from '../lib/host';
import { barText } from '../lib/strings';
import type { EmuLink, PortLike } from '../emuLink';
import { useChipsStore } from './chips';
import { useSettingsStore } from './settings';

/** Answer to a request for a source file. */
export interface SourceReply {
  readonly text: string | null;
  readonly resolved: string | null;
  readonly message: string | null;
}

/** Answer to a request for waveforms. */
export interface WaveformReply {
  readonly fromNs: number;
  readonly toNs: number;
  readonly confirmedNs: number;
  readonly nets: readonly WaveformInfo[];
}

/** Answer to a request of the board editor (M29). */
export type BoardReply = Extract<EmuEvent, { type: 'boardReply' }>;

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
  /** The last thing done that the user should know about (the board saved to a file). */
  const notice = ref<string | null>(null);
  /** Counts the boards the host has opened (`boardReplaced`): a page that opens a board waits for it before it shows the panels. */
  const boardGeneration = ref(0);
  /** A time jump the utility process is still working on (the window shows a modal dialog); null when there is none. */
  const busy = ref<{ readonly what: string; readonly since: number } | null>(null);
  const sentAt = new Map<number, number>();
  const memoryWaiters = new Map<number, (bytes: Uint8Array) => void>();
  const sourceWaiters = new Map<number, (r: SourceReply) => void>();
  const waveWaiters = new Map<number, (r: WaveformReply) => void>();
  const boardWaiters = new Map<number, (r: BoardReply) => void>();
  /** Every request that waits: what to do when its answer cannot come any more. */
  const unanswered = new Map<number, () => void>();
  /** Counts the emulators that were started again with the same board (M34). */
  const restarts = ref(0);
  /** Counts what the host said about the programs of the chips: the board editor then asks which ones run now. */
  const programGeneration = ref(0);
  /** Chips whose panel lives in a window of its own (ZADANI.md §12): the main window does not show them. */
  const detached = ref<readonly string[]>([]);
  /** Source root mappings of the utility process (ZADANI.md §9: the UI maps the root of the sources). */
  const sourceRoots = shallowRef<readonly SourceRoot[]>([]);
  let reqCounter = 0;

  const pongCount = ref(0);
  const status = computed(() => (!connected.value ? 'connecting…' : lastPong.value ? `pong from ${lastPong.value.host}` : 'connected'));
  /** Who keeps the board stopped, as text for the status line (ZADANI.md §10.2). */
  const waitingFor = computed(() => {
    const holds = board.value?.holds ?? [];
    return holds.map((h) => (h.owner === 'gdb' ? `GDB session of ${h.chipId}` : `UI (${h.chipId} is stopped)`));
  });

  /** The chips a debugger (GDB session) keeps stopped: Run does not move them, Continue in the debugger does (ZADANI.md §10.4). */
  const heldByDebugger = computed(() => (board.value?.holds ?? []).filter((h) => h.owner === 'gdb').map((h) => h.chipId));

  /** The board was paused because a window does not keep up: what kept it busy; the user is asked what to do (M33). Null: no question. */
  const overload = computed(() => board.value?.overload ?? null);
  const answerOverload = (answer: OverloadAnswer): void => send({ type: 'overloadAnswer', answer });
  const settings = useSettingsStore();
  watch(
    () => [link.value, settings.loaded, settings.askWhenBusy] as const,
    ([, loaded, enabled]) => loaded && send({ type: 'askWhenBusy', enabled }),
    { flush: 'sync' },
  );

  function onEvent(event: EmuEvent): void {
    switch (event.type) {
      case 'boardState':
        board.value = event;
        // the console shows the output of the time the board stands at (after a jump back, not the later output)
        useChipsStore().setBoardView(event.timeNs, event.timeline?.inPast === true);
        break;
      case 'reverseDone':
        busy.value = null;
        break;
      case 'boardReplaced':
        // another board: what the windows hold about the old one is gone (its state follows)
        forgetBoard(event);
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
      case 'source': {
        const w = sourceWaiters.get(event.reqId);
        sourceWaiters.delete(event.reqId);
        w?.({ text: event.text, resolved: event.resolved, message: event.message });
        break;
      }
      case 'sourceRoots':
        sourceRoots.value = event.roots;
        break;
      case 'waveforms': {
        const w = waveWaiters.get(event.reqId);
        waveWaiters.delete(event.reqId);
        w?.({ fromNs: event.fromNs, toNs: event.toNs, confirmedNs: event.confirmedNs, nets: event.nets });
        break;
      }
      case 'boardReply': {
        const w = boardWaiters.get(event.reqId);
        boardWaiters.delete(event.reqId);
        w?.(event);
        break;
      }
      case 'sessionFile':
      case 'boardFile':
        saveTextFile(event.name, event.text);
        break;
      case 'boardSaved':
        lastError.value = null;
        notice.value = barText.boardSaved(event.path, event.copied.length);
        break;
      case 'error':
        lastError.value = event.message;
        break;
      default:
        if (event.type === 'chipInfo') programGeneration.value++;
        useChipsStore().onEvent(event);
    }
  }

  function forgetBoard(event: Extract<EmuEvent, { type: 'boardReplaced' }>): void {
    board.value = null;
    busy.value = null;
    lastError.value = null;
    notice.value = null;
    sourceRoots.value = [];
    settings.forgetPanelViews();
    useChipsStore().onEvent(event);
    boardGeneration.value++;
  }

  /** `reason`: the emulator behind the port is a new one (M34); what was asked of the old one is never answered. */
  function attach(port: PortLike, reason: PortReason = 'new'): void {
    link.value?.close();
    if (reason === 'restarted' || reason === 'lost') {
      forgetBoard({ type: 'boardReplaced', chipIds: [] });
      if (reason === 'restarted') restarts.value++;
      const waiting = [...unanswered.values()];
      unanswered.clear();
      for (const giveUp of waiting) giveUp();
    }
    if (reason !== 'new') notice.value = guardText[reason];
    link.value = createEmuLink(port, onEvent);
    connected.value = true;
  }

  /** Send a request and wait for its answer in `waiters`; `none` is the answer when the emulator is started again before it comes. */
  function request<T>(waiters: Map<number, (answer: T) => void>, make: (reqId: number) => EmuCommand, none: (reqId: number) => T): Promise<T> {
    return new Promise((resolve) => {
      const reqId = ++reqCounter;
      waiters.set(reqId, (answer) => {
        unanswered.delete(reqId);
        resolve(answer);
      });
      unanswered.set(reqId, () => {
        waiters.delete(reqId);
        resolve(none(reqId));
      });
      send(make(reqId));
    });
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
  const stepOver = (chipId: string): void => send({ type: 'stepOver', chipId });
  const stepOut = (chipId: string): void => send({ type: 'stepOut', chipId });
  // reverse debugging and the session file (ZADANI.md §7.4, M15)
  /** A time jump is a long computation in the utility process (a replay from a checkpoint): a second one must not start before it has ended. */
  function jump(what: string, command: EmuCommand): void {
    if (busy.value !== null) return;
    busy.value = { what, since: performance.now() };
    send(command);
  }
  const stepBack = (chipId: string): void => jump(`Stepping chip ${chipId} back one instruction`, { type: 'stepBack', chipId });
  const reverseContinue = (): void => jump('Going back to the last breakpoint hit', { type: 'reverseContinue' });
  const seek = (timeNs: number): void => jump(`Going to ${(timeNs / 1e6).toFixed(3)} ms of the recording`, { type: 'seek', timeNs });
  const exportSession = (): void => send({ type: 'exportSession', embedFirmware: true });
  const importSession = (text: string): void => send({ type: 'importSession', text });
  const reset = (cold = false): void => send({ type: 'reset', cold });
  const resetChip = (chipId: string, halt = false): void => send({ type: 'resetChip', chipId, halt });
  const consoleInput = (chipId: string, text: string): void => send({ type: 'consoleInput', chipId, text });
  /** Text for a serial monitor of the board (M42). */
  const serialInput = (componentId: string, text: string): void => send({ type: 'serialInput', componentId, text });
  /** Put a serial monitor on the serial line of a chip: the board starts again from the time 0 with the same programs. */
  const addSerialMonitor = (chipId: string, line?: { readonly tx: string; readonly rx: string | null }): void =>
    send({ type: 'addSerialMonitor', chipId, ...(line !== undefined ? { tx: line.tx, ...(line.rx !== null ? { rx: line.rx } : {}) } : {}) });
  const setBreakpoint = (chipId: string, addr: number, enabled: boolean): void => send({ type: 'setBreakpoint', chipId, addr, enabled });
  /** `path`: the file on this computer, when the window knows it (`saveBoard` then refers to it). */
  const loadElf = (chipId: string, bytes: ArrayBuffer, name: string, path?: string): void => send({ type: 'loadElf', chipId, bytes, name, ...(path ? { path } : {}) });
  const reloadFirmware = (chipId: string): void => send({ type: 'reloadFirmware', chipId });
  const clearWarnings = (): void => send({ type: 'clearWarnings' });
  const setButton = (componentId: string, pressed: boolean): void => send({ type: 'setButton', componentId, pressed });
  const setAnalog = (componentId: string, volts: number): void => send({ type: 'setAnalog', componentId, volts });
  /** Another part for a chip (the board is built again with the same firmware, M23). */
  const setPart = (chipId: string, part: string): void => send({ type: 'setPart', chipId, part });
  /**
   * Save the board as a `board.json`: the application asks where and the host writes it there with the firmware (`boardSaved`);
   * a page in a browser packs it into a ZIP and downloads that (M37).
   */
  const saveBoard = async (): Promise<void> => {
    if (!inApplication()) {
      const { board: now, error } = await boardGet();
      if (now === undefined) return void (lastError.value = error);
      // loaded when it is needed: the pages of the lessons are not to get slower for it
      const { boardToZip, zipName } = await import('../../../shared/boardFiles');
      const name = zipName((JSON.parse(now.text) as { name?: string }).name);
      saveFile(name, boardToZip(now, new Date()) as Uint8Array<ArrayBuffer>, 'application/zip');
      lastError.value = null;
      notice.value = webBoardText.saved(name);
      return;
    }
    const path = await window.emuHost!.saveBoardDialog(barText.saveBoard);
    if (path !== null) send({ type: 'saveBoard', path });
  };
  const setTouch = (componentId: string, touched: boolean): void => send({ type: 'setTouch', componentId, touched });
  const setDeviceValue = (componentId: string, name: string, value: number): void => send({ type: 'setDeviceValue', componentId, name, value });
  const setPin = (chipId: string, pin: string, drive: 'z' | '0' | '1'): void => send({ type: 'setPin', chipId, pin, drive });
  const loadBoard = (path: string): void => send({ type: 'loadBoard', path });
  /** Open a board given as data (an example, a lesson): its `board.json` text, the firmware per chip and the source files (M17). */
  const openBoard = (board: string, firmware: ReadonlyArray<{ chipId: string; name: string; bytes: ArrayBuffer }>, sources: ReadonlyArray<{ name: string; text: string }> = []): void => send({ type: 'openBoard', board, firmware, sources });

  const boardRequest = (make: (reqId: number) => EmuCommand): Promise<BoardReply> => request(boardWaiters, make, (reqId) => ({ type: 'boardReply', reqId, error: guardText.noAnswer }));
  // the board editor (M29): the board that runs, starting the board of the editor, writing it to a file
  const boardGet = (): Promise<BoardReply> => boardRequest((reqId) => ({ type: 'boardGet', reqId }));
  const boardApply = (board: BoardPayload): Promise<BoardReply> => boardRequest((reqId) => ({ type: 'boardApply', reqId, board }));
  const boardSave = (board: BoardPayload, running: boolean, path?: string): Promise<BoardReply> => boardRequest((reqId) => ({ type: 'boardSave', reqId, board, running, ...(path !== undefined ? { path } : {}) }));

  /** Read memory of a chip (no side effects). Resolves when the utility process answers. */
  const readMemory = (chipId: string, addr: number, len: number): Promise<Uint8Array> => request(memoryWaiters, (reqId) => ({ type: 'readMemory', chipId, addr, len, reqId }), () => new Uint8Array(len));

  /** Read a source file named by the line table of a chip; the utility process applies the source roots. */
  const readSource = (chipId: string, path: string): Promise<SourceReply> => request(sourceWaiters, (reqId) => ({ type: 'readSource', chipId, path, reqId }), () => ({ text: null, resolved: null, message: guardText.noAnswer }));

  /** Waveforms of nets of all chips on the board time axis, up to the confirmed time (logic analyzer). */
  const readWaveforms = (nets: readonly string[], fromNs: number, toNs: number): Promise<WaveformReply> =>
    // a plain array: a reactive proxy cannot be posted
    request(waveWaiters, (reqId) => ({ type: 'readWaveforms', nets: [...nets], fromNs, toNs, reqId }), () => ({ fromNs, toNs: fromNs, confirmedNs: 0, nets: [] }));

  const setStopAll = (enabled: boolean): void => send({ type: 'setStopAll', enabled });
  const setScheduler = (scheduler: 'causal' | 'lockstep'): void => send({ type: 'setScheduler', scheduler });

  /** Detach the panel of a chip into its own window / take it back (Electron only: the main process owns the windows). */
  function detachChip(chipId: string): void {
    (globalThis as { emuHost?: { detachChip(id: string): void } }).emuHost?.detachChip(chipId);
  }
  function setDetached(ids: readonly string[]): void {
    detached.value = ids;
  }

  /** Map the directory `from` of the line table to `to` on this machine (`to` empty removes the mapping). */
  const setSourceRoot = (from: string, to: string): void => send({ type: 'setSourceRoot', from, to });

  /** Start listening for the MessagePort delivered by main/preload. */
  function init(): () => void {
    return listenForEmuPort(attach);
  }

  return {
    boardGet, boardApply, boardSave, programGeneration,
    detached, setDetached, detachChip, readWaveforms, setStopAll, setScheduler,
    connected, pingsSent, pongCount, lastPong, status, board, lastError, notice, boardGeneration, restarts, busy, waitingFor, heldByDebugger, overload, answerOverload,
    attach, send, ping, run, pause, setSpeed, step, stepOver, stepOut, stepBack, reverseContinue, seek, exportSession, importSession, reset, resetChip, reloadFirmware, consoleInput, serialInput, addSerialMonitor, setBreakpoint, loadElf, clearWarnings, setButton, setAnalog, setTouch, setPart, saveBoard, setDeviceValue, setPin, loadBoard, openBoard, readMemory, readSource, setSourceRoot, sourceRoots, init,
  };
});
