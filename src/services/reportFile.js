import { Worker } from 'node:worker_threads';

const TIME_LIMIT = 60_000;
const FIELDS = ['name', 'rollNo', 'className', 'subject', 'testNumber', 'approvedAt', 'total', 'maximum', 'percentage', 'topics', 'rows'];

export function makeReport(result) {
  const plain = result.toObject();
  const worker = new Worker(new URL('./reportWorker.js', import.meta.url), {
    workerData: Object.fromEntries(FIELDS.map((f) => [f, plain[f]])),
    env: {}, // the thread cannot see any secret keys
  });
  const timer = setTimeout(() => worker.terminate(), TIME_LIMIT);
  return new Promise((resolve, reject) => {
    worker.once('message', (pdf) => resolve(Buffer.from(pdf))).once('error', reject)
      .once('exit', () => reject(new Error('The report took too long.')));
  }).finally(() => {
    clearTimeout(timer);
    return worker.terminate();
  });
}
