// Typed message protocol between UI windows and the utility process
// (ZADANI.md §4). Types only: no runtime dependencies in this module.
//
// Messages that concern one chip carry `chipId`; board-level messages
// (run, pause, time, nets) have none. M0 only defines ping/pong, but the
// shape is already prepared for chip-scoped messages.

import type { BoardSpec } from '../board/boardConfig';
import type { Timeline } from '../board/reverse';
import type { LineTableData } from '../loader/dwarf';

/** Stable identifier of a chip on the board (board.json `chips[].id`). */
export type ChipId = string;

/** Base for every command or event that concerns exactly one chip. */
export interface ChipScoped {
  readonly chipId: ChipId;
}

export type SpeedMode = 'max' | 'realtime';

export type EmuCommand =
  /** Liveness check renderer → utility. `seq` is echoed back in `pong`. */
  | { readonly type: 'ping'; readonly seq: number }
  /** The window has worked through the `publication` with this number and updated itself: the next one may come (F13, M32). */
  | { readonly type: 'published'; readonly seq: number }
  // --- a board that is too busy for the window (F13, M33)
  /** The user can see the window (it is not minimized, its tab is not in the background): a hidden one is slowed down on purpose, it is not measured. */
  | { readonly type: 'windowVisible'; readonly visible: boolean }
  /** The setting "ask when the board is too busy"; off: the board is never paused because of a window. */
  | { readonly type: 'askWhenBusy'; readonly enabled: boolean }
  /** The answer to the question of `BoardStateEvent.overload`: go on, go on with less console output, or stay paused. */
  | { readonly type: 'overloadAnswer'; readonly answer: OverloadAnswer }
  // --- board (no chipId): run control (ZADANI.md §6.6)
  | { readonly type: 'run' }
  | { readonly type: 'pause' }
  /** `factor` is the speed multiple in real-time mode (1 = real time). */
  | { readonly type: 'setSpeed'; readonly mode: SpeedMode; readonly factor?: number }
  // --- chip: load a firmware image
  | { readonly type: 'loadElf'; readonly chipId: ChipId; readonly bytes: ArrayBuffer; readonly name?: string; readonly path?: string }
  /** Load the program of a chip from its file again (`ChipStateEvent.newerFirmware`); a board that runs goes on running. */
  | { readonly type: 'reloadFirmware'; readonly chipId: ChipId }
  // --- debugging (ZADANI.md §10.2): chip commands carry chipId, board commands do not
  /** Execute one instruction of the chip and hold it. */
  | { readonly type: 'step'; readonly chipId: ChipId }
  /** Step over (F10): a call (`jal` / `jalr` that links to `ra`) runs until it returns, any other instruction is one step. */
  | { readonly type: 'stepOver'; readonly chipId: ChipId }
  /** Step out (Shift+F11): run until the function the `pc` is in returns to its caller (temporary breakpoints on its `ret`s, else on `ra`). */
  | { readonly type: 'stepOut'; readonly chipId: ChipId }
  // --- reverse debugging and the session file (ZADANI.md §7.4, M15)
  /** Go back one step of the chip: the board stands in the cut right before its last instruction, the other chips in the same cut. */
  | { readonly type: 'stepBack'; readonly chipId: ChipId }
  /** Go back to the last hit of a breakpoint of any chip (or to the beginning of the recording). */
  | { readonly type: 'reverseContinue' }
  /** Go to a time of the recording (the slider); the board is paused there. */
  | { readonly type: 'seek'; readonly timeNs: number }
  /** The recording as a session file; answered by a `sessionFile` event. */
  | { readonly type: 'exportSession'; readonly embedFirmware?: boolean }
  /** Open a session file (its text): the board is replaced by the board of the session, standing at its start. */
  | { readonly type: 'importSession'; readonly text: string }
  /** Reset the whole board; `cold` is a power cycle (RAM pattern, ZADANI.md §6.8). */
  | { readonly type: 'reset'; readonly cold?: boolean }
  /** Reset one chip like SYSRESET; `halt` stops it before the first instruction. */
  | { readonly type: 'resetChip'; readonly chipId: ChipId; readonly halt?: boolean }
  /** Text from the console input line; reaches the firmware through the input journal (ZADANI.md §7.1). */
  | { readonly type: 'consoleInput'; readonly chipId: ChipId; readonly text: string }
  /** Text for a serial monitor (F16, M42): it is sent on its `tx`. */
  | { readonly type: 'serialInput'; readonly componentId: string; readonly text: string }
  /**
   * Put a serial monitor on the serial line of a chip (R4): the board is built again with the same programs and starts from the time 0. `tx` and `rx` are the
   * pins of the chip (absent: those of its USART1 after a reset).
   */
  | { readonly type: 'addSerialMonitor'; readonly chipId: ChipId; readonly tx?: string; readonly rx?: string }
  | { readonly type: 'setBreakpoint'; readonly chipId: ChipId; readonly addr: number; readonly enabled: boolean }
  /** Read memory (no side effects); answered by a `memory` event with the same `reqId`. */
  | { readonly type: 'readMemory'; readonly chipId: ChipId; readonly addr: number; readonly len: number; readonly reqId: number }
  /** Ask for the full current state of the board and of the chip (a new window). */
  | { readonly type: 'refresh' }
  /** Clear the warning log counters (the list starts anew). */
  | { readonly type: 'clearWarnings' }
  // --- pins and components (ZADANI.md §6.3, §6.6, §7.1): inputs from the UI get the nearest batch boundary as their time
  | { readonly type: 'setButton'; readonly componentId: string; readonly pressed: boolean }
  | { readonly type: 'setAnalog'; readonly componentId: string; readonly volts: number }
  | { readonly type: 'setTouch'; readonly componentId: string; readonly touched: boolean }
  /** A value source of a generic I2C / SPI device (M13). */
  | { readonly type: 'setDeviceValue'; readonly componentId: string; readonly name: string; readonly value: number }
  /** Force a pin from the UI: strong 0 / 1, or `z` to let go. */
  | { readonly type: 'setPin'; readonly chipId: ChipId; readonly pin: string; readonly drive: 'z' | '0' | '1' }
  /** Another part for a chip (M23): the board is built again with the same firmware, components and nets; the chips keep their ids. */
  | { readonly type: 'setPart'; readonly chipId: ChipId; readonly part: string }
  /**
   * Save the board as a `board.json` (with the parts chosen and the firmware of the chips). With a `path` the host writes the files there
   * and answers `boardSaved`; without one (a page in a browser has no file system) it answers `boardFile` with the text.
   */
  | { readonly type: 'saveBoard'; readonly path?: string }
  /** Open a board file (`board.json`); the utility process reads it and the firmware images named in it. */
  | { readonly type: 'loadBoard'; readonly path: string }
  /**
   * Open a board given as data (an example or a lesson, M17): the text of a `board.json`, the firmware image of every chip (by chip id) and the
   * source files the source view may show (the line table of the ELF names the build machine's paths; a file here is found by the end of its path).
   * The window needs no file system for it, so the same data open a board in the application and in the browser (M18).
   */
  | { readonly type: 'openBoard'; readonly board: string; readonly firmware: ReadonlyArray<{ readonly chipId: ChipId; readonly name: string; readonly bytes: ArrayBuffer }>; readonly sources?: ReadonlyArray<{ readonly name: string; readonly text: string }> }
  // --- board editor (faze/F12-editor-desky.md, M29): each of them is answered by `boardReply` with the same `reqId`, to the window that asked
  /** The data of the board that runs: its description and the programs of its chips. */
  | { readonly type: 'boardGet'; readonly reqId: number }
  /** Build the board again from what the editor has and start it from the time 0 (R1); the source files of an example stay. */
  | { readonly type: 'boardApply'; readonly reqId: number; readonly board: BoardPayload }
  /** Write the board of the editor to `path`; without a path the reply has the text. `running`: it is the board that runs, which has this file from now on. */
  | { readonly type: 'boardSave'; readonly reqId: number; readonly board: BoardPayload; readonly path?: string; readonly running: boolean }
  // --- several chips (ZADANI.md §6.4, §10.4, §12, M10)
  /** Mode "stop all sessions" of the GDB servers: the stop of one chip sends a stop reply to every waiting session (A-014). */
  | { readonly type: 'setStopAll'; readonly enabled: boolean }
  /** Scheduler of the board: causal (default) or lockstep (the slow reference, same result). */
  | { readonly type: 'setScheduler'; readonly scheduler: 'causal' | 'lockstep' }
  /** Waveforms of nets for the logic analyzer, up to the confirmed time; answered by a `waveforms` event with the same `reqId`. */
  | { readonly type: 'readWaveforms'; readonly nets: readonly string[]; readonly fromNs: number; readonly toNs: number; readonly reqId: number }
  // --- source view (ZADANI.md §9, §12, M7)
  /** Read a source file named by the line table; answered by a `source` event with the same `reqId`. */
  | { readonly type: 'readSource'; readonly chipId: ChipId; readonly path: string; readonly reqId: number }
  /** Map a prefix of the paths of the line table to another directory (`to` empty: remove the mapping); answered by `sourceRoots`. */
  | { readonly type: 'setSourceRoot'; readonly from: string; readonly to: string };

