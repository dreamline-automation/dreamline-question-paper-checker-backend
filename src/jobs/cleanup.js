import mongoose from 'mongoose';
import { Page } from '../models/Page.js';
import { Upload } from '../models/Upload.js';
import { deleteExpiredFiles, deleteLostPieces } from '../services/files.js';

// Removes student files after the number of days set in FILE_DAYS.
export async function deleteOldFiles(now = new Date()) {
  const old = { expiresAt: mongoose.trusted({ $lte: now }) };
  await deleteExpiredFiles(now);
  await Page.deleteMany(old);
  await Upload.deleteMany(old);
  await deleteLostPieces(now);
}
