// M42: the serial monitor on a board (faze/F16-arduino.md, A-065) and the decoder of a serial line that it shares with the logic analyzer and `emu run`.
// The monitor shows what the chip sends, what the user types comes back from `firmware/serial_echo` without a loss, a wrong speed shows as nonsense, and
// going back, a snapshot in the middle of a character and a session give the run forward again.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { checkDrawing } from '../src/board/check';
import { parseBoardJson } from '../src/board/boardConfig';
import { packSerial } from '../src/components/serial';
import { decodeUart } from '../src/util/uart';
import { utf8Decode } from '../src/util/utf8';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;

/** A chip with a monitor on its USART1; `text('m')` is what the monitor shows. */
function wired(elf: string, baud = 115_200, cfg: Partial<BoardConfig> = {}): MultiBoard {
  return multiBoard([{ id: 'A', elf }], [{ id: 'TXD', pins: ['A.PD5', 'm.rx'] }, { id: 'RXD', pins: ['A.PD6', 'm.tx'] }], { ...cfg, components: [{ id: 'm', type: 'serial-monitor', baud }] } as Partial<BoardConfig>);
}
const props = (b: Board): Record<string, unknown> => b.pinsView().components.find((c) => c.id === 'm')!.props;
/** The line `net` as the logic analyzer decodes it. */
const line = (b: Board, net: string, baud: number): string => {
  const w = b.nets.waveform(b.nets.net(net)!, 0, b.timeNs).filter((e) => e.code >> 1 === 0);
  return utf8Decode(decodeUart({ initial: 1, edges: w.map((e) => [e.timeNs, (e.code & 1) as 0 | 1]) }, baud).map((f) => f.byte));
};

describe('decoder of a serial line', () => {
  /** The edges of bytes at `bitNs`, from 0 on, 8N1. */
  const frames = (bytes: number[], bitNs: number, stop = 1): Array<[number, 0 | 1]> => {
    const out: Array<[number, 0 | 1]> = [];
    let lv = 1;
    bytes.forEach((b, n) => {
      [0, ...Array.from({ length: 8 }, (_, i) => (b >> i) & 1), stop].forEach((v, k) => {
        if (v !== lv) out.push([Math.round((n * 12 + k) * bitNs), v as 0 | 1]);
        lv = v;
      });
      if (lv === 0) out.push([Math.round((n * 12 + 10) * bitNs), 1]);
      lv = 1;
    });
    return out;
  };

  it('reads every byte, and says when the stop bit is wrong', () => {
    const all = Array.from({ length: 256 }, (_, i) => i);
    const good = decodeUart({ initial: 1, edges: frames(all, 1e9 / 115_200) }, 115_200);
    expect(good.map((f) => f.byte)).toEqual(all);
    expect(good.every((f) => f.ok)).toBe(true);
    expect(decodeUart({ initial: 1, edges: frames([0x55], 1000, 0) }, 1e6)).toMatchObject([{ byte: 0x55, ok: false }]);
  });

  it('a pulse shorter than half a bit begins no frame; a line that is low from the start waits for a falling edge', () => {
    expect(decodeUart({ initial: 1, edges: [[100, 0], [500, 1]] }, 1e6)).toEqual([]);
    expect(decodeUart({ initial: 0, edges: [[100, 1], ...frames([0x41], 1000).map(([t, l]) => [t + 5000, l] as const)] }, 1e6).map((f) => f.byte)).toEqual([0x41]);
  });
});

