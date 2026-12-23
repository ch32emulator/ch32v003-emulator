// The licenses of the libraries that end up in the application and on the site. A plugin of Vite writes down the packages whose modules are really in a
// bundle; the package of the application gets one file from all of its parts (apps/desktop/scripts/copy-docs.mjs).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const LICENSES_FILE = 'third-party-licenses.txt';
const LINE = '='.repeat(100);

/** The folder of the npm package a module belongs to, or null for a module of this repository. */
export function packageFolder(id) {
  const file = id.replace(/^\0+/, '').split('?')[0].replaceAll('\\', '/');
  const m = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file);
  return m === null ? null : m[1];
}

function packageBlock(folder) {
  const { name, version, license } = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const file = readdirSync(folder).find((f) => /^licen[cs]e(\.|$)/i.test(f));
  if (file === undefined && license === undefined) throw new Error(`third-party-licenses: ${name} says nothing about its license`);
  return `${name} ${version} (${license ?? 'see below'})\n\n${file === undefined ? `https://www.npmjs.com/package/${name}` : readFileSync(path.join(folder, file), 'utf8').trim()}`;
}

/** Blocks sorted by name, each once. */
const text = (blocks) => `${[...new Set(blocks.filter((b) => b !== ''))].sort((a, b) => a.localeCompare(b, 'en')).join(`\n\n${LINE}\n\n`)}\n`;

/** Plugin: `third-party-licenses.txt` beside the bundle; `more` are blocks of what is not an npm module (a font, copied sources). */
export function thirdPartyLicenses(more = []) {
  return {
    name: 'third-party-licenses',
    generateBundle(_options, bundle) {
      const ids = Object.values(bundle).flatMap((chunk) => (chunk.type === 'chunk' ? Object.keys(chunk.modules) : []));
      const folders = new Set(ids.map(packageFolder).filter((f) => f !== null && existsSync(path.join(f, 'package.json'))));
      this.emitFile({ type: 'asset', fileName: LICENSES_FILE, source: text([...more, ...[...folders].map(packageBlock)]) });
    },
  };
}

/** A block from a file of this repository. */
export const licenseBlock = (title, file) => `${title}\n\n${readFileSync(file, 'utf8').trim()}`;

/** One file from several. */
export const mergeLicenses = (files) => text(files.flatMap((f) => readFileSync(f, 'utf8').trim().split(`\n\n${LINE}\n\n`)));
