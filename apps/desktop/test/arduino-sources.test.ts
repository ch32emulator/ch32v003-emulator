// The sources the Source panel shows for the Arduino examples (F16, M43; Q-056): the sketch, and of the Arduino core every file the sketches step through whose
// header names a license that allows it (firmware/vendor/arduino_core_ch32/README.md). What is left out is listed here with the reason, so that a new version
// of the core cannot bring in a file nobody has looked at.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseElf } from '@ch32v003/core';
import { ARDUINO_CORE_VERSION, arduinoName, sketchOf } from '../src/lessons/assets';
import { BUNDLED_SOURCES } from '../src/utility/bundledSources';
import { LayeredSources } from '../src/utility/layeredSources';
import { fsAssets, repoRoot } from './lessonHarness';

const vendor = path.join(repoRoot, 'firmware/vendor/arduino_core_ch32');
const listed = readFileSync(path.join(vendor, 'files.txt'), 'utf8').trim().split(/\r?\n/);
const elfs = readdirSync(path.join(repoRoot, 'firmware/prebuilt')).filter((f) => f.startsWith('arduino_'));
/** The files with code of a program, those of the core by their place in it. */
const filesOf = (elf: string): string[] => [...(parseElf(new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', elf)))).lines?.sourceFiles() ?? [])];
const inCore = (f: string): string | null => {
  const k = f.indexOf(`/ch32v/${ARDUINO_CORE_VERSION}/`);
  return k < 0 ? null : path.posix.normalize(f.slice(k + `/ch32v/${ARDUINO_CORE_VERSION}/`.length));
};

/** Their header names no license. */
const NO_LICENSE = [
  'cores/arduino/board.c', 'cores/arduino/main.cpp', 'cores/arduino/ch32/PortNames.c', 'cores/arduino/ch32/digital_io.h', 'cores/arduino/ch32/hw_config.c', 'cores/arduino/ch32/interrupt.cpp',
  'libraries/EEPROM/src/EEPROM.cpp', 'libraries/SPI/src/utility/spi_com.c', 'libraries/SoftwareSerial/src/SoftwareSerial.cpp', 'libraries/SoftwareSerial/src/SoftwareSerial.h',
  'libraries/Wire/src/utility/twi.c', 'variants/CH32V00x/PinAF_CH32V00x.h',
];
/** Drivers of WCH, "used for microcontroller manufactured by Nanjing Qinheng Microelectronics". */
const ofWch = (f: string): boolean => f.startsWith('system/') || f.startsWith('cores/arduino/ch32/lib/');
const toolchain = (f: string): boolean => f.includes('/riscv-wch-gcc/') || f.includes('/riscv-gnu-toolchain/');

describe('sources of the Arduino core', () => {
  it('every file of the list is there, nothing else, and its header names a license', () => {
    const present = readdirSync(vendor, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(c|cpp|h)$/.test(f)).map((f) => f.split(path.sep).join('/'));
    expect(present.sort()).toEqual([...listed].sort());
    for (const f of listed) expect(readFileSync(path.join(vendor, f), 'utf8').slice(0, 3000), f).toMatch(/Lesser\s+General Public|GNU Lesser|BSD 3-Clause|Permission is hereby granted/);
  });

  it('the sketches step through these files, the left out ones and the toolchain only', () => {
    const used = new Set(elfs.flatMap(filesOf).filter((f) => !toolchain(f) && !f.endsWith('.ino')).map((f) => inCore(f) ?? f));
    expect([...used].filter((f) => !listed.includes(f) && !NO_LICENSE.includes(f) && !ofWch(f))).toEqual([]);
    expect(listed.filter((f) => !used.has(f))).toEqual([]);
  });

  it.each(elfs)('%s: the sketch and the files of the core are found, in the application and with the files the page gets', async (elf) => {
    const app = new LayeredSources(null);
    app.setOverlay(BUNDLED_SOURCES);
    const page = new LayeredSources(null);
    page.setOverlay([...(await fsAssets.library()), ...(await fsAssets.arduino(sketchOf(elf)!))]);
    const files = filesOf(elf).filter((f) => f.endsWith('.ino') || listed.includes(inCore(f) ?? ''));
    expect(files.some((f) => f.endsWith('.ino'))).toBe(true);
    for (const f of files) {
      const original = readFileSync(f.endsWith('.ino') ? path.join(repoRoot, f) : path.join(vendor, inCore(f)!), 'utf8');
      for (const place of [app, page]) expect(((await place.read(f)) as { text: string | null }).text, f).toBe(original);
    }
  });

  it('a file of an installation of the user has the name of our copy', () => {
    expect('/home/someone/.arduino15/packages/WCH/hardware/ch32v/1.0.8/cores/arduino/wiring_time.c'.endsWith(`/${arduinoName('vendor/arduino_core_ch32/cores/arduino/wiring_time.c')}`)).toBe(true);
  });

  const installed = path.join(process.env['ARDUINO_CH32_DIR'] ?? path.join(homedir(), 'arduino-ch32'), 'data/packages/WCH/hardware/ch32v', ARDUINO_CORE_VERSION);
  it.skipIf(!existsSync(installed))('are the files of the core the sketches are built with', () => {
    for (const f of listed) expect(readFileSync(path.join(vendor, f), 'utf8'), f).toBe(readFileSync(path.join(installed, f), 'utf8'));
  });
});