describe('serial monitor', () => {
  it.each([['serial_echo_9600.elf', 9600], ['serial_echo.elf', 115_200], ['serial_echo_230400.elf', 230_400]] as const)('%s: shows what the chip sends, the same as the logic analyzer reads', (elf, baud) => {
    const b = wired(elf, baud);
    b.board.runUntilTime(20 * MS);
    expect(b.text('m')).toBe('Type on or off.\n');
    expect(line(b.board, 'TXD', baud)).toBe('Type on or off.\n');
    expect(props(b.board)).toEqual({ baud, received: 16, errors: 0, waiting: 0, canSend: true, speedFits: true });
  });

  it('examples/uartdemo of ch32fun', { timeout: 60_000 }, () => {
    const b = wired('uartdemo.elf');
    b.board.runUntilTime(250 * MS);
    expect(b.text('m')).toMatch(/Count: 0\r?\nCount: 1\r?\n/);
    expect(b.text('m')).toBe(line(b.board, 'TXD', 115_200));
  });

  it('text of the user reaches the program and comes back: 1000 bytes at 9600 Bd without a loss', { timeout: 60_000 }, () => {
    const b = wired('serial_echo_9600.elf', 9600);
    b.board.runUntilTime(20 * MS);
    const sent = Array.from({ length: 1000 }, (_, i) => String.fromCharCode(33 + (i % 90))).join('');
    b.board.sendSerial('m', sent.slice(0, 400));
    b.board.sendSerial('m', sent.slice(400));
    expect(props(b.board)['waiting']).toBe(0); // (the monitor takes it when the board runs on)
    b.board.runUntilTime(21 * MS);
    expect(props(b.board)['waiting']).toBeGreaterThan(990);
    b.board.runUntilTime(1080 * MS);
    expect(b.text('m')).toBe(`Type on or off.\n${sent}`);
    expect([b.word('A', 'g_received'), b.word('A', 'g_errors'), props(b.board)['waiting']]).toEqual([1000, 0, 0]);
  });

  it('a command of the user switches the LED; characters of more bytes stay whole', () => {
    const b = wired('serial_echo.elf');
    const led = (): number => b.board.nets.read(b.board.nets.pinNet(0, 'PC4'), b.board.timeNs, 9, 0) & 1;
    b.board.runUntilTime(3 * MS);
    b.board.sendSerial('m', 'on\n');
    b.board.runUntilTime(6 * MS);
    expect(led()).toBe(1);
    b.board.sendSerial('m', 'žluť €\noff\n');
    b.board.runUntilTime(12 * MS);
    expect(led()).toBe(0);
    expect(b.text('m')).toBe('Type on or off.\non\nThe LED is on.\nžluť €\noff\nThe LED is off.\n');
  });

  it('a wrong speed shows as unreadable characters and counts the bad frames; the right one set while the board runs is good from the next character on', () => {
    const b = wired('serial_echo.elf', 9600);
    b.board.runUntilTime(3 * MS);
    expect(b.text('m')).not.toContain('Type');
    expect(b.text('m')).toContain('\ufffd');
    expect(props(b.board)['errors']).toBeGreaterThan(0);
    b.board.setDeviceValue('m', 'baud', 115_200);
    b.board.runUntilTime(4 * MS);
    expect(props(b.board)).toMatchObject({ baud: 115_200, errors: 0 });
    b.board.sendSerial('m', 'ok\n');
    b.board.runUntilTime(6 * MS);
    expect(b.text('m').endsWith('ok\n')).toBe(true);
  });

  it.each([['serial_echo.elf', 9600], ['serial_echo.elf', 57_600], ['serial_echo.elf', 230_400], ['serial_echo_9600.elf', 115_200], ['serial_echo_9600.elf', 19_200]] as const)('%s read at %i Bd: the monitor sees that the speed is another one', (elf, baud) => {
    const b = wired(elf, baud);
    b.board.runUntilTime(20 * MS);
    expect(props(b.board)['speedFits']).toBe(false);
  });

  it('only RX wired: it listens and drives nothing; the text of the user is refused', () => {
    const b = multiBoard([{ id: 'A', elf: 'serial_echo.elf' }], [{ id: 'TXD', pins: ['A.PD5', 'm.rx'] }], { components: [{ id: 'm', type: 'serial-monitor' }] });
    b.board.runUntilTime(3 * MS);
    expect(b.text('m')).toBe('Type on or off.\n');
    expect(props(b.board)['canSend']).toBe(false);
    expect(() => b.board.sendSerial('m', 'x')).toThrow(/TX of "m" is not wired/);
    expect(b.board.clusters.flatMap((c) => c.saveState({ histories: true }).histories)).toEqual([]);
  });

  it('only TX wired, and not wired at all', () => {
    const b = multiBoard([{ id: 'A', elf: 'serial_echo.elf' }], [{ id: 'RXD', pins: ['A.PD6', 'm.tx'] }], { components: [{ id: 'm', type: 'serial-monitor' }, { id: 'n', type: 'serial-monitor' }] });
    b.board.runUntilTime(3 * MS);
    b.board.sendSerial('m', 'on\n');
    b.board.runUntilTime(6 * MS);
    expect(b.word('A', 'g_received')).toBe(3);
    expect(b.text('m')).toBe('');
  });

  it('refuses a wrong speed, a text that is too long and another component', () => {
    expect(() => wired('serial_echo.elf', 100)).toThrow(/"baud" must be a whole number between 300 and 3000000/);
    const b = wired('serial_echo.elf').board;
    expect(() => b.sendSerial('m', 'x'.repeat(16_385))).toThrow(/too long/);
    expect(() => b.sendSerial('nobody', 'x')).toThrow(/unknown component/);
    expect(packSerial([1, 2, 3, 0xff])).toEqual([0x0303_0201, 0x0100_00ff]);
  });
});

