// One GDB Remote Serial Protocol session over one connection (ZADANI.md §10.3, §10.4).
// Protocol: https://sourceware.org/gdb/onlinedocs/gdb/Remote-Protocol.html . The session knows nothing about sockets
// (`send` / `close` are injected) and nothing about the emulator (everything goes through `GdbTarget`), so it can be
// tested with byte arrays alone.
import { PacketParser, encodePacket, fromHex, hex2, parseU32le, toHex, u32le, unescapeBinary } from './packet';
import type { Incoming } from './packet';
import { SIGTRAP } from './target';
import type { GdbTarget, StopInfo } from './target';
import { TARGET_XML } from './targetXml';

/** `PacketSize` we announce (hex in `qSupported`): memory transfers are cut to fit (§10.3). */
export const PACKET_SIZE = 0x1000;

const HELP = [
  'monitor commands of the CH32V003 emulator:',
  '  reset halt (reset init)   reset the chip and stop before the first instruction',
  '  reset (reset run)         reset the chip and let it run',
  '  halt                      stop the chip',
  '  resume                    let the chip run',
  '  recording                 the range of the recording that reverse-stepi / reverse-continue reach',
  '  elf <absolute path>       load this ELF into the chip like Open ELF… in the app (flash, symbols and',
  '                            source lines for the emulator UI, cold start); the chip stays halted',
  '  help                      this text',
  '',
].join('\n');

export interface SessionOptions {
  readonly target: GdbTarget;
  /** Write bytes to the connection. */
  send(bytes: Uint8Array): void;
  /** Close the connection (after `D`, `k` in non-extended mode). */
  close(): void;
  /** Trace of the protocol (tests, debugging): `<` received, `>` sent. */
  log?(direction: '<' | '>', text: string): void;
}

export class GdbSession {
  private readonly parser = new PacketParser();
  private noAck = false;
  private extended = false;
  /** A `c` / `vCont;c` is in progress: the stop reply is sent when the target reports a stop. */
  private running = false;
  private lastStop: StopInfo;
  private lastSent: Uint8Array | null = null;
  private supportsSwbreak = false;
  private disposed = false;

  constructor(private readonly o: SessionOptions) {
    this.lastStop = o.target.attach((info) => this.onTargetStop(info));
  }

  /** Bytes from the connection. */
  receive(chunk: Uint8Array): void {
    if (this.disposed) return;
    for (const item of this.parser.push(chunk)) this.handle(item);
  }

