// M37: the page of the site with the emulator and the editor: switching, files, and the drawing kept in the browser.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardToZip } from '../src/shared/boardFiles';
import { webBoardText as T } from '../src/shared/webBoardText';
import type { DraftStorage, KeptDraft } from '../src/renderer/src/lib/keptDraft';
import { useBoardPageStore } from '../src/renderer/src/stores/boardPage';
import { useEditorStore } from '../src/renderer/src/stores/editor';
import { createHarness, repoRoot } from './lessonHarness';

const prebuilt = (name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', name)));
/** What a browser keeps: a copy, as the structured clone of IndexedDB. */
class Kept implements DraftStorage {
  draft: KeptDraft | null = null;
  works = true;
  private check(): void {
    if (!this.works) throw new Error('no storage');
  }
  read = async (): Promise<KeptDraft | null> => (this.check(), structuredClone(this.draft));
  write = async (d: KeptDraft): Promise<void> => (this.check(), void (this.draft = structuredClone(d)));
  remove = async (): Promise<void> => (this.check(), void (this.draft = null));
}

beforeEach(() => void ((globalThis as { window?: unknown }).window = {}));
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
});

async function visit(kept: Kept) {
  const h = createHarness();
  const page = useBoardPageStore();
  const editor = useEditorStore();
  await page.start(kept);
  /** What the window of the editor does when it is seen for the first time. */
  const see = async (mode: 'edit' | 'new'): Promise<void> => {
    page.openEditor(mode);
    if (!editor.ready) await editor.open(page.mode);
    await h.settle();
  };
  return { h, page, editor, see };
}
const settled = async (page: ReturnType<typeof useBoardPageStore>): Promise<void> => {
  await nextTick();
  await page.flush();
};

describe('the drawing in the browser', () => {
  it('is there on the next visit with its programs and its name, and can be drawn on', async () => {
    const kept = new Kept();
    const a = await visit(kept);
    expect(a.page.offer).toBeNull();
    await a.see('new');
    await settled(a.page);
    expect(kept.draft, 'nothing was drawn').toBeNull();
    a.editor.add({ type: 'led' }, { x: 40, y: 10 }, false);
    a.editor.nameBoard('my lamp');
    await a.editor.openElf('chip0', new File([prebuilt('blink.elf')], 'blink.elf'));
    await nextTick();
    expect(a.page.unsafe).toBe(true); // for a moment
    await settled(a.page);
    expect(a.page.unsafe).toBe(false);

    const b = await visit(kept);
    expect(b.page.offerName).toBe('my lamp');
    b.page.openEditor('new');
    expect(b.page.view, 'the question comes first').toBe('emulator');
    b.page.answerOffer('continue');
    expect([b.page.view, b.editor.name, b.editor.dirty, b.editor.running]).toEqual(['editor', 'my lamp', true, false]);
    expect(b.editor.doc.components.map((c) => c.id)).toEqual(['led1']);
    expect(b.editor.imageOf('chip0')!.bytes).toEqual(prebuilt('blink.elf'));
    await settled(b.page);
    expect(kept.draft, 'it stays until something else is drawn').not.toBeNull();
    expect(await b.editor.apply()).toBe(true);
    await b.h.settle();
    expect(b.h.chips.current!.info!.firmware).toBe('blink.elf');
  });

  it('is deleted by Start again, and by another board in the editor', async () => {
    const kept = new Kept();
    const a = await visit(kept);
    await a.see('new');
    a.editor.add({ type: 'led' }, { x: 40, y: 10 }, false);
    await settled(a.page);
    const b = await visit(kept);
    b.page.answerOffer('again');
    await nextTick();
    expect([kept.draft, b.page.offer, b.page.view]).toEqual([null, null, 'emulator']);
    await b.see('new');
    b.editor.add({ type: 'led' }, { x: 40, y: 10 }, false);
    await settled(b.page);
    expect(kept.draft).not.toBeNull();
    b.page.openEditor('new'); // asks, for there are changes
    expect(b.editor.waitingMode).toBe('new');
    await b.editor.answerOpen('discard');
    await settled(b.page);
    expect(kept.draft).toBeNull();
  });

  it('that cannot be read is said, and does not stop the page', async () => {
    const kept = new Kept();
    kept.draft = { format: 1, at: 1, board: { text: '{"formatVersion":99}', file: null, unsaved: true, programs: [] } };
    const a = await visit(kept);
    a.page.answerOffer('continue');
    expect([a.page.view, a.h.emu.lastError]).toEqual(['emulator', T.draftDamaged]);
    await a.see('new');
    expect(a.editor.ready).toBe(true);
  });

  it('without a storage the editor works, the page asks before it is closed, and another page of the site does not lose it', async () => {
    const kept = new Kept();
    kept.works = false;
    const a = await visit(kept);
    await a.see('new');
    expect(a.page.unsafe).toBe(false);
    a.editor.add({ type: 'led' }, { x: 40, y: 10 }, false);
    await settled(a.page);
    expect([a.page.keeps, a.page.unsafe]).toEqual([false, true]);
    a.page.stop();
    await a.page.start(kept);
    expect(a.page.offer).not.toBeNull();
    a.page.answerOffer('continue');
    expect(a.editor.doc.components).toHaveLength(1);
  });
});

