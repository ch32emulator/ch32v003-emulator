// Texts of the guide (lessons panel, gallery, highlight). User-facing texts are English and live in one place so that they can be translated
// (ZADANI.md §1.2 bod 5). The texts of the lessons themselves are in the lesson files.
export const guideText = {
  panelTitle: 'Lessons',
  lessonsTab: 'Lessons',
  examplesTab: 'Examples',
  close: 'Close',
  start: 'Start',
  startOver: 'Start over',
  continueAt: (n: number): string => `Continue at step ${n}`,
  finished: 'finished',
  stepOf: (n: number, total: number): string => `Step ${n} of ${total}`,
  progress: (n: number, total: number): string => `step ${n} of ${total}`,
  back: '‹ Back',
  next: 'Next ›',
  showMe: 'Show me',
  hide: 'Hide',
  showMeTitle: 'Light up the part of the window this step is about',
  hideTitle: 'Stop lighting up the part of the window',
  doIt: 'Do it for me',
  done: '✓ Done',
  doneManual: '✓ Done. Press Next when you are ready.',
  waitingManual: 'Wait for it, or press “Do it for me”.',
  waiting: 'Do this, or press “Do it for me”.',
  lessonComplete: 'Lesson complete',
  lessonCompleteText: 'You have been through every step. The board is yours: try things out, or pick the next lesson.',
  allLessons: '‹ All lessons',
  resetProgress: 'Reset my progress',
  openExample: 'Open',
  examplesIntro: 'Boards from the documentation, with their firmware. Opening one replaces the current board.',
  onePart: 'One part at a time',
  arduino: 'Arduino sketches',
  arduinoIntro: 'Programs written for the Arduino IDE, built with the CH32 boards of WCH. Everything else in this list uses ch32fun.',
  wholeBoards: 'More boards',
  loading: 'Loading…',
  noLessons: 'No lessons were found.',
} as const;

/** Texts of the Source panel. */
export const sourceText = {
  chip: (id: string): string => `chip ${id}`,
  chipTitle: 'The chip this panel belongs to: select another chip in the Board panel',
  noCode: (line: number, chip: string, firmware: string): string => `Line ${line} has no code in chip ${chip} (${firmware}).`,
  noCodeHint: 'The same file may be built differently for another chip: select it in the Board panel.',
  movedTo: (line: number, to: number): string => `Line ${line} has no code: the breakpoint is on line ${to}.`,
  notInBrowser: (file: string): string => `The source of ${file} is not part of this page (it comes with the compiler).`,
  notShippedCore: (file: string): string => `${file} belongs to the Arduino core or to the drivers of WCH. Its license does not let us ship it with the emulator, or it names none. It is on your computer when the Arduino IDE has the CH32 boards.`,
  seeDisasm: 'The Disassembly panel shows its instructions; Step out returns to your code.',
};

/** Texts of the Console panel. */
export const consoleText = {
  /** Stands in the console where output was left out because the window did not keep up. */
  skipped: (lines: number, bytes: number): string => (lines > 0 ? `… ${lines} ${lines === 1 ? 'line' : 'lines'} skipped …` : `… ${bytes} characters skipped …`),
};