  /** The connection is gone: the hold is released (§10.4 "Odpojení relace"). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.o.target.detach();
  }

  // --------------------------------------------------------------- framing

  private handle(item: Incoming): void {
    switch (item.kind) {
      case 'ack':
        this.lastSent = null;
        break;
      case 'nack':
        if (this.lastSent) this.o.send(this.lastSent);
        break;
      case 'interrupt':
        this.o.log?.('<', '^C');
        if (this.running) this.o.target.interrupt();
        break;
      case 'packet': {
        if (!this.noAck) this.o.send(Uint8Array.of(item.checksumOk ? 0x2b : 0x2d));
        if (!item.checksumOk) break;
        this.o.log?.('<', latin1(item.payload));
        // while the chip runs only Ctrl-C is meaningful (GDB sends nothing else)
        if (this.running) break;
        this.command(item.payload);
        break;
      }
    }
  }

  private reply(payload: string): void {
    this.o.log?.('>', payload.length > 200 ? payload.slice(0, 200) + '…' : payload);
    const bytes = encodePacket(payload);
    this.lastSent = this.noAck ? null : bytes;
    this.o.send(bytes);
  }

  // ------------------------------------------------------------- stop replies

  private stopReply(info: StopInfo): string {
    const sig = hex2(info.signal);
    const pc = this.o.target.readRegister(16);
    // T<signal> with the pc and the reason, so GDB does not need an extra `g` after every stop
    const why = info.reason === 'breakpoint' && this.supportsSwbreak ? 'swbreak:;' : info.reason === 'replay-begin' ? 'replaylog:begin;' : '';
    return `T${sig}10:${u32le(pc)};thread:1;${why}`;
  }

  private onTargetStop(info: StopInfo): void {
    this.lastStop = info;
    if (!this.running) return; // a stop GDB did not ask for (e.g. the UI paused): `?` reports it later
    this.running = false;
    this.reply(this.stopReply(info));
  }

  // ---------------------------------------------------------------- commands

  private command(raw: Uint8Array): void {
    const text = latin1(raw);
    const t = this.o.target;
    const c = text[0] ?? '';
    try {
      switch (c) {
        case '?':
          return this.reply(this.stopReply(this.lastStop));
        case 'g':
          return this.reply(t.readRegisters().map(u32le).join(''));
        case 'G': {
          const vals = splitRegs(text.slice(1));
          if (!vals) return this.reply('E01');
          t.writeRegisters(vals);
          return this.reply('OK');
        }
        case 'p': {
          const n = parseInt(text.slice(1), 16);
          if (!(n >= 0 && n <= 16)) return this.reply('E01');
          return this.reply(u32le(t.readRegister(n)));
        }
        case 'P': {
          const m = /^P([0-9a-fA-F]+)=([0-9a-fA-F]{8})$/.exec(text);
          if (!m) return this.reply('E01');
          const n = parseInt(m[1]!, 16);
          const v = parseU32le(m[2]!);
          if (!(n >= 0 && n <= 16) || v === null) return this.reply('E01');
          t.writeRegister(n, v);
          return this.reply('OK');
        }
        case 'm': {
          const m = /^m([0-9a-fA-F]+),([0-9a-fA-F]+)$/.exec(text);
          if (!m) return this.reply('E01');
          const addr = parseInt(m[1]!, 16) >>> 0;
          const len = Math.min(parseInt(m[2]!, 16), (PACKET_SIZE - 8) >> 1);
          return this.reply(toHex(t.readMemory(addr, len)));
        }
        case 'M': {
          const m = /^M([0-9a-fA-F]+),([0-9a-fA-F]+):([0-9a-fA-F]*)$/.exec(text);
          if (!m) return this.reply('E01');
          const bytes = fromHex(m[3]!);
          if (!bytes || bytes.length !== parseInt(m[2]!, 16)) return this.reply('E01');
          t.writeMemory(parseInt(m[1]!, 16) >>> 0, bytes);
          return this.reply('OK');
        }
        case 'X': {
          // X addr,length:binary data (`}` escapes); `X addr,0:` probes support
          const colon = raw.indexOf(0x3a);
          if (colon < 0) return this.reply('E01');
          const head = /^X([0-9a-fA-F]+),([0-9a-fA-F]+)$/.exec(latin1(raw.subarray(0, colon)));
          if (!head) return this.reply('E01');
          const data = unescapeBinary(raw.subarray(colon + 1));
          if (data.length !== parseInt(head[2]!, 16)) return this.reply('E01');
          if (data.length > 0) t.writeMemory(parseInt(head[1]!, 16) >>> 0, data);
          return this.reply('OK');
        }
        case 'Z':
        case 'z': {
          const m = /^[Zz]([0-4]),([0-9a-fA-F]+),([0-9a-fA-F]+)/.exec(text);
          if (!m) return this.reply('E01');
          if (m[1] !== '0' && m[1] !== '1') return this.reply(''); // watchpoints: not supported yet
          const addr = parseInt(m[2]!, 16) >>> 0;
          if (c === 'Z') t.setBreakpoint(addr);
          else t.clearBreakpoint(addr);
          return this.reply('OK');
        }
        case 'c':
        case 's': {
          const addr = text.length > 1 ? parseInt(text.slice(1), 16) : NaN;
          if (!Number.isNaN(addr)) t.writeRegister(16, addr >>> 0);
          return c === 'c' ? this.doContinue() : this.doStep();
        }
        case 'v':
          return this.vPacket(text);
        case 'q':
        case 'Q':
          return this.queryPacket(text, raw);
        case 'H':
          return this.reply('OK'); // one thread
        case 'T':
          return this.reply('OK');
        case '!':
          this.extended = true;
          return this.reply('OK');
        case 'b':
          // `bs` / `bc` (reverse step / continue, ZADANI.md §7.4): only when the target records the run (qSupported announced it)
          if (text === 'bs' && t.reverseStep) return this.doReverse(() => t.reverseStep!());
          if (text === 'bc' && t.reverseContinue) return this.doReverse(() => t.reverseContinue!());
          return this.reply('');
        case 'D':
          this.reply('OK');
          this.dispose();
          this.o.close();
          return;
        case 'k':
          // kill: the chip is not ours to kill; it is released and goes on with the board (§10.3)
          this.dispose();
          if (!this.extended) this.o.close();
          return;
        case 'R':
          t.resetChip(true);
          this.lastStop = { signal: SIGTRAP, reason: 'reset' };
          return;
        default:
          return this.reply(''); // unknown packet: empty reply
      }
    } catch (e) {
      this.o.log?.('>', `error: ${e instanceof Error ? e.message : String(e)}`);
      return this.reply('E01');
    }
  }

  private doContinue(): void {
    this.running = true;
    this.o.target.resume();
  }

  /** Reverse step / continue: the board replays inside the call, the stop reply follows at once. */
  private doReverse(go: () => StopInfo): void {
    let info: StopInfo;
    try {
      info = go();
    } catch (e) {
      this.out(`reverse debugging is not available: ${e instanceof Error ? e.message : String(e)}\n`);
      return this.reply('E01');
    }
    this.lastStop = info;
    this.reply(this.stopReply(info));
  }

