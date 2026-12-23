import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import vue from '@vitejs/plugin-vue';
import { thirdPartyLicenses } from '../../scripts/third-party-licenses.mjs';

// `@ch32v003/*` workspace packages are consumed as TypeScript source, so they
// must be bundled instead of externalized (a plain `require` could not load .ts).
const bundleWorkspace = { exclude: ['@ch32v003/core', '@ch32v003/gdb'] };

export default defineConfig({
  main: {
    plugins: [thirdPartyLicenses()],
    build: {
      externalizeDeps: bundleWorkspace,
      rollupOptions: {
        // Two entries: the Electron main process and the utility process that
        // runs the board (ZADANI.md §4). Both end up in out/main/.
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          utility: resolve(import.meta.dirname, 'src/utility/index.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: bundleWorkspace,
      rollupOptions: { input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') } },
    },
  },
  renderer: {
    plugins: [vue(), thirdPartyLicenses()],
    root: resolve(import.meta.dirname, 'src/renderer'),
    // the in-page mock host (mockHost.ts) reads the prebuilt firmware images of the repository
    server: { fs: { allow: [resolve(import.meta.dirname, '../..')] } },
    build: {
      rollupOptions: { input: { index: resolve(import.meta.dirname, 'src/renderer/index.html') } },
    },
  },
});
