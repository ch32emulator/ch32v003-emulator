// Serves the renderer alone in a plain browser (`?mock&elf=blink.elf`): a development aid to look at the UI
// without Electron (see src/renderer/src/mockHost.ts). `pnpm --filter @ch32v003/desktop mock`.
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  plugins: [vue()],
  server: { port: 5173, strictPort: true, fs: { allow: [resolve(import.meta.dirname, '../..')] } },
});
