// The board for a sketch that has no board file (faze/F16-arduino.md, M44): what `Upload` of the Arduino IDE opens the first time.
import { BOARD_FORMAT_VERSION, DEFAULT_PART } from '@ch32v003/core';
import { loadBoardData } from './boardData';
import type { FirmwareFile, LoadedBoard } from './boardData';
import { withSerialMonitor } from './serialMonitor';

/** One chip with the program and a serial monitor on its serial line, which is `Serial` of Arduino (USART1: PD5 and PD6). */
export function sketchBoard(name: string, file: FirmwareFile & { readonly bytes: Uint8Array }): LoadedBoard {
  const chip = { id: 'chip0', part: DEFAULT_PART };
  const { spec } = loadBoardData(JSON.stringify({ formatVersion: BOARD_FORMAT_VERSION, seed: 0, profile: 'dev', chips: [chip], components: [], nets: [] }), []);
  const loaded = loadBoardData(JSON.stringify(withSerialMonitor(spec, chip.id)), [{ chipId: chip.id, name, bytes: file.bytes }]);
  return { ...loaded, files: new Map([[chip.id, file]]) };
}
