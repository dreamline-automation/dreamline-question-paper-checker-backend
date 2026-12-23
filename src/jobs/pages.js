import mongoose from 'mongoose';
import { Page } from '../models/Page.js';
import { Test } from '../models/Test.js';
import { Upload } from '../models/Upload.js';
import { AppError } from '../services/errors.js';
import { deleteFile, readFile, saveFile } from '../services/files.js';
import { preparePage } from '../services/images.js';
import { MAX_PAGES } from '../services/limits.js';
import { openPdf } from '../services/pdf.js';

const LEASE = 3 * 60_000; // if the server stops, the file is picked up again after this time
const MAX_TRIES = 4;
const { trusted } = mongoose;

const claim = () =>
  Upload.findOneAndUpdate(
    { status: trusted({ $in: ['waiting', 'working'] }), availableAt: trusted({ $lte: new Date() }) },
    { $set: { status: 'working', availableAt: new Date(Date.now() + LEASE) }, $inc: { tries: 1 } },
    { sort: { _id: 1 }, returnDocument: 'after' },
  );

async function addPage(upload, number, input) {
  const { image, thumb, warnings } = await preparePage(input);
  const files = [];
  try {
    for (const data of [image, thumb]) files.push(await saveFile(data, 'page.jpg', upload.expiresAt));
    // Stop if the teacher deleted this upload in the meantime.
    const alive = await Upload.updateOne(
      { _id: upload._id },
      { $max: { pagesDone: number }, $set: { availableAt: new Date(Date.now() + LEASE) } },
    );
    if (!alive.matchedCount) throw new AppError(410, 'GONE', 'Deleted.');
    await Page.create({
      test: upload.test,
      kind: upload.kind,
      upload: upload._id,
      uploadPage: number,
      image: files[0],
      thumb: files[1],
      order: upload.position * 1000 + number,
      startsStudent: upload.startsStudent && number === 1,
      warnings,
      expiresAt: upload.expiresAt,
    });
  } catch (err) {
    await Promise.all(files.map(deleteFile));
    if (err.code !== 11000) throw err; // 11000: this page was already saved earlier
  }
}

async function splitIntoPages(upload) {
  const original = await readFile(upload.original);
  if (upload.fileType === 'image') {
    await checkRoom(upload, 1);
    await addPage(upload, 1, original);
    return;
  }
  const pdf = await openPdf(original);
  try {
    await checkRoom(upload, pdf.pageCount);
    await Upload.updateOne({ _id: upload._id }, { pageCount: pdf.pageCount });
    const saved = new Set(await Page.distinct('uploadPage', { upload: upload._id }));
    // A page the teacher already deleted must not come back after a restart.
    for (let n = 1; n <= pdf.pageCount; n++) {
      if (saved.has(n) || n < upload.pagesDone) continue;
      await addPage(upload, n, await pdf.page(n));
    }
  } finally {
    await pdf.close();
  }
}

async function checkRoom(upload, adding) {
  const others = await Page.countDocuments({ test: upload.test, kind: upload.kind, upload: trusted({ $ne: upload._id }) });
  const max = MAX_PAGES[upload.kind];
  if (others + adding > max) throw new AppError(400, 'TOO_MANY_PAGES', `This would be more than ${max} pages. Please make a separate test for the rest.`);
}

// Handles one waiting file. Returns false when there is nothing to do.
export async function processNextUpload() {
  const upload = await claim();
  if (!upload) return false;
  try {
    if (upload.tries > MAX_TRIES) throw new AppError(400, 'FAILED', 'This file could not be opened. Please upload it again.');
    await splitIntoPages(upload);
    await Upload.updateOne({ _id: upload._id }, { status: 'done' });
    await deleteFile(upload.original);
  } catch (err) {
    if (err instanceof AppError) {
      await Upload.updateOne({ _id: upload._id }, { status: 'failed', message: err.message });
      await deleteFile(upload.original);
    } else {
      console.error('Page preparation failed, will try again:', err);
      const wait = 5_000 * 2 ** upload.tries;
      await Upload.updateOne({ _id: upload._id }, { status: 'waiting', availableAt: new Date(Date.now() + wait) });
    }
  }
  // Pages finished after the teacher confirmed the students must be confirmed again.
  if (upload.kind === 'answers') await Test.updateOne({ _id: upload.test }, { studentsConfirmed: false });
  return true;
}
