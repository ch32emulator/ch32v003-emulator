// Unmeasured chips (ZADANI.md §1.1, decision of the requester 2026-12-22, P30 and P31 a): with the default settings the window offers only the
// measured CH32V003 (every package) and no lesson or example board of the CH32V00x; with "Show unmeasured chips" on it offers everything as before.
// A board file with a CH32V00x opens whatever the setting, and its chip carries the warning.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { partNames } from '@ch32v003/core';
import { boardIsMeasured, isMeasuredPart, offeredParts } from '../src/shared/measured';
import { loadBoardFile } from '../src/utility/loadBoard';
import { measuredText } from '../src/renderer/src/lib/strings';
import { createHarness, repoRoot } from './lessonHarness';

const CH32V003 = ['CH32V003F4P6', 'CH32V003F4U6', 'CH32V003A4M6', 'CH32V003J4M6'];

describe('measured parts', () => {
  it('the CH32V003 in every package is measured, the CH32V00x is not', () => {
    for (const p of partNames()) expect(isMeasuredPart(p), p).toBe(p.startsWith('CH32V003'));
  });

  it('the parts menu: the CH32V003 by default, every part with the setting, the part of the chip always', () => {
    const all = partNames();
    expect(offeredParts(all, false, 'CH32V003F4P6').sort()).toEqual([...CH32V003].sort());
    expect(offeredParts(all, true, 'CH32V003F4P6')).toEqual(all);
    expect(offeredParts(all, false, 'CH32V006F8P7').sort()).toEqual([...CH32V003, 'CH32V006F8P7'].sort());
  });

  it('the setting is off by default', () => {
    expect(createHarness().settings.showUnmeasured).toBe(false);
  });
});

describe('lessons and examples (P31 a)', () => {
  it('lesson 6 and the mixed boards are hidden by default and shown with the setting; lessons 1 to 5 stay', () => {
    const h = createHarness();
    const ids = (): string[] => h.guide.shownLessons.map((l) => l.id);
    expect(ids()).toEqual(['01-blink-and-printf', '02-breakpoints-and-registers', '03-button-exti-analyzer', '04-two-chips', '05-going-back-in-time']);
    expect(h.guide.shownExamples.map((e) => e.id)).not.toContain('mixed-ping');
    expect(h.guide.shownExamples.every((e) => boardIsMeasured(e.board))).toBe(true);
    // the J4M6 boards are a CH32V003 in another package: they stay
    expect(h.guide.shownExamples.map((e) => e.id)).toContain('j4m6-shared-pins');
    h.settings.setShowUnmeasured(true);
    expect(ids()).toContain('06-mixed-board');
    expect(h.guide.shownLessons).toHaveLength(h.guide.lessons.filter((l) => !l.application).length);
    expect(h.guide.shownExamples.map((e) => e.id)).toEqual(expect.arrayContaining(['mixed-ping', 'mixed-ping-5v']));
    expect(h.guide.shownExamples).toHaveLength(h.guide.examples.length);
  });

  it('a hidden lesson still opens by its id (the page of the documentation)', async () => {
    const h = createHarness();
    await h.guide.openLesson('06-mixed-board');
    await h.run(50);
    expect(h.guide.lesson?.id).toBe('06-mixed-board');
    expect(h.chips.unmeasured).toEqual(['B']);
  });
});

describe('a board file with an unmeasured chip (P30 a)', () => {
  it('opens with the setting off; the chip of the CH32V006 is named in the warning, the CH32V003 is not', async () => {
    const h = createHarness({ loadBoardFile });
    expect(h.settings.showUnmeasured).toBe(false);
    expect(h.chips.unmeasured).toEqual([]);
    h.emu.loadBoard(path.join(repoRoot, 'docs/boards/mixed-ping.json'));
    await h.run(50);
    expect(h.emu.lastError).toBeNull();
    expect(h.chips.views.find((v) => v.chipId === 'B')?.info?.part).toBe('CH32V006F8P7');
    expect(h.chips.unmeasured).toEqual(['B']);
    expect(measuredText.board(h.chips.unmeasured)).toBe('Chip B: unmeasured chip: behaviour and timing come from the datasheet, not from measurement');
  });

  it('the warning stays with the setting on, and goes when the chip gets a CH32V003', async () => {
    const h = createHarness({ loadBoardFile });
    h.settings.setShowUnmeasured(true);
    h.emu.loadBoard(path.join(repoRoot, 'docs/boards/mixed-ping.json'));
    await h.run(50);
    expect(h.chips.unmeasured).toEqual(['B']);
    h.emu.setPart('B', 'CH32V003F4P6');
    await h.run(50);
    expect(h.emu.lastError).toBeNull();
    expect(h.chips.unmeasured).toEqual([]);
  });
});