/** One mapping of a source root (the paths of the line table start with `from`, the files lie below `to`). */
export interface SourceRoot {
  readonly from: string;
  readonly to: string;
}

/** A hold that keeps the board stopped (ZADANI.md §10.2). */
export interface HoldInfo {
  readonly chipId: ChipId;
  readonly owner: 'ui' | 'gdb';
}

export type OverloadAnswer = 'continue' | 'lessOutput' | 'pause';

/** What kept the board busy in the last second of real time before it was paused (F13, M33); all numbers are per second. */
export type OverloadCause =
  /** Console output of a chip. */
  | { readonly kind: 'console'; readonly chipId: ChipId; readonly lines: number; readonly chars: number }
  /** Changes a component made on its nets; `component` is its type. */
  | { readonly kind: 'component'; readonly id: string; readonly component: string; readonly changes: number }
  /** New entries in the list of warnings. */
  | { readonly kind: 'warnings'; readonly count: number };

export interface BoardStateEvent {
  readonly type: 'boardState';
  readonly running: boolean;
  /** Board time in nanoseconds (potvrzený čas; ZADANI.md §6.5 arrives with the multi-chip board). */
  readonly timeNs: number;
  readonly mode: SpeedMode;
  readonly factor: number;
  /** Emulated time / real time. */
  readonly ratio: number;
  /** Why the board stopped on its own (`halted`, `held`, `timeRange`), or null. */
  readonly stopped: string | null;
  /**
   * The emulator has paused the board, because a window does not keep up with it, and waits for `overloadAnswer`: the causes that stand out, the
   * strongest first (none: nothing does). Absent: there is no question.
   */
  readonly overload?: readonly OverloadCause[];
  /** Chips that keep the board stopped; the UI shows who is waited for (ZADANI.md §10.2). */
  readonly holds: readonly HoldInfo[];
  /** Active profile (ZADANI.md §6.8) and board seed, always visible in the UI. */
  readonly profile: string;
  readonly seed: number;
  /** Scheduler of the board and the GDB mode (M9, M10). */
  readonly scheduler?: 'causal' | 'lockstep';
  readonly stopAll?: boolean;
  /** What the variation mode drew at power-on (HSI of the chips, RAM pattern seed), one line per chip (ZADANI.md §6.8). */
  readonly drawn?: readonly string[];
  /** The recording (reverse debugging, M15): how far back the board can go, and where it stands. */
  readonly timeline?: Timeline;
}

