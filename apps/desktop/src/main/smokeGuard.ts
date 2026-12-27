// Smoke test of the guard (EMU_SMOKE_GUARD=1, scripts/smoke.mjs; faze/F13-ochrana-pred-zahlcenim.md, M34): endless loops in the real windows and in the real
// emulator process, and a process that is killed. Every time the application has to be usable again, with the board, the console and the drawing.
import { dialog } from 'electron';
import type { BrowserWindow, MessageBoxOptions } from 'electron';
import { guardText as T } from '../shared/guardText';
import type { SmokeResult } from '../shared/ipc';
import type { EmulatorProcess } from './emulatorProcess';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function smokeGuard(main: BrowserWindow, emulator: EmulatorProcess, editor: () => BrowserWindow | null): Promise<SmokeResult> {
  const asked: string[] = [];
  // the user always wants the part started again
  dialog.showMessageBox = ((...args: unknown[]) => {
    asked.push((args.at(-1) as MessageBoxOptions).message);
    return Promise.resolve({ response: 1, checkboxChecked: false });
  }) as typeof dialog.showMessageBox;

  /** What the page says, or null when it does not answer (it hangs, it is being loaded). */
  const js = (win: BrowserWindow, code: string): Promise<unknown> => Promise.race([win.webContents.executeJavaScript(code).catch(() => null) as Promise<unknown>, wait(500).then(() => null)]);
  const text = async (id: string): Promise<string> => String((await js(main, `document.querySelector('[data-testid=${id}]')?.textContent ?? ''`)) ?? '');
  const click = (win: BrowserWindow, id: string): Promise<unknown> => js(win, `document.querySelector('[data-testid=${id}]').click()`);
  const boardMs = async (): Promise<number> => parseFloat(await text('boardtime'));
  const until = async (what: string, test: () => Promise<unknown> | unknown, ms = 25_000): Promise<number> => {
    for (const t = Date.now(); Date.now() < t + ms; await wait(50)) if (await test()) return Date.now() - t;
    throw new Error(`timeout: ${what}; asked: ${asked.join(', ') || 'nothing'}`);
  };
  const question = (n: number, what: string): void => {
    if (asked.length !== n || (n > 0 && asked[n - 1] !== what)) throw new Error(`asked ${JSON.stringify(asked)}, expected ${n} questions, the last one "${what}"`);
  };
  const running = async (): Promise<void> => {
    await until('Run', () => js(main, `!document.querySelector('[data-testid=run]').disabled`));
    await click(main, 'run');
    await until('the board runs', async () => (await boardMs()) > 50 && (await text('console')).includes('blink'));
  };
  const loop = (win: BrowserWindow): void => void win.webContents.executeJavaScript('for (;;);').catch(() => undefined);
  const times: string[] = [];

  try {
    await until('the board', async () => (await text('boardtime')) !== '');
    await running();
    await click(main, 'pause');
    await click(main, 'new-board');
    await until('the editor', async () => editor() !== null && (await js(editor()!, `document.querySelector('[data-part-type=led]') !== null && document.querySelector('[data-part]') !== null`)));
    await js(editor()!, `document.querySelector('[data-part-type=led]').click()`);
    const parts = (): Promise<unknown> => js(editor()!, `[...document.querySelectorAll('[data-part]')].map((e) => e.dataset.part).join() + ' ' + !document.querySelector('[data-testid=editor-dirty]').classList.contains('ghost')`);
    await until('the drawing', async () => String(await parts()).includes('led1') && String(await parts()).endsWith('true'));
    const drawing = await parts();
    await wait(300);

    // 1. the main window, while the board stands
    const [at, output] = [await boardMs(), await text('console')];
    loop(main);
    await wait(600);
    if ((await js(main, '1')) !== null) throw new Error('the window does not hang');
    times.push(`window ${await until('the window answers', async () => (await text('notice')) === T.reloaded)} ms`);
    question(1, T.windowStuck);
    if ((await boardMs()) !== at) throw new Error(`the board stands at ${await boardMs()} ms, not at ${at} ms`);
    await until('the console', async () => (await text('console')) === output);

    // 2. the editor, with a drawing that is not saved
    loop(editor()!);
    await wait(600);
    times.push(`editor ${await until('the drawing is back', async () => (await parts()) === drawing)} ms`);
    question(2, T.windowStuck);

    // 3. the emulator
    const first = emulator.pid;
    emulator.hang();
    times.push(`emulator ${await until('the emulator answers', async () => (await text('notice')) === T.restarted && (await text('board')).includes('paused') && (await boardMs()) === 0)} ms`);
    question(3, T.emulatorStuck);
    if (emulator.pid === first) throw new Error('the process is the same');
    await running();

    // 4. a process that has ended: nothing to ask about
    await wait(5000); // not right after its start: that would count as a failure of the board
    const second = emulator.pid!;
    process.kill(second, 'SIGKILL');
    times.push(`killed ${await until('a new emulator', async () => emulator.pid !== undefined && emulator.pid !== second && (await text('notice')) === T.restarted && (await boardMs()) === 0)} ms`);
    question(3, T.emulatorStuck);
    await running();
    if ((await parts()) !== drawing) throw new Error('the drawing is lost');

    // 5. a process that does not even listen to SIGTERM
    if (process.platform !== 'win32') {
      const third = emulator.pid!;
      process.kill(third, 'SIGSTOP');
      times.push(`stopped ${await until('a new emulator', async () => emulator.pid !== third && (await boardMs()) === 0, 30_000)} ms`);
      question(4, T.emulatorStuck);
      await running();
    }
    return { ok: true, detail: `usable again after: ${times.join(', ')}` };
  } catch (e) {
    return { ok: false, detail: `${e instanceof Error ? e.message : String(e)} (${times.join(', ')})` };
  }
}
