// Controller of the board in the utility process: executes the commands of the windows (and, from M5,
// of the GDB stubs) against the board and its driver and publishes what changed (ZADANI.md §4, §6.5).
// Node-free, so it can be tested with a fake environment (test/controller.test.ts).
import { HaltReason, disassemble, haltReasonName, sessionToText } from '@ch32v003/core';
import type { Board, BoardEvent, BoardStateEvent, ReverseOutcome, ChipInfoEvent, ChipStateEvent, EmuCommand, EmuEvent, OverloadAnswer, OverloadCause, SourceRoot, WarningInfo, WaveformInfo } from '@ch32v003/core';
import { BoardDriver } from './boardDriver';
import type { DriverEnv, DriverState } from './boardDriver';
import type { FirmwareFile } from './boardData';
import { BusyLog } from './overload';

/** Result of reading a source file (ZADANI.md §12): its text, or why it could not be read. */
export interface SourceResult {
  readonly text: string | null;
  readonly resolved: string | null;
  readonly message: string | null;
}

/** Where the source files come from (the utility process reads the disk; a test or the browser mock fake it). */
export interface SourceProvider {
  /** Synchronous on disk; the browser mock fetches the file, hence a promise is allowed. */
  read(path: string): SourceResult | Promise<SourceResult>;
  roots(): readonly SourceRoot[];
  setRoot(from: string, to: string): void;
}

/** The windows as the controller sees them (`BoardHost`): do they keep up with the board (F13, M33)? */
export interface WindowWatch {
  /** The board starts: what was measured before does not count. */
  restart(): void;
  /** Asked with every publication of the running board. */
  overloaded(): boolean;
  /** Send less console output from now on (R2). */
  lessOutput(): void;
}

/** Chip state and output are published at most this often while the board runs. */
const PUBLISH_PERIOD_MS = 33;

export class BoardController {
  readonly driver: BoardDriver;
  private lastPublish = -Infinity;
  private lastWarnSignature = '';
  private readonly firmwareNames = new Map<string, string>();
  /** The files of this computer the firmware came from (`saveBoard` refers to them). */
  private readonly firmwareFiles = new Map<string, FirmwareFile>();
  /** Chips whose file holds another program now, and when it was written (`firmwareWatch.ts`). */
  private newer: ReadonlyMap<string, number | null> = new Map();
  /** GDB ports per chip once the servers listen (shown by the UI). */
  readonly gdbPorts = new Map<string, number>();
  private lastRunning = false;
  private readonly busy = new BusyLog();
  /** The board is paused because a window does not keep up, and the user is asked what to do: why it was busy. Null: no question. */
  private overload: readonly OverloadCause[] | null = null;
  /** The user has said "continue": not asked again on this board (R1). */
  private overloadAccepted = false;

  constructor(
    readonly board: Board,
    env: DriverEnv,
    private readonly broadcast: (event: EmuEvent) => void,
    private readonly sources: SourceProvider | null = null,
    private readonly windows: WindowWatch | null = null,
  ) {
    this.driver = new BoardDriver(
      board,
      env,
      (s) => this.onDriverState(s),
      () => this.onSlice(env.now()),
    );
    board.onEvent((e) => this.onBoardEvent(e));
    this.now = env.now;
    this.env = env;
  }

  private readonly now: () => number;
  private readonly env: DriverEnv;

  // ------------------------------------------------------------ commands

