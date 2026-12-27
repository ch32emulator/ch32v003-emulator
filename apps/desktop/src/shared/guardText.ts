// Texts about a part of the application that has stopped working (M34), for the dialogs of the main process, the window and the web: in one place, so that
// they can be translated (ZADANI.md §1.2 bod 5).
export const guardText = {
  wait: 'Wait',
  windowStuck: 'The window does not answer',
  windowStuckDetail: 'You can wait, or load the window again. The board stays as it is, and so does a drawing in the board editor that has not been saved.',
  reload: 'Reload the window',
  windowGone: 'The window has stopped working',
  windowGoneDetail: 'The board stays as it is, and so does a drawing in the board editor that has not been saved.',
  closeWindow: 'Close the window',

  emulatorStuck: 'The emulator does not answer',
  emulatorStuckDetail: 'It may still be working on a jump in time; then wait. If you start it again, the same board with the same programs stands at the time 0, and the recording is lost.',
  restart: 'Restart the emulator',
  emulatorFails: 'The emulator cannot be started',
  emulatorFailsDetail: 'It ended several times right after its start. The application closes.',

  /** What the window says afterwards. */
  reloaded: 'The window was loaded again. The board stands where it was.',
  restarted: 'The emulator was started again. The board is the same and stands at the time 0; the recording and the breakpoints are lost.',
  lost: 'The emulator was started again, but it could not open the board. This is an empty one.',
  noAnswer: 'The emulator was started again before it could answer.',
  drawingKept: 'The window was loaded again. Your drawing is as it was; the steps before this one cannot be undone any more.',
} as const;
