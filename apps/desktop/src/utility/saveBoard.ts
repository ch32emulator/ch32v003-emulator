// Writes a board as a `board.json` (M23): the firmware of each chip is named by a path relative to the board file, as `loadBoardFile` reads it
// (paths only through node:path; `/` in the file, so that it opens on every system). An image with no file of its own (an example, a lesson) is
// written into the folder `<board file name>.firmware` beside the board file, which belongs to that board file.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BoardToSave } from './boardData';

export function saveBoardFile(target: string, board: BoardToSave): string[] {
  const file = path.resolve(target);
  const dir = path.dirname(file);
  const folder = path.join(dir, `${path.basename(file, path.extname(file))}.firmware`);
  const relative = (p: string): string => path.relative(dir, p).split(path.sep).join('/');
  const firmware = new Map<string, string>();
  const copied: string[] = [];
  for (const f of board.firmware) {
    if ('file' in f) {
      firmware.set(f.chipId, relative(f.file));
      continue;
    }
    mkdirSync(folder, { recursive: true });
    const image = path.join(folder, `${f.chipId}-${path.basename(f.name)}`.replace(/[<>:"/\\|?*]/g, '_'));
    writeFileSync(image, f.bytes);
    firmware.set(f.chipId, relative(image));
    copied.push(relative(image));
  }
  const chips = board.spec.chips.map((c) => (firmware.has(c.id) ? { ...c, firmware: firmware.get(c.id)! } : c));
  writeFileSync(file, JSON.stringify({ ...board.spec, chips }, null, 2) + '\n');
  return copied;
}
