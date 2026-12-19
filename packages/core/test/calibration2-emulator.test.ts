// M6: the calibration firmware STAGE 2 (interrupts and inputs, ZADANI.md §5.11.3) runs in the emulator and prints a
// protocol in the CAL v1 format. Its results match (a) a protocol measured on the requester's chip when one exists
// (calibration/*.log with fw 2.x), otherwise (b) the stored prediction of the timing table (a regression test of the
// model); (c) the importer gives back the interrupt parameters of the table from the emulator's own protocol.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultTimingTable } from '../src/timing';
// @ts-expect-error plain JavaScript module (script library)
import { deriveParameters, parseProtocol } from '../../../scripts/lib/calibration.mjs';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, 'vectors/emulator-protocol2.log');
const MS = 1_000_000;

function runCalibration2(): string {
  const f = firmwareBoard(['calibration2.elf']);
  let text = '';
  for (let ms = 5; ms <= 500; ms += 5) {
    const r = f.board.runUntilTime(ms * MS);
    expect(r.reason).toBe('batch');
    text = f.text();
    if (text.includes('CAL done')) return text;
  }
  throw new Error('calibration stage 2 did not finish within 0.5 s of board time:\n' + text.slice(-400));
}

describe('firmware/calibration2 (stage 2) in the emulator', () => {
  const text = runCalibration2();
  const proto = parseProtocol(text);
  // the prediction of the table (also when measured protocols exist and the comparison below is skipped): UPDATE_EMULATOR_PROTOCOL=1 rewrites it
  if (process.env['UPDATE_EMULATOR_PROTOCOL'] === '1') writeFileSync(fixturePath, text);
  type Case = { id: string; config: string; n: number; min: number; med: number; max: number };
  const cases = proto.cases as Case[];
  const med = (id: string): number => cases.find((c) => c.id === id)!.med;

  it('prints a valid CAL v1 protocol: header (fw 2.1.0), interrupt, return, phase, wake, synchronizer cases, HWCHECK lines, "CAL done"', () => {
    expect(proto.problems).toEqual([]);
    expect(proto.header['fw']).toBe('2.1.0');
    expect(proto.header['ch32fun']).toBe('6fb28a82eaa47915455ba239a20692c90d2bb26d');
    for (const id of ['IRQ.SW.TABLE_ABS.FLASH', 'IRQ.SW.TABLE_INSN.FLASH', 'IRQ.SW.DIRECT.RAM.HPE', 'IRQ.SW.VTF.FLASH', 'IRQ.RET.VTF.RAM', 'IRQ.PHASE.ALU', 'IRQ.PHASE.JUMP', 'IRQ.TICK.WFI', 'SYNC.GPIO.INDR.K0', 'SYNC.NOPS.EXTI', 'IRQ.EXTI.TABLE_ABS.FLASH']) {
      expect(cases.some((c) => c.id === id), id).toBe(true);
    }
    expect(text).toContain('CAL done');
    expect(text).toContain('HWCHECK done2');
    expect(new Set(cases.map((c) => c.config))).toEqual(new Set(['48M.ACTLR1']));
  });

  it('entry and return of the interrupt are deterministic in the emulator (min = med = max)', () => {
    for (const c of cases.filter((x) => /^(IRQ\.(SW|RET|EXTI)\.|SYNC\.)/.test(x.id))) expect([c.id, c.min === c.med && c.med === c.max]).toEqual([c.id, true]);
  });

  it('the structure of the interrupt model: the cases differ exactly by the parameters (what the importer inverts)', () => {
    const t = new Map(defaultTimingTable().params.map((p) => [p.id, p.value]));
    const vec = t.get('irq.entry.vector.abs')!;
    const push = t.get('irq.hpe.push')!;
    expect(med('IRQ.SW.TABLE_ABS.FLASH') - med('IRQ.SW.DIRECT.FLASH')).toBe(vec);
    expect(med('IRQ.SW.VTF.FLASH') - med('IRQ.SW.DIRECT.FLASH')).toBe(t.get('irq.entry.vtf'));
    // the HPE stacking overlaps the read of the vector table (docs/ANALYZA-Q024.md J3)
    expect(med('IRQ.SW.DIRECT.FLASH.HPE') - med('IRQ.SW.DIRECT.FLASH')).toBe(push);
    expect(med('IRQ.SW.TABLE_ABS.FLASH.HPE') - med('IRQ.SW.DIRECT.FLASH')).toBe(Math.max(vec, push));
    expect(med('IRQ.RET.TABLE_ABS.FLASH.HPE') - med('IRQ.RET.TABLE_ABS.FLASH')).toBe(t.get('irq.hpe.pop'));
    // the place of the handler does not matter (its fetch runs during the entry), with HPE a handler in SRAM waits for the end of the stacking
    expect(med('IRQ.SW.DIRECT.RAM')).toBe(med('IRQ.SW.DIRECT.FLASH'));
    expect(med('IRQ.SW.DIRECT.RAM.HPE')).toBe(med('IRQ.SW.DIRECT.FLASH.HPE') + t.get('fetch.sram.word')!);
    // an instruction table adds the jump to the handler (a taken jump in flash: exec + refill + the first word of the target)
    expect(med('IRQ.SW.TABLE_INSN.FLASH') - med('IRQ.SW.DIRECT.FLASH')).toBe(t.get('exec.jal.c32')! + t.get('ctrl.flush')! + t.get('fetch.flash.word.l1')!);
    // the chip measured 2775–2776 (calibration/2026-12-12): the wake-up comes only at the fixed moments of A-037
    expect(Math.abs(med('IRQ.TICK.WFI') - 2776)).toBeLessThanOrEqual(15);
  });

  it('HWCHECK lines: the assumptions A-034 … A-037 give what the chip gave', () => {
    // A-034: the frame holds x1, x5–x7, x10–x15 from N−4 downwards, the words at N−44 and N−48 are not written
    const frame = [...text.matchAll(/HWCHECK HWCHECK\.HPE_FRAME sp\+(\d+)=([0-9a-f]{8})/g)].map((m) => [Number(m[1]), parseInt(m[2]!, 16)] as const);
    expect(frame.slice(2).map(([, v]) => v)).toEqual([0x3333000f, 0x3333000e, 0x3333000d, 0x3333000c, 0x3333000b, 0x3333000a, 0x22220007, 0x22220006, 0x22220005, 0x11110001]);
    // A-035: nesting by the preemption bit; the same bit does not preempt; without INESTEN nothing preempts
    expect(text).toContain('HWCHECK HWCHECK.NEST A-preempt intsyscr=3: 1 2 3\n');
    expect(text).toContain('HWCHECK HWCHECK.NEST B-samebit intsyscr=3: 1 3 2\n');
    expect(text).toContain('HWCHECK HWCHECK.NEST C-noINESTEN intsyscr=0: 1 3 2\n');
    // A-036: only INTENR sets the flag; a software trigger acts like an edge (flag only with INTENR); the flag clears SWIEVR; level request
    expect(text).toContain('HWCHECK HWCHECK.EXTI rising-INTENR0-EVENR0 intfr=000\n');
    expect(text).toContain('HWCHECK HWCHECK.EXTI rising-INTENR1 intfr=001\n');
    expect(text).toContain('HWCHECK HWCHECK.EXTI rising-EVENR1-only intfr=000\n');
    expect(text).toContain('HWCHECK HWCHECK.EXTI swievr-INTENR0 intfr=000 swievr=001\n');
    expect(text).toContain('HWCHECK HWCHECK.EXTI swievr-INTENR1 intfr=001 swievr=001\n');
    expect(text).toContain('HWCHECK HWCHECK.EXTI after-clear intfr=000 swievr=000\n');
    // … of INTFR alone: the handler clears INTENR at the 5th entry and INTFR at the 10th
    expect(text).toContain('HWCHECK HWCHECK.EXTI_LEVEL no-ack entries=10 (capped at 5)\n');
    expect(text).toContain('HWCHECK HWCHECK.SWIE no-clear entries=5 (capped at 5)\n');
    // A-037: ch32fun __WFE returns at once the first time (the event set by SETEVENT) and sleeps the second time (longer than the 2000 cycles of the timer: the wake-up of the chip)
    expect(text).toContain('HWCHECK HWCHECK.WFE first-wfi-cycles=<50 second-wfi-cycles=other\n');
  });

  const measured = readdirSync(path.join(here, '../../../calibration')).filter((f) => f.endsWith('.log'));
  it.skipIf(measured.some((f) => readFileSync(path.join(here, '../../../calibration', f), 'utf8').includes('fw=2.')))('(no measured stage-2 protocol yet) matches the stored prediction of the timing table', () => {
    expect(text).toBe(readFileSync(fixturePath, 'utf8'));
  });

  it('round trip: the importer derives the interrupt parameters of the table from the emulator protocol', () => {
    const base = defaultTimingTable();
    const derived = deriveParameters(proto.cases, base) as { params: Record<string, { value: number }>; mismatches: string[]; notes: string[] };
    expect(derived.mismatches).toEqual([]);
    const baseValue = new Map(base.params.map((p) => [p.id, p.value]));
    for (const id of ['irq.entry.base', 'irq.entry.vector.abs', 'irq.entry.vtf', 'irq.hpe.push', 'irq.hpe.pop', 'sync.exti']) {
      expect([id, derived.params[id]?.value]).toEqual([id, baseValue.get(id)]);
    }
    // irq.pend.delay is not derived (one nop says only 3 or 4 cycles): the importer says so instead of guessing
    expect(derived.params['irq.pend.delay']).toBeUndefined();
    expect(derived.notes.some((n) => n.startsWith('irq.pend.delay: not determined'))).toBe(true);
    expect(derived.notes.some((n) => n.startsWith('sync.gpio.indr: not determined'))).toBe(true);
    expect(derived.params['irq.wake']).toBeUndefined();
    expect(derived.notes.some((n) => n.startsWith('irq.wake, wake.*'))).toBe(true);
  });

  it('scripts/calibration-import.mjs reads a stage-2 protocol and reports the same interrupt parameters', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'cal2-import-'));
    const file = path.join(out, 'stage2.log');
    writeFileSync(file, text);
    const script = path.join(here, '../../../scripts/calibration-import.mjs');
    const log = execFileSync(process.execPath, [script, file, '--out', out], { encoding: 'utf8' });
    expect(log).toContain('irq.entry.base = 5');
    expect(log).toContain('irq.hpe.push = 8');
    const proposed = JSON.parse(readFileSync(path.join(out, 'stage2.timing.json'), 'utf8')) as { params: Array<{ id: string; value: number; source: string }> };
    const base = defaultTimingTable();
    for (const p of proposed.params) expect([p.id, p.value]).toEqual([p.id, base.params.find((q) => q.id === p.id)!.value]);
    // the parameters of the log are measured; the shipped table already has them (and the others measured on 2026-12-12) as measured
    for (const id of ['irq.entry.base', 'irq.entry.vector.abs', 'irq.entry.vtf', 'irq.hpe.push', 'irq.hpe.pop', 'sync.exti']) expect([id, proposed.params.find((p) => p.id === id)!.source]).toEqual([id, 'measured']);
    expect(proposed.params.filter((p) => p.source === 'measured').length).toBe(base.params.filter((p) => p.source === 'measured').length);
  }, 60_000);
});