/** One net of the board: its name and the pins / terminals on it (`chip.PD5`, `component.a`). */
export interface NetInfo {
  readonly name: string;
  readonly members: readonly string[];
  /** Other nets of the board file that resistors join with this one. */
  readonly joined?: readonly string[];
}

/** The level of a net over time for the logic analyzer: the level at `fromNs` and every change after it. */
export interface WaveformInfo {
  readonly name: string;
  readonly initial: 0 | 1;
  readonly edges: ReadonlyArray<readonly [timeNs: number, level: 0 | 1]>;
  /** The net floats / shorts at some time of the range (A-015, A-016). */
  readonly anomaly: boolean;
}

/** One pin as the UI shows it. */
export interface PinInfo {
  readonly name: string;
  readonly mode: 'input' | 'input-pull' | 'analog' | 'output' | 'output-od' | 'af' | 'af-od' | 'unavailable';
  /** Level of the pin's net. */
  readonly level: 0 | 1;
  /** Nothing drives the net (reads as the default level, A-015). */
  readonly floating: boolean;
  readonly short: boolean;
  readonly net: string;
  /** Number of the pin of the package, or null: the GPIO is not brought out (M20). */
  readonly lead: string | null;
  /** Other GPIO bonded to the same pin of the package. */
  readonly shared: readonly string[];
  /** What the UI forces on the pin. */
  readonly forced: 'z' | '0' | '1';
}