/** Texts of the serial monitor (F16, M42). */
export const serialText = {
  title: 'Serial monitor',
  add: 'Add serial monitor',
  addTitle: (chipId: string): string => `Put a serial monitor on the serial line of ${chipId}, to read what its program sends and to answer it. The board starts again from the time 0 with the same programs.`,
  /** The program sends and nobody reads. */
  offer: (chipId: string, tx: string): string => `The program of ${chipId} sends text on its serial line (${tx}), and nothing on the board reads it.`,
  baud: 'speed',
  baudTitle: 'The same speed as in the program (Serial.begin), or the text is unreadable',
  lineEnd: 'line end',
  lineEndTitle: 'What is sent behind the text',
  lineEnds: { none: 'nothing', lf: 'new line', cr: 'carriage return', crlf: 'both (CR LF)' },
  times: 'time',
  timesTitle: 'Board time at the beginning of every line',
  placeholder: 'text to the program',
  listensOnly: 'This monitor only listens: its TX is not wired. When nothing else uses the RX pin of the chip, wire them together in the board editor.',
  waiting: (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'character waits' : 'characters wait'} to be sent`,
  wrongSpeed: (baud: number): string => `The program sends at another speed than ${baud} Bd: choose here the speed it uses.`,
};

const number = (n: number): string => n.toLocaleString('en-US');

/** Texts of the question about a board that is too busy for the window (F13, M33). */
export const busyText = {
  title: 'Your board is too busy for the window',
  what: 'The window could not keep up, so the emulator has paused the board. Nothing is lost: it goes on from where it stands.',
  causes: 'What kept it busy in the last second:',
  console: (chipId: string, lines: number, chars: number): string => `Chip ${chipId} printed ${lines > 0 ? `${number(lines)} ${lines === 1 ? 'line' : 'lines'} (${number(chars)} characters)` : `${number(chars)} characters`} to the console.`,
  component: (id: string, name: string, changes: number): string => `${id} (${name}) changed its wire ${number(changes)} times.`,
  warnings: (count: number): string => `${number(count)} new warnings came up.`,
  noCause: 'No chip and no part of the board stands out as the cause.',
  notAgain: 'If you continue, you are not asked again while this board is open. Opening a board, even the same one, starts afresh.',
  continue: 'Continue',
  lessOutput: 'Continue with less console output',
  lessOutputTitle: 'The console shows only a part of the output and says how much was left out. The program runs the same.',
  leave: 'Leave it paused',
  help: 'What can I do?',
  /** The state of the board in the top bar. */
  state: 'paused, too busy for the window',
  setting: 'Ask when the board is too busy',
  settingTitle: 'Pause the board and ask when the window does not keep up with it. Off: the board goes on and the window is drawn less often.',
} as const;

/** Texts of the Registers panel (the groups: lib/registerGroups.ts). */
export const registerText = {
  title: 'Registers',
  hint: '(highlighted: changed since the last stop)',
  csr: 'CSR',
  groups: {
    flow: { title: 'Program flow', hint: 'pc: the next instruction; ra: where the current function returns to; sp: top of the stack' },
    saved: { title: 'Saved', hint: 'Keep their value across a call: a function that uses them restores them before it returns. s0 may be the frame pointer.' },
    fixed: { title: 'Fixed', hint: 'gp: set once at the start, points to the global data; tp: not used; zero: always 0' },
    arguments: { title: 'Arguments, results', hint: 'The arguments of a call, in order; the result comes back in a0 (and a1). A call may change all of them.' },
    temporaries: { title: 'Temporaries', hint: 'Scratch values: a call may change them.' },
  },
} as const;

/** Texts of the top bar. */
export const barText = {
  helpLabel: 'the top bar',
  theme: 'theme:',
  themeTitle: 'Colours of the application: as the system has them, or always light or dark',
  themes: { system: 'system', light: 'light', dark: 'dark' },
  /** Beside Run while a GDB session keeps chips stopped (ZADANI.md §10.4: Run does not take a chip from the session). */
  heldByDebugger: (chipIds: readonly string[]): string => `The debugger holds ${chipIds.join(', ')}: press Continue in VS Code`,
  heldByDebuggerTitle: 'While a debugger is connected, it decides when the program runs. Run works here again when you stop debugging.',
  timelineTitle: 'Time of the board within the recording: release to go there. Keys, while the board is paused (no click needed): ← and → one instruction, with Shift 1 ms, with Ctrl 100 ms',
  /** In the row under the slider. */
  timelineKeys: '← → one instruction, Shift 1 ms, Ctrl 100 ms',
  saveBoard: 'Save board…',
  saveBoardTitle: 'Save the board as a board.json, with the parts chosen and the firmware of the chips',
  boardSaved: (path: string, copied: number): string => `Board saved to ${path}${copied > 0 ? ` (${copied} firmware file${copied > 1 ? 's' : ''} written beside it)` : ''}`,
} as const;

/** Texts of the bar of a chip. */
export const chipBarText = {
  newer: (file: string): string => `${file} was built again. Load the new program?`,
  reload: 'Load it',
  notNow: 'Not now',
  openElf: 'Open ELF…',
  openElfTitle: (chipId: string): string => `Load a firmware (.elf) into chip ${chipId}`,
} as const;

/** Texts about the package of a chip and the electrical rule check (M20). */
/** Resistance as it is written on a schematic: `330 Ω`, `4.7 kΩ`, `1 MΩ`. */
export const ohmsText = (ohms: number): string => (ohms >= 1e6 ? `${ohms / 1e6} MΩ` : ohms >= 1000 ? `${ohms / 1000} kΩ` : `${ohms} Ω`);

/** A net and the nets of the board file that resistors join with it (`NetInfo.joined`). */
export const netText = {
  name: (n: { readonly name: string; readonly joined?: readonly string[] | undefined }): string => [n.name, ...(n.joined ?? [])].join(' + '),
  members: (n: { readonly members: readonly string[]; readonly joined?: readonly string[] | undefined }): string => n.members.join(', ') + (n.joined !== undefined ? ` (with the nets ${n.joined.join(', ')}, joined by resistors)` : ''),
};

export const partText = {
  package: (part: string, pkg: string): string => `${part} in the package ${pkg}`,
  forceHint: '(an input can be forced to 0 or 1 here)',
  forceTitle: (pin: string): string => `Force ${pin} to 0 or 1, as if something outside drove it; – lets it go`,
  forceOutput: (pin: string): string => `${pin} is an output now: its level is set by the program, so it cannot be forced from outside`,
  forcedOutput: (pin: string): string => `${pin} is an output now and is still forced from outside, so two outputs drive it: – lets it go`,
  pinHead: 'no.',
  pinHeadTitle: 'Number of the pin of the package',
  sharedTitle: (lead: string, others: readonly string[]): string => `Pin ${lead} of the package is also ${others.join(' and ')}: they are one net`,
  notOut: 'not brought out',
  notOutTitle: 'This GPIO exists on the chip, but the package has no pin for it',
  erc: (title: string, ref: string): string => `Electrical rule check: ${title} (${ref})`,
  selectTitle: 'The part of this chip (chip and package). The board is built again with the same firmware, components and nets.',
} as const;

/** Texts about the timing table of a chip (M24). */
export const timingText = {
  none: 'no timing table',
  noneTitle: 'The instruction model: one cycle per instruction, no table.',
  builtIn: 'built-in timing table',
  own: 'own timing table',
  invalid: 'timing table not valid',
  title: (origin: string, date: string, part: string | null, fingerprint: string): string => `${origin} (${date}${part ? `, measured on ${part}` : ''}; fingerprint ${fingerprint})`,
} as const;

/**
 * Texts about the chips that were not measured on a chip (ZADANI.md §1.1, P30 a; `shared/measured.ts`). The warning is the same as on the command
 * line (apps/cli `src/measured.ts`).
 */
export const measuredText = {
  setting: 'Show unmeasured chips (CH32V00x, experimental)',
  settingTitle: 'Offer the CH32V002 … CH32V007 in the parts menu, their lesson and their example boards. Only the CH32V003 was measured on a real chip; a board file with another chip opens either way.',
  warning: 'unmeasured chip: behaviour and timing come from the datasheet, not from measurement',
  badge: 'unmeasured chip',
  board: (chipIds: readonly string[]): string => `${chipIds.length === 1 ? 'Chip' : 'Chips'} ${chipIds.join(', ')}: unmeasured chip: behaviour and timing come from the datasheet, not from measurement`,
  option: (part: string): string => `${part} (unmeasured)`,
} as const;

/** The drawing in the Board panel (M36). */
export const liveText = {
  hint: 'click the drawing, then the wheel zooms',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit',
  fitTitle: 'Show the whole board',
  edge: 'Height of the drawing: drag the edge, or use the arrow keys; a double click gives the height of the board back',
  none: 'There is no drawing of this board.',
  hold: 'hold',
  holdTitle: (id: string): string => `Keep ${id} pressed`,
  press: (id: string): string => `Press ${id}`,
  open: (id: string): string => `Set ${id}`,
  screen: (id: string): string => `Show the picture of ${id}`,
  leds: (id: string): string => `Show the LEDs of ${id}`,
  sound: 'sound',
  turnTitle: (id: string, right: boolean): string => `Turn ${id} to the ${right ? 'right' : 'left'} (${right ? '→' : '←'})`,
  soundTitle: (id: string): string => `Let me hear ${id}`,
  ledsPicture: (count: number): string => `Colours of the ${count} LEDs`,
  led: 'LED',
  chip: (id: string): string => `Show the panels of chip ${id}`,
  close: 'Close',
  levels: { high: 'high', low: 'low', floating: 'floating', short: 'short circuit' },
};
