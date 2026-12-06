import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@desktop': path.resolve(import.meta.dirname, '../desktop/src') } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