/** The program of a chip as it travels between the board editor and the host. */
export interface BoardProgram {
  readonly chipId: ChipId;
  readonly name: string;
  /** The file of this computer it was read from; null: the image alone (an example, a lesson). */
  readonly path: string | null;
  /** The ELF; null: the file could not be read. */
  readonly bytes: Uint8Array | null;
}

/** A whole board as data (the board editor, M29). */
export interface BoardPayload {
  /** Text of a `board.json`; the firmware is in `programs`. */
  readonly text: string;
  /** The board file it was opened from or saved to. */
  readonly file: string | null;
  /** It differs from that file: changed in the editor or in the window since. */
  readonly unsaved: boolean;
  readonly programs: readonly BoardProgram[];
}

/** One component of the board as the UI draws it. */
export interface ComponentInfo {
  readonly id: string;
  readonly type: string;
  readonly props: Readonly<Record<string, string | number | boolean>>;
  /** Net of its first terminal (of an LED, a button and a resistor: of the terminal with a chip on it). */
  readonly net: string | null;
  readonly level: number;
  /** Fraction of the last 50 ms of board time an LED was lit (one that blinks fast looks dimmed); 0 for every other component. */
  readonly duty: number;
}

export type ChipRunState = 'running' | 'sleeping' | 'halted';

/** One symbol of the loaded ELF (functions and objects), for the disassembly and the memory view. */
export interface SymbolInfo {
  readonly name: string;
  readonly addr: number;
  readonly size: number;
  readonly type: string;
}

/** State of one chip for its panel. Sent when the chip stops and 30× per second while it runs. */
export interface ChipStateEvent extends ChipScoped {
  readonly type: 'chipState';
  readonly state: ChipRunState;
  /** `breakpoint`, `ebreak`, `step`, `pause`, `reset` when halted, else null. */
  readonly haltReason: string | null;
  /** x0–x15 and the pc (17 values). */
  readonly regs: readonly number[];
  readonly csrs: Readonly<Record<string, number>>;
  readonly cycles: number;
  readonly hclkHz: number;
  /** Board time of the chip's next instruction (ns). */
  readonly timeNs: number;
  readonly breakpoints: readonly number[];
  /** Is a debugger (emulated programmer) attached? */
  readonly debuggerAttached: boolean;
  /** Is the chip held by a GDB session? */
  readonly heldBy: 'ui' | 'gdb' | null;
  /** The program sends on a serial line and no serial monitor listens (M42): the pins of its USART. */
  readonly unreadSerial?: { readonly tx: string; readonly rx: string | null };
  /** The file of the program was written again and holds another program now (F16, M43): when, in ms of the file system. The user may load it. */
  readonly newerFirmware?: number;
}

/** Description of a chip and its firmware; sent when the ELF is (re)loaded and on `refresh`. */
export interface ChipInfoEvent extends ChipScoped {
  readonly type: 'chipInfo';
  /** Part and package of the chip (M20). */
  readonly part: string;
  readonly package: string;
  /** The timing table the chip uses and where it comes from (M24, §5.11.6); null with the instruction model. */
  readonly timing: { readonly tableHash: string; readonly origin: string; readonly date: string; readonly custom: boolean; readonly valid: boolean; readonly part: string | null } | null;
  readonly firmware: string | null;
  readonly symbols: readonly SymbolInfo[];
  readonly flashBase: number;
  readonly flashSize: number;
  readonly ramBase: number;
  readonly ramSize: number;
  /** TCP port of the GDB server of this chip on 127.0.0.1 (ZADANI.md §10.3), or null while it is not listening. */
  readonly gdbPort: number | null;
  /** The flash no longer holds the loaded ELF (e.g. after a `load` from GDB): symbols and DWARF may disagree (§10.3). */
  readonly flashModified: boolean;
  /** Line table of the ELF (DWARF `.debug_line`: address ↔ file:line) for the source view, or null. */
  readonly lines: LineTableData | null;
}

export interface WarningInfo {
  readonly id: string;
  readonly chipId?: ChipId;
  readonly pc?: number;
  readonly timeNs: number;
  readonly message: string;
  readonly count: number;
  /** What it is about (`WarningRecord.subject`), when the rules of the board know it. */
  readonly subject?: string;
}