  handle(command: EmuCommand, reply: (event: EmuEvent) => void): void {
    try {
      this.dispatch(command, reply);
    } catch (e) {
      reply({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  private dispatch(c: EmuCommand, reply: (event: EmuEvent) => void): void {
    const b = this.board;
    switch (c.type) {
      case 'ping':
      case 'published':
      case 'windowVisible':
      case 'askWhenBusy':
        break; // for the connection of the window (BoardHost)
      case 'overloadAnswer':
        this.answerOverload(c.answer);
        break;
      case 'run':
        this.run();
        break;
      case 'pause':
        this.pause();
        break;
      case 'setSpeed':
        this.driver.setSpeed(c.mode, c.factor ?? 1);
        break;
      case 'loadElf':
        this.loadElf(c.chipId, new Uint8Array(c.bytes), c.name, c.path);
        break;
      case 'step':
        this.step(c.chipId);
        break;
      case 'stepOver':
        this.stepOver(c.chipId);
        break;
      case 'stepOut':
        this.stepOut(c.chipId);
        break;
      case 'stepBack':
        this.reverse(() => b.reverseStep(c.chipId), reply);
        break;
      case 'reverseContinue':
        this.reverse(() => b.reverseContinue(), reply);
        break;
      case 'seek':
        this.reverse(() => b.seek(c.timeNs), reply);
        break;
      case 'exportSession':
        reply({ type: 'sessionFile', name: 'session.ch32v003-session.json', text: sessionToText(b.exportSession({ embedFirmware: c.embedFirmware !== false })) });
        break;
      case 'importSession':
        throw new Error('importSession is handled by the utility process entry');
      case 'reset':
        this.driver.pause();
        b.reset({ cold: c.cold === true });
        this.publish();
        break;
      case 'resetChip':
        this.driver.pause();
        b.resetChip(c.chipId, { halt: c.halt === true });
        this.publish();
        break;
      case 'consoleInput':
        b.sendConsoleInput(c.chipId, c.text);
        break;
      case 'serialInput':
        b.sendSerial(c.componentId, c.text);
        this.publishPins();
        break;
      case 'setBreakpoint':
        if (c.enabled) b.chip(c.chipId).debug.addBreakpoint(c.addr);
        else b.chip(c.chipId).debug.removeBreakpoint(c.addr);
        this.publishChip(c.chipId);
        break;
      case 'readMemory':
        reply({ type: 'memory', chipId: c.chipId, reqId: c.reqId, addr: c.addr, bytes: b.chip(c.chipId).debug.readMemory(c.addr, Math.min(c.len, 65536)) });
        break;
      case 'refresh':
        for (const e of this.snapshotEvents()) reply(e);
        break;
      case 'setButton':
        b.setButton(c.componentId, c.pressed);
        this.publishPins();
        break;
      case 'setAnalog':
        b.setAnalog(c.componentId, c.volts);
        this.publishPins();
        break;
      case 'setTouch':
        b.setTouch(c.componentId, c.touched);
        this.publishPins();
        break;
      case 'setDeviceValue':
        b.setDeviceValue(c.componentId, c.name, c.value);
        this.publishPins();
        break;
      case 'setPin':
        b.forcePin(c.chipId, c.pin, c.drive);
        this.publishPins();
        break;
      case 'loadBoard':
        throw new Error('loadBoard is handled by the utility process entry');
      case 'openBoard':
      case 'reloadFirmware':
      case 'addSerialMonitor':
      case 'boardGet':
      case 'boardApply':
      case 'boardSave':
        throw new Error(`${c.type} is handled by the board host`);
      case 'setStopAll':
        b.stopAllSessions = c.enabled;
        this.broadcast(this.boardState());
        break;
      case 'setScheduler':
        this.driver.pause(); // the scheduler changes between batches
        b.scheduler = c.scheduler;
        this.broadcast(this.boardState());
        break;
      case 'readWaveforms':
        reply(this.waveforms(c.reqId, c.nets, c.fromNs, c.toNs));
        break;
      case 'readSource': {
        const r = this.sources ? this.sources.read(c.path) : { text: null, resolved: null, message: 'this host cannot read source files' };
        const answer = (x: SourceResult): void => reply({ type: 'source', chipId: c.chipId, reqId: c.reqId, path: c.path, text: x.text, resolved: x.resolved, message: x.message });
        if (r instanceof Promise) void r.then(answer);
        else answer(r);
        break;
      }
      case 'setSourceRoot':
        this.sources?.setRoot(c.from, c.to);
        this.broadcast({ type: 'sourceRoots', roots: this.sources?.roots() ?? [] });
        break;
      case 'clearWarnings':
        for (const chip of b.chips) chip.warnings.clear();
        this.lastWarnSignature = '';
        this.publishWarnings();
        break;
    }
  }

  // --------------------------------------------------------- operations

  /** Run: release the UI's holds and let the driver run; a hold by a GDB session keeps the board stopped. */
  run(): void {
    this.board.resumeOwner('ui');
    this.driver.run();
  }

  /** Pause at the nearest batch boundary: the loop stops and every chip is halted between instructions (ZADANI.md §6.6). */
  pause(): void {
    this.driver.pause();
    this.board.halt(HaltReason.PAUSE);
    this.publish();
  }

  /**
   * A window does not keep up: stop the loop between two batches and ask the user. The chips are not halted and a GDB session hears nothing (R5); the
   * result of the emulation stays the same.
   */
  private checkWindows(): void {
    if (this.windows === null || !this.windows.overloaded() || this.overloadAccepted) return;
    this.overload = this.busy.causes(this.board);
    this.driver.pause();
  }

  private answerOverload(answer: OverloadAnswer): void {
    if (this.overload === null) return; // answered in another window already
    if (answer === 'pause') {
      // from now on it is a pause like any other: the chips stand between instructions and can be stepped
      this.overload = null;
      this.pause();
      return;
    }
    this.overloadAccepted = true;
    if (answer === 'lessOutput') this.windows?.lessOutput();
    this.run();
  }

  step(chipId: string): void {
    this.driver.pause();
    this.board.step(chipId);
    this.publish();
  }

  /** Temporary breakpoints of a step over / step out, removed at the next stop of the board. */
  private temp: { readonly chipId: string; readonly added: number[]; readonly thenStep: boolean } | null = null;

  /** Disassembly of the instruction at `pc` of a chip (text and length in bytes). */
  private instructionAt(chipId: string, pc: number): { text: string; len: number } {
    const dbg = this.board.chip(chipId).debug;
    const read16 = (a: number): number => {
      const b = dbg.readMemory(a, 2);
      return b[0]! | (b[1]! << 8);
    };
    const l = disassemble(pc, read16, undefined, this.board.chip(chipId).cpu.zmmul);
    return { text: l.text, len: l.len };
  }

  /** Run the board with temporary breakpoints at `addrs` of the chip (the ones the user has not set already are removed at the next stop). */
  private runToTemporary(chipId: string, addrs: readonly number[], thenStep: boolean): void {
    const dbg = this.board.chip(chipId).debug;
    const added: number[] = [];
    for (const a of addrs) {
      if (dbg.hasBreakpoint(a)) continue;
      dbg.addBreakpoint(a);
      added.push(a);
    }
    this.temp = { chipId, added, thenStep };
    this.run();
  }

  /** Step over (F10): a call runs to the instruction after it, everything else is a step. */
  stepOver(chipId: string): void {
    const chip = this.board.chip(chipId);
    if (!chip.debug.halted) {
      // a sleeping chip of a board that stands: a step lets it idle to its wake-up (§10.4), there is no call to step over
      if (chip.cpu.state === 1 && !this.driver.state.running) this.step(chipId);
      return;
    }
    const pc = chip.debug.readRegister(16);
    const { text, len } = this.instructionAt(chipId, pc);
    if (/^(c\.)?jalr? [^,]*$/.test(text)) this.runToTemporary(chipId, [pc + len], false);
    else this.step(chipId);
  }

  /**
   * Step out (Shift+F11): the function the pc is in (the symbols of the ELF) runs until one of its `ret`s is reached, which then executes: the
   * chip stands in the caller. Without a symbol for the pc the return address in `ra` is the target.
   */
  stepOut(chipId: string): void {
    const chip = this.board.chip(chipId);
    if (!chip.debug.halted) {
      if (chip.cpu.state === 1 && !this.driver.state.running) this.step(chipId); // as in stepOver
      return;
    }
    const pc = chip.debug.readRegister(16);
    const fn = (chip.elf?.symbols ?? []).find((s) => s.type === 'func' && s.size > 0 && pc >= s.addr && pc < s.addr + s.size);
    if (fn === undefined) {
      const ra = chip.debug.readRegister(1);
      if (ra !== 0) this.runToTemporary(chipId, [ra & ~1], false);
      return;
    }
    const rets: number[] = [];
    for (let a = fn.addr; a < fn.addr + fn.size; ) {
      const { text, len } = this.instructionAt(chipId, a);
      if (/^(c\.)?ret$/.test(text) && a !== pc) rets.push(a);
      a += len;
    }
    if (rets.length === 0) this.step(chipId);
    else this.runToTemporary(chipId, rets, true);
  }

  /** At every stop of the board: the temporary breakpoints go; a step out that reached a `ret` executes it (after the stop has been published). */
  private endTemporary(reason: number, chipId: string): void {
    const t = this.temp;
    if (t === null) return;
    this.temp = null;
    const dbg = this.board.chip(t.chipId).debug;
    for (const a of t.added) dbg.removeBreakpoint(a);
    if (t.thenStep && reason === HaltReason.BREAKPOINT && chipId === t.chipId) this.env.yieldThen(() => this.step(t.chipId));
  }

  /**
   * Reverse debugging (ZADANI.md §7.4): pause the board between instructions, go back (one step of a chip, to the last breakpoint hit or to
   * a time of the recording), and show where the board stands. Everything the replay produced that was shown before stays out of the console.
   */
  private reverse(go: () => ReverseOutcome, reply: (event: EmuEvent) => void): void {
    this.pause();
    let r: ReverseOutcome;
    try {
      r = go();
    } catch (e) {
      reply({ type: 'reverseDone', ok: false });
      throw e;
    }
    if (r.kind === 'unavailable') reply({ type: 'error', message: r.message });
    this.publish();
    reply({ type: 'reverseDone', ok: r.kind !== 'unavailable' });
  }

  /** Names of the firmware files per chip (the UI shows them) and the files they came from; set when a board is opened. */
  setFirmware(names: ReadonlyMap<string, string>, files: ReadonlyMap<string, FirmwareFile> = new Map()): void {
    for (const [k, v] of names) this.firmwareNames.set(k, v);
    for (const [k, v] of files) this.firmwareFiles.set(k, v);
  }

  firmware(): { readonly names: ReadonlyMap<string, string>; readonly files: ReadonlyMap<string, FirmwareFile> } {
    return { names: this.firmwareNames, files: this.firmwareFiles };
  }

  /** Load an image into a chip; `file` is the file of this computer it was read from, when there is one. */
  loadElf(chipId: string, bytes: Uint8Array, name?: string, file?: string): void {
    this.driver.pause();
    this.board.loadFirmware(chipId, bytes, name ?? '');
    if (name !== undefined) this.firmwareNames.set(chipId, name);
    if (file !== undefined) this.firmwareFiles.set(chipId, { path: file, bytes: bytes.slice() });
    else this.firmwareFiles.delete(chipId);
    this.newer = new Map([...this.newer].filter(([id]) => id !== chipId));
    this.broadcast(this.chipInfo(chipId));
    this.publish();
  }

  /** What a look at the files of the programs has found (F16, M43). */
  setNewerFirmware(newer: ReadonlyMap<string, number | null>): void {
    const before = this.newer;
    this.newer = newer;
    for (const [chipId, t] of newer) if ((before.get(chipId) ?? null) !== t) this.publishChip(chipId);
  }

  // -------------------------------------------------------------- state

  private onDriverState(s: DriverState): void {
    if (s.running && !this.lastRunning) {
      this.overload = null; // whoever has started it (GDB, another window)
      this.windows?.restart();
    }
    if (this.lastRunning && !s.running) this.publish();
    else this.broadcast(this.boardState(s));
    this.lastRunning = s.running;
  }

  private onBoardEvent(e: BoardEvent): void {
    if (e.type === 'halted') {
      this.endTemporary(e.reason, e.chipId);
      // a halt that did not come from the loop itself (GDB Ctrl-C, step): the loop must not go on
      if (this.driver.state.running) this.driver.pause();
      // a stop caused by GDB shows in the UI, like a stop caused by the UI shows in GDB (§10.4)
      this.publish();
      return;
    }
    if (e.type === 'jumped') {
      // a jump in time started from outside the UI (reverse-stepi / reverse-continue in a GDB session): show where the board stands now
      this.publish();
      return;
    }
    if (e.type === 'waitingFor' || e.type === 'resumed') this.broadcast(this.boardState(this.driver.state));
  }

  /** Run control for the GDB servers (they are not the owners of the board's loop, ZADANI.md §6.6). */
  readonly runControl = {
    requestRun: (): void => this.driver.run(),
    requestPause: (): void => this.pause(),
    // `monitor elf <path>` from a GDB session: the same as Open ELF… (the UI gets the new symbols and source lines)
    loadFirmware: (chipId: string, bytes: Uint8Array, name: string, file?: string): void => this.loadElf(chipId, bytes, name, file),
  };

  private onSlice(nowMs: number): void {
    if (nowMs - this.lastPublish < PUBLISH_PERIOD_MS) return;
    this.publish();
    if (this.driver.state.running) this.checkWindows();
  }

  /** Publish the state of the board and the chips, console output and warnings (all of them confirmed by the board). */
  publish(): void {
    this.lastPublish = this.now();
    this.broadcast(this.boardState());
    // one message per chip and publication: the debug printf delivers a line in many small pieces (Q-014)
    const merged = new Map<string, { timeNs: number; parts: Uint8Array[]; times: Array<readonly [number, number]>; size: number }>();
    for (const o of this.board.takeConfirmedOutput()) {
      let m = merged.get(o.chipId);
      if (!m) merged.set(o.chipId, (m = { timeNs: o.timeNs, parts: [], times: [], size: 0 }));
      m.parts.push(o.bytes);
      m.times.push([o.timeNs, o.bytes.length]);
      m.size += o.bytes.length;
    }
    const output = new Map<string, { lines: number; chars: number }>();
    for (const [chipId, m] of merged) {
      const bytes = new Uint8Array(m.size);
      let k = 0;
      for (const p of m.parts) {
        bytes.set(p, k);
        k += p.length;
      }
      output.set(chipId, { lines: bytes.reduce((n, b) => n + (b === 10 ? 1 : 0), 0), chars: m.size });
      const serial = !this.board.chips.some((c) => c.config.chipId === chipId);
      this.broadcast({ type: 'console', chipId, ...(serial ? { serial } : {}), timeNs: m.timeNs, bytes, parts: m.times });
    }
    for (const chip of this.board.chips) this.broadcast(this.chipState(chip.config.chipId!));
    this.publishPins();
    this.busy.add(this.lastPublish, this.board.confirmedTimeNs, this.publishWarnings(), output);
  }

  /** Pins and components at the confirmed time (the UI shows pin levels, LEDs, buttons). */
  publishPins(): void {
    this.broadcast(this.pinsEvent());
  }

  pinsEvent(): EmuEvent {
    const v = this.board.pinsView();
    return { type: 'pins', timeNs: this.board.confirmedTimeNs, chips: v.chips, components: v.components };
  }

  private publishChip(chipId: string): void {
    this.broadcast(this.chipState(chipId));
  }

  /** Returns the length of the list. */
  private publishWarnings(): number {
    const list = this.warningList();
    const signature = list.map((w) => `${w.chipId}|${w.id}|${w.pc}|${w.count}`).join(';');
    if (signature !== this.lastWarnSignature) {
      this.lastWarnSignature = signature;
      this.broadcast({ type: 'warnings', warnings: list });
    }
    return list.length;
  }

  private warningList(): WarningInfo[] {
    return this.board.warnings().map((w) => ({ id: w.id, ...(w.chipId !== undefined ? { chipId: w.chipId } : {}), ...(w.pc !== undefined ? { pc: w.pc } : {}), timeNs: w.timeNs, message: w.message, count: w.count, ...(w.subject !== undefined && w.subject !== w.message ? { subject: w.subject } : {}) }));
  }

  /** Waveforms of nets up to the CONFIRMED time (ZADANI.md §6.5, §12): what the logic analyzer shows never gets undone. */
  waveforms(reqId: number, names: readonly string[], fromNs: number, toNs: number): EmuEvent {
    const confirmed = this.board.confirmedTimeNs;
    const to = Math.min(toNs, confirmed);
    const from = Math.max(0, Math.min(fromNs, to));
    const nets: WaveformInfo[] = [];
    for (const name of names) {
      const net = this.board.nets.net(name);
      if (!net) continue;
      const w = this.board.nets.waveform(net, from, to);
      const first = w[0]!;
      let anomaly = (first.code >> 1) !== 0;
      const edges: Array<readonly [number, 0 | 1]> = [];
      let level = (first.code & 1) as 0 | 1;
      for (const e of w.slice(1)) {
        if ((e.code >> 1) !== 0) anomaly = true;
        const l = (e.code & 1) as 0 | 1;
        if (l !== level) {
          edges.push([e.timeNs, l]);
          level = l;
        }
        if (edges.length >= 20_000) break;
      }
      nets.push({ name, initial: (first.code & 1) as 0 | 1, edges, anomaly });
    }
    return { type: 'waveforms', reqId, fromNs: from, toNs: to, confirmedNs: confirmed, nets };
  }

  boardState(s: DriverState = this.driver.state): BoardStateEvent {
    return {
      type: 'boardState',
      running: s.running,
      timeNs: this.board.confirmedTimeNs,
      mode: s.mode,
      factor: s.factor,
      ratio: s.ratio,
      stopped: s.stopped ? s.stopped.reason : null,
      holds: this.board.holds(),
      profile: this.board.profile,
      seed: this.board.seed,
      scheduler: this.board.scheduler,
      stopAll: this.board.stopAllSessions,
      drawn: this.board.drawnLines(),
      timeline: this.board.timeline(),
      ...(this.overload !== null ? { overload: this.overload } : {}),
    };
  }

  chipState(chipId: string): ChipStateEvent {
    const chip = this.board.chip(chipId);
    const cpu = chip.cpu;
    const regs = chip.debug.readRegisters();
    const held = this.board.holds().find((h) => h.chipId === chipId);
    const halted = chip.debug.halted;
    const unreadSerial = this.board.unreadSerial(chipId);
    const newer = this.newer.get(chipId) ?? null;
    return {
      type: 'chipState',
      chipId,
      state: halted ? 'halted' : cpu.state === 1 ? 'sleeping' : 'running',
      haltReason: halted ? haltReasonName(cpu.haltReason) : null,
      regs,
      csrs: chip.debug.readCsrs(),
      cycles: cpu.cycles,
      hclkHz: chip.time.freqHz,
      timeNs: chip.timeNs,
      breakpoints: chip.debug.breakpoints(),
      debuggerAttached: chip.debugmod.debuggerAttached,
      heldBy: held ? held.owner : null,
      ...(unreadSerial !== null ? { unreadSerial } : {}),
      ...(newer !== null ? { newerFirmware: newer } : {}),
    };
  }

  chipInfo(chipId: string): ChipInfoEvent {
    const chip = this.board.chip(chipId);
    const symbols = (chip.elf?.symbols ?? []).filter((s) => (s.type === 'func' || s.type === 'object') && s.name !== '').map((s) => ({ name: s.name, addr: s.addr, size: s.size, type: s.type }));
    return {
      type: 'chipInfo',
      chipId,
      firmware: this.firmwareNames.get(chipId) ?? null,
      symbols,
      part: chip.part.name,
      package: chip.part.package.name,
      timing: chip.timingInfo === null ? null : { tableHash: chip.timing.tableHash, origin: chip.timingInfo.origin, date: chip.timingInfo.date, custom: chip.timingInfo.custom, valid: chip.timingInfo.valid, part: chip.timingInfo.part },
      flashBase: chip.bus.mem.flash.base,
      flashSize: chip.bus.mem.flash.size,
      ramBase: chip.bus.mem.sram.base,
      ramSize: chip.bus.mem.sram.size,
      gdbPort: this.gdbPorts.get(chipId) ?? null,
      flashModified: chip.flashModifiedSinceElf(),
      lines: chip.elf?.lines?.toData() ?? null,
    };
  }

  /** Everything a new window needs. */
  snapshotEvents(): EmuEvent[] {
    const out: EmuEvent[] = [this.boardState()];
    for (const chip of this.board.chips) {
      out.push(this.chipInfo(chip.config.chipId!));
      out.push(this.chipState(chip.config.chipId!));
    }
    out.push({ type: 'boardNets', nets: this.board.netList() });
    out.push(this.pinsEvent());
    out.push({ type: 'warnings', warnings: this.warningList() });
    if (this.sources) out.push({ type: 'sourceRoots', roots: this.sources.roots() });
    return out;
  }
}


