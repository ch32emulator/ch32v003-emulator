// Writes a board as a `board.json` (M23): the firmware of each chip is named by a path relative to the board file, as `loadBoardFile` reads it
// (paths only through node:path; `/` in the file, so that it opens on every system). An image with no file of its own (an example, a lesson) is
// written into the folder `<board file name>.firmware` beside the board file, which belongs to that board file (`shared/boardFiles.ts`).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { boardText, imagePath } from '../shared/boardFiles';
import type { BoardToSave } from './boardData';

export function saveBoardFile(target: string, board: BoardToSave): string[] {
  const file = path.resolve(target);
  const dir = path.dirname(file);
  const firmware = new Map<string, string>();
  const copied: string[] = [];
  for (const f of board.firmware) {
    if ('file' in f) {
      firmware.set(f.chipId, path.relative(dir, f.file).split(path.sep).join('/'));
      continue;
    }
    const image = imagePath(path.basename(file, path.extname(file)), f.chipId, f.name);
    mkdirSync(path.dirname(path.join(dir, image)), { recursive: true });
    writeFileSync(path.join(dir, image), f.bytes);
    firmware.set(f.chipId, image);
    copied.push(image);
  }
  writeFileSync(file, boardText(board.spec, firmware));
  return copied;
}