describe('serial monitor and the run of the board', () => {
  const type = (b: Board): void => {
    b.sendSerial('m', 'on\nabcdefgh\n');
  };

  it.each([['', {}], [', batches of 7 us', { batchNs: 7_000 }], [', slices of 900 ns', { maxSliceNs: 900 }]] as const)('causal = lockstep%s', (_n, cfg) => {
    const [l, c] = [wired('serial_echo.elf', 115_200, { scheduler: 'lockstep' }), wired('serial_echo.elf', 115_200, cfg as Partial<BoardConfig>)];
    for (const x of [l, c]) {
      x.board.runUntilTime(2 * MS);
      type(x.board);
      x.board.runUntilTime(5 * MS);
    }
    expect(diffBoards(l.board, c.board, true)).toBeNull();
    expect(c.text('m')).toBe(l.text('m'));
  });

  it('a snapshot in the middle of a character, in both directions, continues identically', () => {
    const run = wired('serial_echo.elf');
    run.board.runUntilTime(2 * MS);
    type(run.board);
    run.board.runUntilTime(2_250_000);
    const state = structuredClone(run.board.saveState());
    expect(props(run.board)['waiting']).toBeGreaterThan(3);
    run.board.runUntilTime(5 * MS);
    const rest = wired('serial_echo.elf');
    rest.board.loadState(state);
    rest.board.runUntilTime(5 * MS);
    expect(diffBoards(run.board, rest.board, true)).toBeNull();
  });

  it('back in time and on again, and a session on another board: the text comes once and is the same', () => {
    const mk = (): MultiBoard => wired('serial_echo.elf', 115_200, { reverse: {} } as Partial<BoardConfig>);
    const forward = mk();
    forward.board.runUntilTime(2 * MS);
    type(forward.board);
    forward.board.runUntilTime(5 * MS);
    const text = forward.text('m');
    expect(text).toBe('Type on or off.\non\nThe LED is on.\nabcdefgh\n');

    const b = mk();
    b.board.runUntilTime(2 * MS);
    type(b.board);
    b.board.runUntilTime(5 * MS);
    expect(b.text('m')).toBe(text);
    // (a checkpoint lies at the very time of the input: the input must not come later than it did)
    b.board.seek(2_300_000); // in the middle of a character
    for (let k = 0; k < 3; k++) b.board.reverseStep('A');
    b.board.resume();
    b.board.runUntilTime(5 * MS);
    expect(diffBoards(forward.board, b.board, true)).toBeNull();

    const session = forward.board.exportSession({ embedFirmware: true });
    const again = Board.fromSession(structuredClone(session));
    again.runUntilTime(5 * MS);
    let replayed = '';
    for (const o of again.takeConfirmedOutput()) if (o.chipId === 'm') replayed += utf8Decode(o.bytes);
    expect(replayed).toBe(text);
  });
});

describe('wiring of a serial monitor', () => {
  const board = (rx: string | null, tx: string | null): ReturnType<typeof checkDrawing> =>
    checkDrawing(parseBoardJson({ formatVersion: 3, chips: [{ id: 'A' }], components: [{ id: 'm', type: 'serial-monitor' }], nets: [...(rx ? [{ id: 'R', pins: [`A.${rx}`, 'm.rx'] }] : []), ...(tx ? [{ id: 'T', pins: [`A.${tx}`, 'm.tx'] }] : [])] }));

  it('right, listening only, and any other pins: nothing to say', () => {
    expect(board('PD5', 'PD6')).toEqual([]);
    expect(board('PD5', null)).toEqual([]);
    expect(board('PC3', 'PC4')).toEqual([]);
  });
  it('RX and TX swapped (ERC-016), not wired (ERC-012)', () => {
    expect(board('PD6', 'PD5').map((f) => [f.id, f.refs])).toEqual([['ERC-016', ['m.rx', 'm.tx']]]);
    expect(board(null, null).map((f) => f.id)).toEqual(['ERC-012']);
  });
  it('swapped wires on a running board: the two transmitters are reported', () => {
    const b = multiBoard([{ id: 'A', elf: 'serial_echo.elf' }], [{ id: 'X', pins: ['A.PD5', 'm.tx'] }], { components: [{ id: 'm', type: 'serial-monitor' }] });
    b.board.runUntilTime(3 * MS);
    expect(b.board.warnings().map((w) => w.id)).toContain('A-016');
  });
});
