// Runs inside VS Code (`--extensionTestsPath`, started by ../vscode-trial.mjs): F5 in the project `blink` as its user presses it, twice, with a change of
// the program between. VS Code itself runs the tasks and the debug extension; nothing here knows how the emulator is started.
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const CONFIGURATION = 'Emulator: Cortex-Debug';
const TIMEOUT_MS = 60_000;
const say = (text) => appendFileSync(process.env.TRIAL_LOG, `${text}\n`);

/** Who waits for a stop of the program. A tracker is given only to sessions that start after it was registered, so there is one for the whole trial. */
let waiting = null;

/** The next stop that `wanted` accepts: the session and the frame the program stands in. */
function nextStop(what, wanted) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => waiting.reject(new Error(`the program did not stop in ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS);
    const end = (f, value) => {
      clearTimeout(timer);
      waiting = null;
      f(value);
    };
    waiting = { wanted, resolve: (at) => end(resolve, at), reject: (e) => end(reject, new Error(`${what}: ${e.message}`)) };
  });
}

async function stopped(session, threadId) {
  let frame;
  try {
    [frame] = (await session.customRequest('stackTrace', { threadId, startFrame: 0, levels: 1 })).stackFrames;
  } catch {
    return; // it runs on already (the stop at reset, on the way to `main()`)
  }
  say(`     stopped in ${frame.name}, line ${frame.line}`);
  if (waiting?.wanted(frame)) waiting.resolve({ session, threadId, line: frame.line });
}

vscode.tasks.onDidEndTaskProcess((e) => {
  say(`     task "${e.execution.task.name}" ended with ${e.exitCode}`);
  if (e.exitCode !== 0) waiting?.reject(new Error(`the task "${e.execution.task.name}" failed`));
});
vscode.debug.registerDebugAdapterTrackerFactory('*', {
  createDebugAdapterTracker: (session) => ({
    onDidSendMessage: (m) => {
      if (m.type !== 'event') return;
      if (m.event === 'output' && /error|timed out|refused/i.test(m.body.output)) say(`     debugger: ${m.body.output.trim()}`);
      if (m.event === 'stopped') void stopped(session, m.body.threadId ?? 1);
    },
  }),
});

const inMain = (frame) => frame.name.startsWith('main');

async function pressF5(folder, what) {
  const stop = nextStop(what, inMain);
  // not awaited alone: it waits for the tasks, also for one that never ends
  void vscode.debug.startDebugging(folder, CONFIGURATION).then((started) => started || say(`     ${what}: VS Code did not start the debugger`), () => {});
  const at = await stop;
  say(`OK   ${what}: stopped in main(), line ${at.line}`);
  return at;
}

exports.run = async () => {
  try {
    const folder = vscode.workspace.workspaceFolders[0];
    const first = await pressF5(folder, 'F5 builds, starts the emulator and stops');
    const step = nextStop('step over', inMain);
    await first.session.customRequest('next', { threadId: first.threadId });
    const next = await step;
    if (next.line <= first.line) throw new Error(`step over: from line ${first.line} to ${next.line}`);
    say(`OK   step over: line ${next.line}`);
    await vscode.debug.stopDebugging();
    await new Promise((resolve) => setTimeout(resolve, 2000));

    const file = path.join(folder.uri.fsPath, 'blink.c');
    writeFileSync(file, `// one\n// two\n// three\n${readFileSync(file, 'utf8')}`);
    const second = await pressF5(folder, 'F5 after a change gives the new build to the running emulator');
    if (second.line !== first.line + 3) throw new Error(`the debugger shows line ${second.line}, main() is on ${first.line + 3}`);
    await vscode.debug.stopDebugging();
    say('PASSED');
  } catch (e) {
    say(`FAIL ${e.message}`);
    throw e;
  }
};
