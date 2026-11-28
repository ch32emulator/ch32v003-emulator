// Worker thread of a series: receives a task, answers with its outcome (ZADANI.md §6.9).
import { parentPort } from 'node:worker_threads';
import { executeRun } from './run';
import type { RunTask } from './run';

parentPort!.on('message', (task: RunTask) => {
  parentPort!.postMessage(executeRun(task));
});
