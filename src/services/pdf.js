import { Worker } from 'node:worker_threads';
import { AppError } from './errors.js';

const TIME_LIMIT = 60_000;

// Usage: const pdf = await openPdf(buffer); await pdf.page(1); await pdf.close();
export async function openPdf(buffer) {
  const worker = new Worker(new URL('./pdfWorker.js', import.meta.url), {
    workerData: buffer,
    env: {}, // the thread cannot see any secret keys
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  });

  const next = () =>
    new Promise((resolve, reject) => {
      const finish = (fn) => (value) => {
        clearTimeout(timer);
        worker.off('message', onMessage).off('error', onError).off('exit', onExit);
        fn(value);
      };
      const bad = () => new AppError(400, 'BAD_PDF', 'This PDF is damaged or cannot be opened.');
      const onMessage = finish(resolve);
      const onError = finish(() => reject(bad()));
      const onExit = finish(() => reject(bad()));
      const timer = setTimeout(() => {
        onError();
        worker.terminate();
      }, TIME_LIMIT);
      worker.once('message', onMessage).once('error', onError).once('exit', onExit);
    });

  const first = await next().catch(async (err) => {
    await worker.terminate();
    throw err;
  });
  if (first.error) {
    await worker.terminate();
    throw new AppError(400, 'BAD_PDF',
      first.error === 'PasswordException'
        ? 'This PDF has a password. Remove the password and upload it again.'
        : 'This PDF is damaged or cannot be opened.');
  }
  return {
    pageCount: first.pageCount,
    async page(number) {
      const reply = next();
      worker.postMessage(number);
      const { image, error } = await reply;
      if (error) throw new AppError(400, 'BAD_PDF', `Page ${number} of this PDF cannot be opened.`);
      return Buffer.from(image);
    },
    close: () => worker.terminate(),
  };
}
