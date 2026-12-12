// M8: boards with several chips in lockstep (ZADANI.md §6.7, §13): the firmwares of firmware/multi run to the expected results.
import { describe, expect, it } from 'vitest';
import { PING_NETS, fingerprint, multiBoard, ringChips, ringNets } from './helpers/multi';
import { decodeUart } from './helpers/uart';

const MS = 1_000_000;

describe('uart_ping (two chips, lockstep)', () => {
  it('A sends five bytes, B echoes them; both print through their own debug console', () => {
    const t0 = Date.now();
    const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS);
    const r = mb.board.runUntilTime(20 * MS);
    expect(r.reason).toBe('batch');
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('A', 'g_ok')).toBe(5);
    expect(mb.word('A', 'g_err')).toBe(0);
    expect(mb.word('B', 'g_ok')).toBe(5);
    expect(mb.text('A')).toContain('A: done ok=5 err=0');
    expect(mb.text('B')).toContain('B: echo 5');
    expect(mb.board.warnings().map((w) => w.id)).toEqual([]);
    console.log(`uart_ping lockstep 20 ms: ${Date.now() - t0} ms real`);
  }, 120_000);
});

describe('uart_ping_idle (the receiver reacts to the absence of an edge)', () => {
  it('A sends bursts of four bytes, B answers with the whole burst when the line goes idle', () => {
    const mb = multiBoard([{ id: 'A', elf: 'uart_ping_idle_a.elf' }, { id: 'B', elf: 'uart_ping_idle_b.elf' }], PING_NETS);
    mb.board.runUntilTime(30 * MS);
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('A', 'g_ok')).toBe(5);
    expect(mb.word('A', 'g_err')).toBe(0);
    expect(mb.word('B', 'g_ok')).toBe(20);
    expect(mb.text('A')).toContain('A: done ok=5 err=0');
  }, 120_000);
});

describe('gpio_exti_handshake (two sleeping chips wait for each other)', () => {
  it('five four-phase handshakes: every edge wakes the peer from WFI at the right moment', () => {
    const mb = multiBoard([{ id: 'A', elf: 'gpio_exti_handshake_a.elf' }, { id: 'B', elf: 'gpio_exti_handshake_b.elf' }], [
      { id: 'REQ', pins: ['A.PD2', 'B.PD3'] },
      { id: 'ACK', pins: ['B.PD2', 'A.PD3'] },
    ]);
    mb.board.runUntilTime(10 * MS);
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('A', 'g_rounds')).toBe(5);
    expect(mb.word('B', 'g_rounds')).toBe(5);
    expect(mb.text('A')).toContain('A: done after 5 handshakes');
    // the wires carry 5 pulses each; ACK follows REQ when the sleeping peer has woken up: 22 to 65 µs, not the fraction of a microsecond of a busy loop (A-037)
    const edges = (net: string): number[] => mb.board.nets.waveform(mb.board.nets.net(net)!, 0, 10 * MS).filter((e) => e.code >> 1 === 0).slice(1).map((e) => e.timeNs);
    const req = edges('REQ');
    const ack = edges('ACK');
    expect(req.length).toBe(10);
    expect(ack.length).toBe(10);
    for (let k = 0; k < 10; k++) {
      expect(ack[k]! - req[k]!).toBeGreaterThan(20_000);
      expect(ack[k]! - req[k]!).toBeLessThan(70_000);
    }
  }, 120_000);
});

describe('bitbang_uart (a software transmitter, a hardware receiver)', () => {
  it('B receives "Hello!\\n" sent by A with SysTick-timed bit-banging at 9600 Bd', () => {
    const mb = multiBoard([{ id: 'A', elf: 'bitbang_uart_a.elf' }, { id: 'B', elf: 'bitbang_uart_b.elf' }], [{ id: 'LINE', pins: ['A.PD0', 'B.PD6'] }]);
    mb.board.runUntilTime(15 * MS);
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('B', 'g_done')).toBe(1);
    expect(mb.word('B', 'g_ok')).toBe(7);
    const frames = decodeUart(mb.board, 0, 'PD0', 9600, 15 * MS);
    expect(frames.map((f) => String.fromCharCode(f.byte)).join('')).toBe('Hello!\n');
    expect(frames.every((f) => f.ok)).toBe(true);
    // 10 bits of 104.17 µs back to back
    for (let k = 1; k < frames.length; k++) expect(Math.abs(frames[k]!.startNs - frames[k - 1]!.startNs - 1_041_667)).toBeLessThan(3_000);
  }, 120_000);
});

describe('determinism', () => {
  it('two runs of the same board give identical histories of all nets, outputs and final states', () => {
    const run = (): string => {
      const mb = multiBoard(ringChips(3), ringNets(3));
      mb.board.runUntilTime(12 * MS);
      return fingerprint(mb.board) + mb.text('c0');
    };
    expect(run()).toBe(run());
  }, 120_000);

  it('the length of the batch does not change the result (inputs from the UI aside)', () => {
    const run = (batchNs: number): string => {
      const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS, { batchNs });
      mb.board.runUntilTime(10 * MS);
      return fingerprint(mb.board);
    };
    expect(run(1 * MS)).toBe(run(137_000));
  }, 120_000);
});

describe('uart_ring (lockstep)', () => {
  it.each([2, 5, 10, 20])('a token goes round a ring of %i chips', (n) => {
    const mb = multiBoard(ringChips(n), ringNets(n));
    mb.board.runUntilTime(40 * MS);
    expect(mb.word('c0', 'g_done')).toBe(1);
    expect(mb.word('c0', 'g_chips')).toBe(n);
    expect(mb.word('c0', 'g_rounds')).toBe(3);
    expect(mb.word('c0', 'g_err')).toBe(0);
    expect(mb.word('c1', 'g_forwarded')).toBe(3);
  }, 120_000);
});

describe('an input from the UI during a batch', () => {
  it('a button pressed while the board is between batches gets the time of the batch boundary and reaches both chips on its net', () => {
    const mb = multiBoard([{ id: 'c0', elf: 'button_input.elf' }, { id: 'c1', elf: 'button_input.elf' }], [{ id: 'BTN', pins: ['c0.PD3', 'c1.PD3', 'pu.a', 'sw1.a'] }], {
      components: [{ id: 'pu', type: 'pullup' }, { id: 'sw1', type: 'button', to: 'gnd' }],
      batchNs: 300_000,
    });
    mb.board.runUntilTime(5 * MS);
    expect(mb.text('c0')).toBe('PD3=1\n');
    expect(mb.text('c1')).toBe('PD3=1\n');
    mb.board.setButton('sw1', true); // arrives between batches
    const at = mb.board.timeNs;
    expect(at).toBe(5 * MS);
    expect(mb.board.journal.at(-1)).toEqual({ timeNs: at, kind: 'button', componentId: 'sw1', pressed: true });
    mb.board.runUntilTime(6 * MS);
    expect(mb.text('c0')).toBe('PD3=1\nPD3=0\n');
    expect(mb.text('c1')).toBe('PD3=1\nPD3=0\n');
    const net = mb.board.nets.net('BTN')!;
    expect(mb.board.nets.waveform(net, 0, 6 * MS).map((e) => [e.timeNs, e.code & 1])).toContainEqual([at, 0]);
  }, 60_000);
});