  private doStep(): void {
    // `null`: the step waits for the board (a breakpoint of another chip came first, §10.4); the stop reply follows through `onStop`
    this.running = true;
    const info = this.o.target.step();
    if (info === null) return;
    this.running = false;
    this.lastStop = info;
    this.reply(this.stopReply(info));
  }

  private vPacket(text: string): void {
    if (text === 'vMustReplyEmpty') return this.reply('');
    if (text === 'vCont?') return this.reply('vCont;c;C;s;S;t');
    if (text.startsWith('vCont;')) {
      // the first action decides (a single thread): c, C<sig>, s, S<sig>; `t` stops
      const first = text.slice(6).split(';')[0] ?? '';
      const action = first.split(':')[0]![0];
      if (action === 'c' || action === 'C') return this.doContinue();
      if (action === 's' || action === 'S') return this.doStep();
      if (action === 't') {
        this.o.target.interrupt();
        return;
      }
      return this.reply('E01');
    }
    if (text.startsWith('vKill')) {
      this.dispose();
      return this.reply('OK');
    }
    if (text.startsWith('vRun')) return this.reply(''); // restarting a program is not supported: use `monitor reset halt`
    return this.reply('');
  }

  private queryPacket(text: string, _raw: Uint8Array): void {
    const t = this.o.target;
    if (text.startsWith('qSupported')) {
      this.supportsSwbreak = text.includes('swbreak+');
      const reverse = this.o.target.canReverse === true ? ';ReverseStep+;ReverseContinue+' : '';
      return this.reply(`PacketSize=${PACKET_SIZE.toString(16)};QStartNoAckMode+;qXfer:features:read+;swbreak+;hwbreak+;vContSupported+${reverse}`);
    }
    if (text === 'QStartNoAckMode') {
      this.reply('OK');
      this.noAck = true;
      return;
    }
    if (text.startsWith('qXfer:features:read:')) {
      const m = /^qXfer:features:read:([^:]*):([0-9a-fA-F]+),([0-9a-fA-F]+)$/.exec(text);
      if (!m || m[1] !== 'target.xml') return this.reply('E00');
      const off = parseInt(m[2]!, 16);
      const len = Math.min(parseInt(m[3]!, 16), PACKET_SIZE - 16);
      const part = TARGET_XML.slice(off, off + len);
      return this.reply((off + len < TARGET_XML.length ? 'm' : 'l') + part);
    }
    if (text === 'qAttached') return this.reply('1');
    if (text === 'qC') return this.reply('QC1');
    if (text === 'qfThreadInfo') return this.reply('m1');
    if (text === 'qsThreadInfo') return this.reply('l');
    if (text.startsWith('qThreadExtraInfo')) return this.reply(toHex(Uint8Array.from(`CH32V003 ${t.chipId}`, (ch) => ch.charCodeAt(0))));
    if (text.startsWith('qSymbol')) return this.reply('OK');
    if (text.startsWith('qRcmd,')) return this.monitor(text.slice(6));
    return this.reply('');
  }

