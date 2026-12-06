// Where the files of a lesson come from (the host of the guide supplies them): the application and the web page fetch them (Vite), a test reads
// them from the repository. Names are the ones of the lesson: a firmware image by file name (`blink.elf`), a source file by its path below `firmware/`.
export interface LessonAssets {
  firmware(name: string): Promise<Uint8Array>;
  source(name: string): Promise<string>;
}
