// Where the files of a lesson come from (the host of the guide supplies them): the application and the web page fetch them (Vite), a test reads
// them from the repository. Names are the ones of the lesson: a firmware image by file name (`blink.elf`), a source file by its path below `firmware/`.
export interface LessonAssets {
  firmware(name: string): Promise<Uint8Array>;
  source(name: string): Promise<string>;
  /**
   * The sources of the library every firmware is built with (ch32fun, `firmware/vendor/ch32fun`), named by the end of their path
   * (`ch32fun/ch32fun.c`): handed to the emulator with every board, so that the Source panel shows the start-up code, `Delay_Ms` and `printf`
   * on any computer (the line table names the paths of the machine that built the firmware).
   */
  library(): Promise<ReadonlyArray<{ readonly name: string; readonly text: string }>>;
  /**
   * The sources of a program made from an Arduino sketch (`arduino_<sketch>.elf`, F16 M43): the sketch and the files of the Arduino core that are in the repository
   * (`firmware/vendor/arduino_core_ch32`). Asked for only with such a program: the others never need them.
   */
  arduino(sketch: string): Promise<ReadonlyArray<{ readonly name: string; readonly text: string }>>;
}

/** The sketch a prebuilt program was made from (`arduino_blink.elf` → `blink`), or null. */
export const sketchOf = (firmware: string): string | null => /^arduino_(\w+)\.elf$/.exec(firmware)?.[1] ?? null;

const ARDUINO_CORE = 'vendor/arduino_core_ch32/';
/** The version of the Arduino core the files are from; its folder has this name in every installation. */
export const ARDUINO_CORE_VERSION = '1.0.8';
/** The name a file below `firmware/` is matched by (the end of the path in the line table): a file of the Arduino core as it lies in an installation. */
export const arduinoName = (file: string): string => (file.startsWith(ARDUINO_CORE) ? `ch32v/${ARDUINO_CORE_VERSION}/${file.slice(ARDUINO_CORE.length)}` : `firmware/${file}`);

/** The files of `firmware/vendor/ch32fun` the emulator gets, and the name each one is matched by (the end of the path in the line table). */
export const LIBRARY_SOURCES: ReadonlyArray<{ readonly file: string; readonly name: string }> = [
  { file: 'vendor/ch32fun/ch32fun.c', name: 'ch32fun/ch32fun.c' },
  { file: 'vendor/ch32fun/ch32fun.h', name: 'ch32fun/ch32fun.h' },
];
