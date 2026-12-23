// Draws one report in a separate thread, so a very long report cannot hold up other people.
import { parentPort, workerData } from 'node:worker_threads';
import { createReport } from './report.js';

parentPort.postMessage(createReport(workerData));
