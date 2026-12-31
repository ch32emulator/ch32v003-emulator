// The files of the lessons on the web: the firmware images and sources the build collected (`generated/lessonAssets.ts`, written by `scripts/gen-assets.mjs`).
import type { LessonAssets } from '@desktop/lessons/assets';
import { LIBRARY_SOURCES, arduinoName } from '@desktop/lessons/assets';
import { arduinoTexts, firmwareUrls, sourceTexts } from './generated/lessonAssets';

export const webAssets: LessonAssets = {
  async firmware(name) {
    const url = firmwareUrls[name];
    if (url === undefined) throw new Error(`firmware image not found: ${name}`);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`firmware image ${name}: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  },
  async source(name) {
    const text = sourceTexts[name];
    if (text === undefined) throw new Error(`source file not found: ${name}`);
    return text;
  },
  async arduino(sketch) {
    const files = Object.entries(arduinoTexts).filter(([file]) => !file.startsWith('arduino/') || file === `arduino/${sketch}/${sketch}.ino`);
    return Promise.all(files.map(async ([file, load]) => ({ name: arduinoName(file), text: (await load()).default })));
  },
  async library() {
    return Promise.all(LIBRARY_SOURCES.map(async (l) => ({ name: l.name, text: await this.source(l.file) })));
  },
};
