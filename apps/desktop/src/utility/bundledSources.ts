// The sources of the firmware of this repository, built into the application. The line table of a prebuilt image names the paths of the
// machine that built it (`<repo there>/firmware/multi/uart_ping.c`), which do not exist on another computer: such a file is found here by
// the END of its path. The programs of ch32fun are copies in `firmware/vendor/ch32fun` (the build takes them from `firmware/.deps`).
// The sketches of `firmware/arduino` and the files of the Arduino core they step through are here, too (F16, M43).
import { arduinoName } from '../lessons/assets';

const texts = import.meta.glob(['../../../../firmware/*/*.{c,h}', '../../../../firmware/vendor/ch32fun/**/*.{c,h}', '../../../../firmware/arduino/*/*.ino', '../../../../firmware/vendor/arduino_core_ch32/**/*.{c,cpp,h}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** The end of the path a file has in the line table: the own firmware as it lies, a file of ch32fun where `firmware/build.sh` clones it. */
function nameInLineTable(key: string): string {
  const rel = key.slice(key.indexOf('/firmware/') + '/firmware/'.length);
  if (rel.startsWith('arduino/') || rel.startsWith('vendor/arduino_core_ch32/')) return arduinoName(rel);
  const vendored = 'vendor/ch32fun/';
  if (!rel.startsWith(vendored)) return `firmware/${rel}`;
  const file = rel.slice(vendored.length);
  // ch32fun.c and ch32fun.h lie in the folder `ch32fun` of their repository, the examples and the libraries next to it
  return `firmware/.deps/ch32fun/${file.includes('/') ? file : `ch32fun/${file}`}`;
}

export const BUNDLED_SOURCES: ReadonlyArray<{ readonly name: string; readonly text: string }> = Object.entries(texts).map(([key, text]) => ({ name: nameInLineTable(key), text }));