  // ----------------------------------------------------------- monitor (qRcmd)

  private out(text: string): void {
    this.reply('O' + toHex(Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff)));
  }

  private monitorElf(file: string): void {
    const t = this.o.target;
    if (!t.loadFile) {
      this.out('this target cannot load files\n');
      return this.reply('E01');
    }
    if (file === '') {
      this.out("usage: monitor elf <absolute path to the .elf>\n");
      return this.reply('E01');
    }
    // GDB quotes nothing in `monitor`; a path in quotes (copied from a shell) is accepted too
    const unquoted = /^"(.*)"$/.exec(file)?.[1] ?? /^'(.*)'$/.exec(file)?.[1] ?? file;
    try {
      const msg = t.loadFile(unquoted);
      this.running = false;
      this.lastStop = { signal: SIGTRAP, reason: 'reset' };
      this.out(msg + '\n');
      return this.reply('OK');
    } catch (e) {
      this.out((e instanceof Error ? e.message : String(e)) + '\n');
      return this.reply('E01');
    }
  }

  private monitor(hex: string): void {
    const bytes = fromHex(hex);
    if (!bytes) return this.reply('E01');
    const cmd = latin1(bytes).trim().replace(/\s+/g, ' ');
    const t = this.o.target;
    // `elf <path>`: the path is taken as it is (UTF-8, spaces kept), not from the normalized command
    const raw = new TextDecoder().decode(bytes).trim();
    if (/^elf(\s|$)/.test(raw)) return this.monitorElf(raw.slice(3).trim());
    switch (cmd) {
      case 'reset halt':
      case 'reset init':
        t.resetChip(true);
        this.lastStop = { signal: SIGTRAP, reason: 'reset' };
        this.out('chip reset, halted before the first instruction\n');
        return this.reply('OK');
      case 'reset':
      case 'reset run':
        t.resetChip(false);
        this.out('chip reset, running\n');
        return this.reply('OK');
      case 'halt':
        this.lastStop = t.halt();
        this.out('halted\n');
        return this.reply('OK');
      case 'resume':
        // GDB does not wait for this: a later stop is reported at the next `?`
        t.resume();
        this.out('running\n');
        return this.reply('OK');
      case 'recording':
        this.out((t.recording?.() ?? 'this target does not record the run') + '\n');
        return this.reply('OK');
      case 'help':
      case '':
        this.out(HELP);
        return this.reply('OK');
      default:
        this.out(`Unknown monitor command '${cmd}'. Try 'monitor help'.\n`);
        return this.reply('E01');
    }
  }
}

function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
}

function splitRegs(hex: string): number[] | null {
  if (hex.length !== 17 * 8) return null;
  const out: number[] = [];
  for (let i = 0; i < 17; i++) {
    const v = parseU32le(hex.slice(i * 8, i * 8 + 8));
    if (v === null) return null;
    out.push(v);
  }
  return out;
}


