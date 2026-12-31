import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import { licenseBlock, thirdPartyLicenses } from '../../../scripts/third-party-licenses.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
/** The sources of the application: the live emulator reuses its stores and components (ZADANI.md §12.2). */
const desktop = path.resolve(here, '../../desktop/src');
const repo = path.resolve(here, '../../..');

// the site is shipped inside the application and served from its own address there: the base is a build setting (DOCS_BASE), never a literal
const base = process.env['DOCS_BASE'] ?? '/';

export default defineConfig({
  title: 'CH32V003 emulator',
  description: 'An emulator of the CH32V003 microcontroller with a simulated board: run firmware, debug it, go back in time, connect several chips.',
  lang: 'en-US',
  base,
  cleanUrls: true,
  // a dead link is an error of the build (ZADANI.md §12.2)
  ignoreDeadLinks: false,
  head: [['link', { rel: 'icon', href: 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22><rect width=%2216%22 height=%2216%22 rx=%223%22 fill=%22%232563eb%22/><rect x=%224%22 y=%224%22 width=%228%22 height=%228%22 fill=%22white%22/></svg>' }]],
  themeConfig: {
    nav: [
      { text: 'Emulator', link: '/emulator' },
      { text: 'Getting started', link: '/getting-started' },
      { text: 'Concepts', link: '/concepts/board-and-nets' },
      { text: 'Guides', link: '/guides/vscode' },
      { text: 'Reference', link: '/reference/board-json' },
      { text: 'Lessons', link: '/lessons/' },
    ],
    sidebar: [
      { text: 'Start', items: [{ text: 'Getting started', link: '/getting-started' }, { text: 'Emulator', link: '/emulator' }] },
      {
        text: 'Concepts',
        items: [
          { text: 'The board and its nets', link: '/concepts/board-and-nets' },
          { text: 'Board time and cuts', link: '/concepts/board-time-and-cuts' },
          { text: 'Checkpoints and reverse debugging', link: '/concepts/checkpoints-and-reverse-debugging' },
          { text: 'Profiles and seeds', link: '/concepts/profiles-and-seeds' },
          { text: 'Timing models', link: '/concepts/timing-models' },
        ],
      },
      {
        text: 'Guides',
        items: [
          { text: 'Draw your own board', link: '/guides/draw-a-board' },
          { text: 'Debugging in VS Code', link: '/guides/vscode' },
          { text: 'Arduino IDE', link: '/guides/arduino' },
          { text: 'PlatformIO', link: '/guides/platformio' },
          { text: 'Series of runs: emu run and emu sweep', link: '/guides/emu-run-and-sweep' },
          { text: 'Calibrating the timing with your chip', link: '/guides/calibration' },
          { text: 'Measuring a chip', link: '/guides/measuring-a-chip' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Parts of a board', link: '/reference/parts' },
          { text: 'board.json', link: '/reference/board-json' },
          { text: 'Command line (emu)', link: '/reference/cli' },
          { text: 'The window and its panels', link: '/reference/panels' },
          { text: 'GDB and monitor commands', link: '/reference/monitor-commands' },
          { text: 'Lesson format', link: '/reference/lesson-format' },
          { text: 'Chip vs. documentation', link: '/reference/chip-vs-documentation' },
        ],
      },
      { text: 'Lessons', items: [{ text: 'All lessons', link: '/lessons/' }] },
      // the chips that were not measured on a real chip are on one page (ZADANI.md §1.1, P32 a)
      { text: 'Experimental', items: [{ text: 'Other chips (not measured)', link: '/concepts/experimental-chips' }] },
    ],
    search: { provider: 'local' },
    outline: { level: [2, 3] },
    footer: {
      message: 'An unofficial project, not affiliated with WCH. Created with the AI Claude. Every output on these pages was produced by the emulator when the site was built.',
      copyright: `MIT License, Copyright © 2026 ch32emulator · <a href="${base}third-party-licenses.txt">Licenses of the libraries</a>`,
    },
  },
  // the lesson pages come from one template: each takes its title from its lesson
  transformPageData(pageData) {
    const title = (pageData.params as { title?: string } | undefined)?.title;
    if (title !== undefined) {
      pageData.title = title;
      pageData.frontmatter.title = title; // the front matter wins over the page title
    }
  },
  vite: {
    plugins: [
      thirdPartyLicenses([
        licenseBlock('Inter, the font of the site (OFL-1.1)', path.join(here, 'inter-license.txt')),
        licenseBlock('ch32fun, in the example programs and their firmware (MIT)', path.join(repo, 'firmware/vendor/ch32fun/LICENSE')),
        licenseBlock('Arduino core for the CH32 1.0.8 (github.com/openwch/arduino_core_ch32), in the example sketches and their firmware: which file has which license', path.join(repo, 'firmware/vendor/arduino_core_ch32/README.md')),
        licenseBlock('GNU LGPL 2.1, for the files of the Arduino core that name it', path.join(repo, 'firmware/vendor/arduino_core_ch32/LICENSE.LGPL-2.1.txt')),
        licenseBlock('BSD 3-Clause, for the files of the Arduino core that name it', path.join(repo, 'firmware/vendor/arduino_core_ch32/LICENSE.BSD-3-Clause.txt')),
      ]),
    ],
    resolve: { alias: { '@desktop': desktop } },
    server: { fs: { allow: [repo] } },
    build: { chunkSizeWarningLimit: 4000 },
    worker: { format: 'es' },
  },
});
