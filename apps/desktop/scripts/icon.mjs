// Draws build/icon.png (512 × 512, transparent corners) from build/icon.svg: `electron scripts/icon.mjs`. Only after a change of the picture; the
// result is versioned, so that a build of the packages needs no screen.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow } from 'electron';

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), '../build');
app.disableHardwareAcceleration();
// not `await`: Electron is ready only after this module has ended
void app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 600, height: 600, webPreferences: { sandbox: true } });
  await win.loadURL('about:blank');
  const svg = `data:image/svg+xml;base64,${readFileSync(path.join(build, 'icon.svg')).toString('base64')}`;
  const png = await win.webContents.executeJavaScript(`(async () => {
    const image = new Image(512, 512);
    image.src = ${JSON.stringify(svg)};
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
    canvas.getContext('2d').drawImage(image, 0, 0, 512, 512);
    return canvas.toDataURL('image/png').split(',')[1];
  })()`);
  writeFileSync(path.join(build, 'icon.png'), Buffer.from(png, 'base64'));
  app.quit();
});
