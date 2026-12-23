// Opens a PDF in a separate thread, so a difficult or harmful file cannot freeze the server.
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

// The PDF reader accepts only folders that end in "/", also on Windows.
const asset = (name) => fileURLToPath(new URL(`${name}/`, import.meta.resolve('pdfjs-dist/package.json'))).replaceAll('\\', '/');

try {
  const pdf = await getDocument({
    data: new Uint8Array(workerData),
    isEvalSupported: false,
    enableXfa: false,
    maxImageSize: 120_000_000, // a small file cannot open into a giant picture
    stopAtErrors: false,
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    verbosity: VerbosityLevel.ERRORS,
  }).promise;

  parentPort.on('message', async (number) => {
    try {
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2300 / Math.max(size.width, size.height) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#fff' }).promise;
      page.cleanup();
      parentPort.postMessage({ image: await canvas.encode('jpeg', 92) });
    } catch (err) {
      parentPort.postMessage({ error: err.message });
    }
  });
  parentPort.postMessage({ pageCount: pdf.numPages });
} catch (err) {
  parentPort.postMessage({ error: err.name });
}
