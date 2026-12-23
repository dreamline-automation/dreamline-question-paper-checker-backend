import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import mongoose from 'mongoose';

// Private file storage inside MongoDB. Files have no web address of their own;
// they can only be read through pages that check the login.
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'private' });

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