export type EmuEvent =
  /** Answer to `ping`; `host` identifies the answering process. */
  | { readonly type: 'pong'; readonly seq: number; readonly host: string }
  /**
   * What has changed since the last publication: states of the board, the chips and the pins, warnings, console output. A window gets the next one
   * only after it has confirmed this one (`published`), so they never pile up in front of a slow window (F13, M32).
   */
  | { readonly type: 'publication'; readonly seq: number; readonly events: readonly EmuEvent[] }
  | BoardStateEvent
  | ChipStateEvent
  | ChipInfoEvent
  /** Console output of a chip up to the confirmed time (ZADANI.md §6.5). */
  | ({
      readonly type: 'console';
      /** The text a serial monitor received: `chipId` is the name of the component (M42). */
      readonly serial?: true;
      /** Board time of the first piece. */
      readonly timeNs: number;
      readonly bytes: Uint8Array;
      /** The pieces `bytes` is made of, `[board time, length in bytes]` in order: the UI shows the console as of the time the board stands at (M15). */
      readonly parts?: ReadonlyArray<readonly [timeNs: number, length: number]>;
      /** Output left out right before `bytes`, because the window did not keep up: from which board time, how many ends of lines and bytes (M32). */
      readonly skipped?: { readonly timeNs: number; readonly lines: number; readonly bytes: number };
    } & ChipScoped)
  | ({ readonly type: 'memory'; readonly reqId: number; readonly addr: number; readonly bytes: Uint8Array } & ChipScoped)
  /** A source file: `text` null when it could not be read (`message` says why); `resolved` is the path that was read. */
  | ({ readonly type: 'source'; readonly reqId: number; readonly path: string; readonly text: string | null; readonly resolved: string | null; readonly message: string | null } & ChipScoped)
  /** The source root mappings in force. */
  | { readonly type: 'sourceRoots'; readonly roots: readonly SourceRoot[] }
  /** The board file asked for by `saveBoard` (text of the file, a name to save it under). */
  | { readonly type: 'boardFile'; readonly name: string; readonly text: string }
  /** `saveBoard` with a path is done: the board file and the firmware images copied beside it (paths relative to the board file). */
  | { readonly type: 'boardSaved'; readonly path: string; readonly copied: readonly string[] }
  /** The answer to a request of the board editor; `error` says why it could not be done. */
  | { readonly type: 'boardReply'; readonly reqId: number; readonly error: string | null; readonly board?: BoardPayload; readonly text?: string; readonly copied?: readonly string[] }
  /** The session file asked for by `exportSession` (text of the file, a name to save it under). */
  | { readonly type: 'sessionFile'; readonly name: string; readonly text: string }
  /** A time jump (`stepBack`, `reverseContinue`, `seek`) is finished: the board stands where it was asked to (the replay can take seconds, the UI waits for this). */
  | { readonly type: 'reverseDone'; readonly ok: boolean }
  /** The board was replaced (a board file, an example, a lesson or a session was opened): the windows drop everything they hold about the old one; its full state follows. */
  | { readonly type: 'boardReplaced'; readonly chipIds: readonly ChipId[] }
  /** The description of the board, without its programs: what its drawing is made of (M36). After `boardReplaced`, and to a window that asks with `refresh`. */
  | { readonly type: 'boardSpec'; readonly spec: BoardSpec }
  /** The nets of the board (static for a loaded board). */
  | { readonly type: 'boardNets'; readonly nets: readonly NetInfo[] }
  | { readonly type: 'waveforms'; readonly reqId: number; readonly fromNs: number; readonly toNs: number; readonly confirmedNs: number; readonly nets: readonly WaveformInfo[] }
  /** Pins and components at the confirmed time. */
  | { readonly type: 'pins'; readonly timeNs: number; readonly chips: ReadonlyArray<{ readonly chipId: ChipId; readonly pins: readonly PinInfo[] }>; readonly components: readonly ComponentInfo[] }
  /** All confirmed warnings with their counts (ZADANI.md §11). */
  | { readonly type: 'warnings'; readonly warnings: readonly WarningInfo[] }
  /** A warning from the emulator (ZADANI.md §11); de-duplicated, `count` grows. */
  | ({ readonly type: 'warning' } & WarningInfo)
  /** A command failed (bad address, flash write while running, …). */
  | { readonly type: 'error'; readonly message: string };

export type EmuMessage = EmuCommand | EmuEvent;
