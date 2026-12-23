import { createAsk } from '../services/ask.js';
import { createSheet, sheetReady } from '../services/sheet.js';
import { processNextJob } from './checking.js';
import { deleteOldFiles } from './cleanup.js';
import { processNextUpload } from './pages.js';
import { resultExists, syncSheet } from './sheet.js';

const HOUR = 60 * 60_000;
const CHECKS_AT_ONCE = 3;

// Repeats a piece of work for as long as the server is on.
function repeat(work) {
  let stopped = false;
  let timer;
  let current;
  const run = () => {
    current = work()
      .catch((err) => console.error('Background work failed, will try again:', err))
      .then((busy) => {
        if (!stopped) timer = setTimeout(run, busy ? 0 : 1000);
      });
  };
  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    return current;
  };
}

export function startJobs(env) {
  const stop = new AbortController();
  const ask = createAsk(env);
  const loops = [repeat(() => processNextUpload(env))];
  for (let i = 0; i < CHECKS_AT_ONCE; i++) loops.push(repeat(() => processNextJob(ask, stop.signal)));

  if (sheetReady(env)) {
    const sheet = createSheet(env, { stillExists: resultExists });
    loops.push(repeat(() => syncSheet(sheet)));
  }

  const clean = () => deleteOldFiles().catch((err) => console.error('Deleting old files failed, will try again:', err));
  clean();
  const cleaner = setInterval(clean, HOUR);
  return () => {
    stop.abort();
    clearInterval(cleaner);
    return Promise.all(loops.map((end) => end()));
  };
}
