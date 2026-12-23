import { deleteOldFiles } from './cleanup.js';
import { processNextUpload } from './pages.js';

const HOUR = 60 * 60_000;

// Runs background work for as long as the server is on.
export function startJobs() {
  let stopped = false;
  let timer;
  let current = Promise.resolve();
  const loop = async () => {
    let busy = false;
    try {
      busy = await processNextUpload();
    } catch (err) {
      console.error('Background work failed, will try again:', err);
    }
    if (!stopped) timer = setTimeout(run, busy ? 0 : 1000);
  };
  const run = () => { current = loop(); };
  run();
  const clean = () => deleteOldFiles().catch((err) => console.error('Deleting old files failed, will try again:', err));
  clean();
  const cleaner = setInterval(clean, HOUR);
  return async () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(cleaner);
    await current;
  };
}
