import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import mongoose from 'mongoose';
import { AppError } from './errors.js';

// Private file storage inside MongoDB. Files have no web address of their own;
// they can only be read through pages that check the login.
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'private' });

export const MB = 1024 * 1024;
export async function storedBytes() {
  const [sum] = await mongoose.connection.db.collection('private.files').aggregate([{ $group: { _id: null, bytes: { $sum: '$length' } } }]).toArray();
  return sum?.bytes ?? 0;
}

// A full database would stop everything, also saving marks. So uploads stop a little earlier.
export async function checkStorage(env, adding) {
  if ((await storedBytes()) + adding > env.STORAGE_LIMIT_MB * MB) {
    throw new AppError(400, 'STORAGE_FULL', 'There is no space left for more files. Please delete old tests that are finished. Approved results are kept.');
  }
}

export async function saveFile(source, name, expiresAt) {
  const target = bucket().openUploadStream(name, { metadata: { expiresAt } });
  try {
    await pipeline(Buffer.isBuffer(source) ? Readable.from([source]) : source, target);
  } catch (err) {
    // An upload that stopped halfway must not leave pieces of a student's file behind.
    await mongoose.connection.db.collection('private.chunks').deleteMany({ files_id: target.id });
    throw err;
  }
  return target.id;
}

export async function readFile(id) {
  const chunks = [];
  for await (const chunk of bucket().openDownloadStream(id)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function deleteFile(id) {
  await bucket().delete(id).catch((err) => {
    if (!/not found/i.test(err.message)) throw err;
  });
}

export async function deleteExpiredFiles(now) {
  for await (const file of bucket().find({ 'metadata.expiresAt': { $lte: now } })) await deleteFile(file._id);
}

// If the server stops in the middle of an upload, pieces of the file stay behind without a name.
export async function deleteLostPieces(now) {
  const { db } = mongoose.connection;
  const dayAgo = mongoose.Types.ObjectId.createFromTime(Math.floor(now.getTime() / 1000) - 86_400);
  const ids = await db.collection('private.chunks').distinct('files_id', { files_id: { $lt: dayAgo } });
  const known = await db.collection('private.files').distinct('_id', { _id: { $in: ids } });
  const keep = new Set(known.map(String));
  const lost = ids.filter((id) => !keep.has(String(id)));
  if (lost.length) await db.collection('private.chunks').deleteMany({ files_id: { $in: lost } });
}
