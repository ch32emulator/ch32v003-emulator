import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { addi, ebreak, wordsToBytes } from './helpers/asm';
import { firmware } from './helpers/machine';

describe('Machine snapshot: flash generation counter (ZADANI.md §5.6, §7.1)', () => {
  it('a snapshot without a flash change omits the flash image; with a change it contains it', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    m.loadElf(firmware('blink.elf'));
    const base = m.saveState();
    expect(base.flash).not.toBeNull();
    const same = m.saveState(base.flashGeneration);
    expect(same.flash).toBeNull();
    m.bus.writeFlashDirect(0x100, Uint8Array.of(1, 2, 3, 4));
    const changed = m.saveState(base.flashGeneration);
    expect(changed.flash).not.toBeNull();
    expect(changed.flashGeneration).toBe(base.flashGeneration + 1);
  });

  it('restoring a snapshot with a flash image replaces the flash and invalidates the decode cache', () => {
    const a = new Machine({ timing: { model: 'instruction' } });
    a.bus.writeFlashDirect(0, wordsToBytes([addi(10, 0, 1), ebreak()]));
    a.runUntil(100);
    expect(a.cpu.regs[10]).toBe(1); // decoded and cached
    const snap = a.saveState();

    // the same machine gets different code written behind the snapshot
    a.bus.writeFlashDirect(0, wordsToBytes([addi(10, 0, 9), ebreak()]));
    a.loadState(snap); // flash image present: back to the old code, cache dropped
    a.cpu.pc = 0;
    a.cpu.state = 0;
    a.cpu.regs[10] = 0;
    a.runUntil(a.cpu.cycles + 100);
    expect(a.cpu.regs[10]).toBe(1);
  });

  it('a snapshot without flash cannot be restored into a machine whose flash changed since its base', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const base = m.saveState();
    const light = m.saveState(base.flashGeneration);
    m.bus.writeFlashDirect(0, Uint8Array.of(1, 2, 3, 4));
    expect(() => m.loadState(light)).toThrow(/flash/);
  });

  it('snapshots are plain data: they survive a structuredClone round trip', () => {
    const m = new Machine({ timing: { model: 'calibrated' } });
    m.loadElf(firmware('blink.elf'));
    m.runUntil(200_000);
    const snap = m.saveState();
    const clone = structuredClone(snap);
    const n = new Machine({ timing: { model: 'calibrated' } });
    n.loadState(clone);
    m.runUntil(300_000);
    n.runUntil(300_000);
    expect(n.saveState()).toEqual(m.saveState());
  });

  it('the snapshot version is checked', () => {
    const m = new Machine();
    const snap = { ...m.saveState(), version: 1 } as unknown as Parameters<Machine['loadState']>[0];
    expect(() => m.loadState(snap)).toThrow(/version/);
  });
});