describe('the emulator and the editor on one page', () => {
  const lamp = (): File => {
    const text = readFileSync(path.join(repoRoot, 'docs/boards/button-two-leds.json'), 'utf8').replace(/, "firmware": "[^"]*"/, '');
    return new File([boardToZip({ text, file: null, unsaved: true, programs: [{ chipId: 'chip0', name: 'lesson_button.elf', path: null, bytes: prebuilt('lesson_button.elf') }] }, new Date()) as Uint8Array<ArrayBuffer>], 'lamp.zip');
  };

  it('open a ZIP, run it, change it in the editor, go back without applying and return to the drawing', async () => {
    const { h, page, editor, see } = await visit(new Kept());
    await page.openFiles([lamp()]);
    await h.settle();
    expect(h.emu.lastError).toBeNull();
    h.emu.setSpeed('max');
    h.emu.run();
    await h.run(300);
    expect(h.chips.current!.console).toContain('Press the button');
    await see('edit');
    expect(editor.doc.components).toHaveLength(8);
    editor.add({ type: 'led' }, { x: 60, y: 60 }, false);
    page.showEmulator();
    expect(h.emu.board!.running, 'the emulator runs on').toBe(true);
    page.openEditor('edit');
    expect([page.view, editor.waitingMode, editor.doc.components.length]).toEqual(['editor', null, 9]);
    // another board: the changes are asked about
    page.showEmulator();
    await page.openFiles([lamp()]);
    await h.settle();
    page.openEditor('edit');
    expect(editor.waitingMode).toBe('edit');
  });

  it('a file that is no board leaves the board that is there; a missing program is said', async () => {
    const { h, page } = await visit(new Kept());
    await page.openFiles([lamp()]);
    await h.settle();
    const generation = h.emu.boardGeneration;
    await page.openFiles([new File(['nonsense, and a longer one than the end of a ZIP'], 'x.zip')]);
    expect([h.emu.lastError, h.emu.boardGeneration]).toEqual([T.zip.notZip, generation]);
    await page.openFiles([{ name: 'big.zip', size: 1e9, arrayBuffer: () => Promise.reject(new Error('it was read')) }]);
    expect(h.emu.lastError).toBe(T.zip.tooLarge);
    await page.openFiles([new File(['{"formatVersion":1,"chips":[{"id":"c","firmware":"no.elf"}],"nets":[]}'], 'board.json')]);
    expect([h.emu.lastError, h.emu.boardGeneration]).toEqual([T.noProgram('c', 'no.elf'), generation + 1]);
    // a program that is no ELF: the board stays as it was
    await page.openFiles([new File(['{"formatVersion":1,"chips":[{"id":"c","firmware":"no.elf"}],"nets":[]}'], 'board.json'), new File(['nonsense'], 'no.elf')]);
    expect(h.emu.lastError).toMatch(/ELF/i);
    expect(h.emu.boardGeneration).toBe(generation + 1);
  });

  it('Save packs the drawing with its programs', async () => {
    const { h, page, editor, see } = await visit(new Kept());
    await page.openFiles([lamp()]);
    await h.settle();
    await see('edit');
    expect(editor.dirty).toBe(false);
    editor.add({ type: 'led' }, { x: 60, y: 60 }, false);
    expect(await editor.save()).toBe(true);
    expect([editor.dirty, editor.message!.text]).toEqual([false, T.saved(`${'a-button-with-a-pull-up-resistor-one-LED-to-the-ground-and-one-to-the-supply'.slice(0, 40)}.zip`)]);
  });
});
