// Smoke test of the drawing in the Board panel (EMU_SMOKE_DRAWING=1, scripts/smoke.mjs; faze/F14-schema-a-web.md, M36), with the board button-two-leds:
// the real pointer, wheel and keys of Electron. Pressing, holding, zooming only after a click, the height, and that nothing can be moved.
import type { BrowserWindow } from 'electron';
import type { SmokeResult } from '../shared/ipc';
import { at, click, js, until, wait } from './smokeInput';

export async function smokeDrawing(main: BrowserWindow, button: string, led: string): Promise<SmokeResult> {
  const ask = (code: string): Promise<unknown> => js(main, code);
  const pressed = async (): Promise<boolean> => (await ask(`document.querySelector('[data-operate=${button}]')?.getAttribute('aria-pressed')`)) === 'true';
  const duty = async (): Promise<number> => Number(await ask(`document.querySelector('[data-component=${led}] [data-testid=led]')?.dataset.duty`));
  /** Where the drawing stands: its transform, the scrolled page, its height. */
  const state = async (): Promise<{ drawing: string; scroll: number; height: number }> =>
    (await ask(`(() => { const d = document.querySelector('[data-testid=live-board]'); return { drawing: d.firstElementChild.getAttribute('transform'), scroll: Math.round(window.scrollY), height: Math.round(d.getBoundingClientRect().height) }; })()`)) as { drawing: string; scroll: number; height: number };
  let down = false;
  const send = (type: 'mouseDown' | 'mouseUp' | 'mouseMove', p: { x: number; y: number }): void => {
    if (type !== 'mouseMove') down = type === 'mouseDown';
    main.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: type === 'mouseMove' ? 0 : 1, modifiers: down ? ['leftbuttondown'] : [] });
  };
  const wheel = async (p: { x: number; y: number }, deltaY: number): Promise<void> => {
    main.webContents.sendInputEvent({ type: 'mouseMove', ...p });
    main.webContents.sendInputEvent({ type: 'mouseWheel', ...p, deltaX: 0, deltaY, canScroll: true });
    await wait(350);
  };
  const key = async (keyCode: string, hold: () => Promise<void> = async () => undefined): Promise<void> => {
    main.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    await hold();
    main.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await wait(80);
  };
  const expect = (what: string, ok: boolean, more: unknown = ''): void => {
    if (!ok) throw new Error(`${what} ${JSON.stringify(more)}`);
  };
  /** An empty place of the drawing: beside its lower left corner. */
  const empty = async (): Promise<{ x: number; y: number }> =>
    (await ask(`(() => { const r = document.querySelector('[data-testid=live-board]').getBoundingClientRect(); return { x: Math.round(r.left + 14), y: Math.round(r.bottom - 40) }; })()`)) as { x: number; y: number };

  try {
    await until('the drawing', () => ask(`document.querySelector('[data-operate=${button}]') !== null && document.querySelector('[data-component=${led}] [data-testid=led]') !== null`));
    await click(main, '[data-testid=run]');
    await until('the board runs', () => ask(`document.querySelector('[data-testid=pause]')?.disabled === false`));
    await wait(300);

    // the mouse: pressed as long as it is held, also when the pointer leaves the button
    const b = await at(main, `[data-operate=${button}]`);
    const before = await duty();
    send('mouseMove', b);
    send('mouseDown', b);
    await until('pressed', pressed);
    await until('the LED follows the button', async () => Math.abs((await duty()) - before) > 0.5);
    send('mouseMove', { x: b.x + 60, y: b.y + 60 });
    await wait(150);
    expect('released while the mouse button is held', await pressed());
    send('mouseUp', { x: b.x + 60, y: b.y + 60 });
    await until('released', async () => !(await pressed()));
    // hold, and the keyboard
    await click(main, `[data-hold=${button}]`);
    await until('held', pressed);
    await click(main, `[data-hold=${button}]`);
    await until('not held', async () => !(await pressed()));
    await ask(`document.querySelector('[data-operate=${button}]').focus()`);
    await key('Space', () => until('pressed by the key', pressed));
    await until('released by the key', async () => !(await pressed()));

    // the wheel: the page until a click, then the drawing, after Esc the page again
    await key('Escape');
    let p = await empty();
    const s0 = await state();
    await wheel(p, -120);
    const s1 = await state();
    expect('the wheel zooms before a click', s1.drawing === s0.drawing && s1.scroll > s0.scroll, [s0, s1]);
    await ask('window.scrollTo(0, 0)');
    await wait(300); // the page has moved under the pointer: the browser says so a moment later
    p = await empty();
    send('mouseMove', p);
    send('mouseDown', p);
    send('mouseUp', p);
    await wheel(p, 120);
    const s2 = await state();
    expect('the wheel does not zoom after a click', s2.drawing !== s0.drawing && s2.scroll === 0, [s0, s2]);
    // dragging an empty place moves the picture, never a part of the board
    send('mouseDown', p);
    send('mouseMove', { x: p.x + 40, y: p.y - 20 });
    send('mouseUp', { x: p.x + 40, y: p.y - 20 });
    await wait(80);
    const s3 = await state();
    expect('the drawing does not move', s3.drawing !== s2.drawing, [s2, s3]);
    expect('a board was edited', (await ask(`document.querySelector('[data-testid=live-board] .selected[data-part]') === null`)) === true);
    await key('Escape');
    await wheel(p, -120);
    expect('the wheel zooms after Esc', (await state()).drawing === s3.drawing && (await state()).scroll > 0);
    await ask('window.scrollTo(0, 0)');
    await wait(300); // the page has moved under the pointer: the browser says so a moment later
    await click(main, '[data-testid=live-fit]');
    expect('Fit does not show the whole board again', (await state()).drawing === s0.drawing, [s0, await state()]);

    // the lower edge
    const e = await at(main, '[data-testid=live-edge]');
    send('mouseMove', e);
    send('mouseDown', e);
    send('mouseMove', { x: e.x, y: e.y + 30 });
    send('mouseMove', { x: e.x, y: e.y + 60 });
    send('mouseUp', { x: e.x, y: e.y + 60 });
    await wait(200);
    const s4 = await state();
    expect('the height does not follow the edge', s4.height === s0.height + 60 && s4.drawing !== s0.drawing, [s0, s4]);

    // while the board stands the wires say their level
    await click(main, '[data-testid=pause]');
    await until('the levels', () => ask(`document.querySelectorAll('[data-testid=live-board] .wire.high, [data-testid=live-board] .wire.low').length > 0 && document.querySelector('[data-testid=live-levels]') !== null`));
    return { ok: true, detail: `pressed, held, by the key; wheel only after a click; height ${s0.height} to ${s4.height} px` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
