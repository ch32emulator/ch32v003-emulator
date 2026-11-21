// Makes sure the Electron binary is downloaded after `pnpm install`, independent
// of pnpm's dependency build-script policy (the download is a plain HTTPS fetch,
// no native compilation, ZADANI.md §3.1 bod 3).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let pkgDir;
try {
  pkgDir = path.dirname(require.resolve('electron/package.json'));
} catch {
  process.exit(0); // electron not installed (e.g. filtered install)
}
if (!existsSync(path.join(pkgDir, 'dist'))) {
  const r = spawnSync(process.execPath, [path.join(pkgDir, 'install.js')], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
