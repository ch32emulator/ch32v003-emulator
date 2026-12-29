// Smoke test of the panels of a chip and of its own window (EMU_SMOKE_PANELS=first, then =again; scripts/smoke.mjs; faze/F14-schema-a-web.md, M35), with
// the board spi-master-slave: the rows of the source, a breakpoint where the margin used to vanish, and a window that opens where it was. `again` is the
// same application started a second time with the settings of `first`.
import path from 'node:path';
import { app } from 'electron';
import type { BrowserWindow, Rectangle } from 'electron';
import type { SmokeResult } from '../shared/ipc';
import { click, js, until, wait } from './smokeInput';

/** Smaller than the screen of the CI on Windows (1024 × 768). */
const PLACE: Rectangle = { x: 60, y: 50, width: 720, height: 560 };
const LINE = 24;
const CODE = '0000075c'; // the first instruction of the line (objdump --dwarf=decodedline spi_master_slave_a.elf)

export async function smokePanels(main: BrowserWindow, run: string, windowOf: (chipId: string) => BrowserWindow | null): Promise<SmokeResult> {
  // under Wayland a window has no say in its position (docs/UI.md)
  const placed = app.commandLine.getSwitchValue('ozone-platform') !== 'wayland';
  const checked: string[] = [];

  const isOpen = (win: BrowserWindow, panel: string): Promise<unknown> => js(win, `document.querySelector('[data-testid=fold-${panel}]')?.getAttribute('aria-expanded')`);
  /** Height and gutter of all rows, and how far the row of the pc reaches. */
  const rows = async (win: BrowserWindow, panel: string): Promise<{ n: number; heights: number[]; gutters: number[]; short: number }> =>
    (await js(
      win,
      `(() => { const box = document.querySelector('[data-testid=${panel}]'); const all = [...box.querySelectorAll('.line')]; const px = (e, k) => Math.round(e.getBoundingClientRect()[k] * 10) / 10; const set = (f) => [...new Set(all.map(f))]; return { n: all.length, heights: set((l) => px(l, 'height')), gutters: set((l) => px(l.querySelector('.bp'), 'width')), short: all.filter((l) => l.getBoundingClientRect().width < box.scrollWidth - 1).length }; })()`,
    )) as { n: number; heights: number[]; gutters: number[]; short: number };
  const checkRows = async (win: BrowserWindow, where: string, ...panels: string[]): Promise<void> => {
    for (const panel of panels) {
      await until(`the rows of ${panel}`, async () => (await rows(win, panel)).n >= 20);
      const r = await rows(win, panel);
      if (r.heights.length !== 1 || r.gutters.join() !== '14' || r.short > 0) throw new Error(`rows of ${panel} (${where}): ${JSON.stringify(r)}`);
      checked.push(`${panel} ${where}: ${r.n} rows of ${r.heights[0]} px`);
    }
  };
  const detach = async (): Promise<BrowserWindow> => {
    await click(main, '[data-testid=detach]');
    await until('the window of the chip', async () => windowOf('master') !== null && (await isOpen(windowOf('master')!, 'memory')) != null);
    return windowOf('master')!;
  };
  const checkWindow = async (win: BrowserWindow): Promise<void> => {
    await until('the folded panel of the window', async () => (await isOpen(win, 'memory')) === 'false');
    if ((await isOpen(win, 'pins')) !== 'true' || (await isOpen(main, 'memory')) === 'false') throw new Error('a window has the folded panels of another one');
    const b = win.getNormalBounds();
    if (b.width !== PLACE.width || b.height !== PLACE.height || (placed && (b.x !== PLACE.x || b.y !== PLACE.y))) throw new Error(`the window opened at ${JSON.stringify(b)}`);
  };

  try {
    await until('the board', () => js(main, `document.querySelector('[data-chip=master]') !== null && document.querySelector('[data-testid=detach]') !== null`));
    if (run === 'again') {
      await checkWindow(await detach());
      return { ok: true, detail: `the window is where it was after a new start${placed ? '' : ' (its size only: Wayland)'}` };
    }

    // the source: the machine of the build is another one, so its directory is mapped
    await click(main, '[data-chip=master]');
    await until('the source', async () => (await js(main, `document.querySelector('[data-testid=source], [data-testid=source-missing]') !== null`)) === true);
    if (await js(main, `document.querySelector('[data-testid=source-missing]') !== null`)) {
      await js(main, `(() => { const i = document.querySelector('[data-testid=source-to]'); i.value = ${JSON.stringify(path.resolve(app.getAppPath(), '../../firmware/multi'))}; i.dispatchEvent(new Event('input')); document.querySelector('[data-testid=source-map]').click(); })()`);
    }
    await until('spi_master_slave.c', () => js(main, `document.querySelector('[data-testid=source]')?.textContent.includes('the slave has started by then') === true`));
    const badges = await js(main, `document.querySelectorAll('[data-testid=chip-badge]').length + ' ' + new Set([...document.querySelectorAll('[data-testid=chip-badge]')].map((b) => b.textContent)).size`);
    if (badges !== '7 1') throw new Error(`badges of the chip: ${String(badges)}`);

    // a line with code that is longer than the box, in a narrow window
    const { width, height } = main.getBounds();
    await checkRows(main, 'wide', 'source'); // the disassembly is read when the chip stops
    main.setSize(700, height);
    await wait(300);
    await click(main, `[data-line="${LINE}"]`);
    await until('the breakpoint', () => js(main, `document.querySelector('[data-line="${LINE}"]').classList.contains('on')`));
    await click(main, '[data-testid=run]');
    await until('the stop at the breakpoint', () => js(main, `document.querySelector('[data-testid=source-here]')?.textContent.endsWith(':${LINE}') === true && document.querySelector('.line.current [data-bp="${CODE}"].on') !== null`));
    await checkRows(main, 'narrow', 'source', 'disasm');
    main.setSize(width, height);
    await wait(300);
    await checkRows(main, 'wide', 'disasm');

    // the window of the chip: it takes over the folded panels of the main window once, then it has its own
    await click(main, '[data-testid=fold-pins]');
    let win = await detach();
    await until('the folded panels of the main window', async () => (await isOpen(win, 'pins')) === 'false');
    await click(win, '[data-testid=fold-pins]');
    await click(win, '[data-testid=fold-memory]');
    win.setBounds(PLACE);
    await wait(300);
    win.close();
    await until('the end of the window', () => windowOf('master') === null);
    await until('the panel is back', async () => (await isOpen(main, 'pins')) === 'false');
    win = await detach();
    await checkWindow(win);
    return { ok: true, detail: `${checked.join(', ')}; breakpoint at ${CODE}; the window of the chip opens where it was` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
