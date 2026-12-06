// The files of lessons and examples in the application (M17): collected at build time by Vite from the prebuilt firmware images and the sources
// below `firmware/`, fetched when a lesson or an example is opened. The browser mock (`?mock`) and the Electron window use the same loader.
import { LIBRARY_SOURCES } from '../../../lessons/assets';
import type { LessonAssets } from '../../../lessons/assets';

const elfUrls = import.meta.glob('../../../../../../firmware/prebuilt/*.elf', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>;
const sourceTexts = import.meta.glob(['../../../../../../firmware/*/*.c', '../../../../../../firmware/*/*.h', '../../../../../../firmware/vendor/ch32fun/*.[ch]'], { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

export const viteAssets: LessonAssets = {
  async firmware(name) {
    const key = Object.keys(elfUrls).find((k) => k.endsWith(`/${name}`));
    if (key === undefined) throw new Error(`firmware image not found: ${name}`);
    const r = await fetch(await elfUrls[key]!());
    if (!r.ok) throw new Error(`firmware image ${name}: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  },
  async source(name) {
    const key = Object.keys(sourceTexts).find((k) => k.endsWith(`/firmware/${name}`));
    if (key === undefined) throw new Error(`source file not found: ${name}`);
    return await sourceTexts[key]!();
  },
  async library() {
    return Promise.all(LIBRARY_SOURCES.map(async (l) => ({ name: l.name, text: await this.source(l.file) })));
  },
};
