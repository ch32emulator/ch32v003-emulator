// Types of the functions of emulator.mjs that the tests use.
export interface ChipOfBoard {
  readonly id: string;
  readonly port: number;
  readonly firmware: string | null;
}
export function nodeProblem(version: string, range: string, executable: string): string | null;
export function chipsOf(boardFile: string): ChipOfBoard[];
export function packet(text: string): string;
export function monitor(port: number, command: string, timeoutMs?: number): Promise<string>;
export function stateFile(port: number): string;
export function startedBoard(port: number): string | null;
/** The folder of the sketch an .elf of the Arduino tools was built from, else the folder of the .elf. */
export function sketchFolder(elf: string): string;
