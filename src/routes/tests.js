import { Transform } from 'node:stream';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { validate } from '../middleware/security.js';
import { Page } from '../models/Page.js';
import { Submission } from '../models/Submission.js';
import { Test } from '../models/Test.js';
import { KINDS, Upload } from '../models/Upload.js';
import { AppError } from '../services/errors.js';
import { checkStorage, deleteFile, readFile, saveFile } from '../services/files.js';
import { addReviewRoutes } from './review.js';
import { addCheckingRoutes, checkingView, refuseWhileReading } from './checking.js';
import { Job } from '../models/Job.js';
import { MAX_FILE_BYTES, MAX_PAGES, MAX_STUDENT_PAGES } from '../services/limits.js';

const { trusted } = mongoose;
const text = (label, max) => z.string(`Enter the ${label}.`).trim().min(1, `Enter the ${label}.`).max(max, `The ${label} is too long.`);
const testSchema = z.object({ className: text('class', 30), subject: text('subject', 60), testNumber: text('test name or number', 60) });
const id = z.string().regex(/^[a-f0-9]{24}$/, 'Not found.');
const uploadSchema = z.object({
  kind: z.enum(KINDS, 'Choose what you are uploading.'),
  name: z.string().trim().min(1).max(200).catch('File'),
  newStudent: z.enum(['0', '1']).default('0'),
});
const pageSchema = z.object({
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)], 'Wrong rotation.').optional(),
  startsStudent: z.boolean().optional(),
});
const orderSchema = z.object({ kind: z.enum(KINDS), ids: z.array(id).max(1000) });

const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found.');

function detectType(head) {
  if (head.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image';
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image';
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return 'image';
  if (/^ftyp(hei|hev|mif)/.test(head.subarray(4, 12).toString('latin1'))) {
    throw new AppError(415, 'HEIC', 'This iPhone photo type (HEIC) is not supported. Please send it as JPG or PDF.');
  }
  throw new AppError(415, 'BAD_TYPE', 'Only PDF, JPG, PNG and WEBP files can be uploaded.');
}

// Checks the real type (from the first bytes) and the size while the file is arriving.
function checkedStream() {
  let size = 0;
  let head = Buffer.alloc(0);
  const stream = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > MAX_FILE_BYTES) return done(new AppError(413, 'TOO_BIG', 'This file is bigger than 50 MB. Please split it into smaller files.'));
      if (stream.fileType) return done(null, chunk);
      head = Buffer.concat([head, chunk]);
      if (head.length < 1024) return done();
      this.finishHead(done);
    },
    flush(done) {
      if (stream.fileType) return done();
      this.finishHead(done);
    },
  });
  stream.finishHead = (done) => {
    try {
      stream.fileType = detectType(head);
      done(null, head);
    } catch (err) {
      done(err);
    }
  };
  return stream;
}

const removeFiles = (pages) => Promise.all(pages.flatMap((p) => [deleteFile(p.image), deleteFile(p.thumb)]));
// After pages change, the teacher must confirm again. A changed paper or key must also be read again.
const pagesChanged = (test, kind) =>
  Test.updateOne({ _id: test._id }, kind === 'answers' ? { studentsConfirmed: false } : { keyConfirmed: false, $unset: { paper: 1 } });

// Students whose pages did not change keep their finished checking.
async function saveStudents(test, groups) {
  const of = { test: test._id };
  const wanted = groups.map((pages) => pages.map((p) => `${p.id}:${p.rotation}`).join());
  await Submission.deleteMany({ ...of, pagesKey: trusted({ $nin: wanted }) });
  // Move old numbers out of the way first, because two students can never share a number.
  await Submission.updateMany(of, [{ $set: { number: { $subtract: [-1, { $abs: '$number' }] } } }], { updatePipeline: true });
  const firstOf = (pages, field) => pages.map((p) => p.details?.[field]).find(Boolean);
  const students = [];
  for (const [i, pages] of groups.entries()) {
    students.push(await Submission.findOneAndUpdate(
      { ...of, pagesKey: wanted[i] },
      {
        $set: { number: i + 1 },
        $setOnInsert: {
          pages: pages.map((p) => p._id),
          details: Object.fromEntries(['name', 'className', 'subject', 'testNumber'].map((f) => [f, firstOf(pages, f)])),
        },
      },
      { upsert: true, returnDocument: 'after' },
    ));
  }
  return students;
}

export function testRoutes(env) {
  const router = Router();

  router.get('/', async (req, res) => {
    const tests = await Test.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(30);
    res.json({ tests: tests.map((t) => t.toPublic()) });
  });

  router.post('/', async (req, res) => {
    const input = validate(testSchema, req.body);
    try {
      const test = await Test.create({ ...input, owner: req.user._id });
      res.status(201).json({ test: test.toPublic() });
    } catch (err) {
      if (err.code === 11000) throw new AppError(409, 'TEST_EXISTS', 'You already have this test. Open it from the home page.');
      throw err;
    }
  });

  // Teachers can open only their own tests. The admin can open all.
  router.use('/:id', async (req, _res, next) => {
    const filter = { _id: validate(id, req.params.id) };
    if (req.user.role !== 'admin') filter.owner = req.user._id;
    req.test = await Test.findOne(filter);
    if (!req.test) throw notFound();
    next();
  });

  const loadPage = async (req) => {
    const page = await Page.findOne({ _id: validate(id, req.params.pageId), test: req.test._id });
    if (!page) throw notFound();
    return page;
  };

  router.get('/:id', async (req, res) => {
    const of = { test: req.test._id };
    const [uploads, pages, checking] = await Promise.all([
      Upload.find({ ...of, status: trusted({ $ne: 'done' }) }).sort({ position: 1 }),
      Page.find(of).sort({ kind: 1, order: 1 }),
      checkingView(req.test, req.user),
    ]);
    res.json({
      test: req.test.toPublic(),
      uploads: uploads.map((u) => u.toPublic()),
      pages: pages.map((p) => p.toPublic()),
      ...checking,
    });
  });

  router.delete('/:id', async (req, res) => {
    const of = { test: req.test._id };
    // Uploads go first, so background work stops adding pages.
    const uploads = await Upload.find(of);
    await Upload.deleteMany(of);
    await Job.deleteMany(of);
    await Promise.all(uploads.map((u) => deleteFile(u.original)));
    await removeFiles(await Page.find(of));
    await Page.deleteMany(of);
    await Submission.deleteMany(of);
    await Test.deleteOne({ _id: req.test._id });
    res.status(204).end();
  });

  // The file itself is the request body. It is saved before anything else is done with it.
  router.post('/:id/uploads', async (req, res) => {
    const input = validate(uploadSchema, req.query);
    if (!req.is('application/octet-stream')) throw new AppError(415, 'BAD_TYPE', 'Please choose a file.');
    if (Number(req.get('content-length')) > MAX_FILE_BYTES) {
      throw new AppError(413, 'TOO_BIG', 'This file is bigger than 50 MB. Please split it into smaller files.');
    }
    const [pages, waiting] = await Promise.all([
      Page.countDocuments({ test: req.test._id, kind: input.kind }),
      Upload.countDocuments({ test: req.test._id, kind: input.kind, status: trusted({ $in: ['waiting', 'working'] }) }),
    ]);
    if (pages + waiting >= MAX_PAGES[input.kind]) {
      throw new AppError(400, 'TOO_MANY_PAGES', `You can upload up to ${MAX_PAGES[input.kind]} pages here.`);
    }

    await checkStorage(env, Number(req.get('content-length')) || 0);
    await refuseWhileReading(req.test, input.kind);
    const { uploadCount } = await Test.findByIdAndUpdate(req.test._id, { $inc: { uploadCount: 1 } }, { returnDocument: 'after' });
    const expiresAt = new Date(Date.now() + env.FILE_DAYS * 24 * 60 * 60_000);
    const body = checkedStream();
    req.on('error', (err) => body.destroy(err)).on('aborted', () => body.destroy(new AppError(400, 'STOPPED', 'The upload was stopped.')));
    const original = await saveFile(req.pipe(body), 'original', expiresAt);
    const upload = await Upload.create({
      test: req.test._id,
      kind: input.kind,
      name: input.name,
      fileType: body.fileType,
      original,
      position: uploadCount,
      startsStudent: input.kind === 'answers' && input.newStudent === '1',
      expiresAt,
    });
    await pagesChanged(req.test, input.kind);
    res.status(201).json({ upload: upload.toPublic() });
  });

  // Removes the message about a file that could not be opened.
  router.delete('/:id/uploads/:uploadId', async (req, res) => {
    await Upload.deleteOne({ _id: validate(id, req.params.uploadId), test: req.test._id, status: 'failed' });
    res.status(204).end();
  });

  router.get('/:id/pages/:pageId/image', async (req, res) => {
    const page = await loadPage(req);
    res.type('image/jpeg').send(await readFile(req.query.size === 'full' ? page.image : page.thumb));
  });

  router.patch('/:id/pages/:pageId', async (req, res) => {
    const input = validate(pageSchema, req.body);
    const page = await loadPage(req);
    await refuseWhileReading(req.test, page.kind);
    Object.assign(page, input);
    if (input.startsStudent !== undefined) page.groupedByTeacher = true;
    if (input.rotation !== undefined) page.warnings = page.warnings.filter((w) => w !== 'sideways');
    await page.save();
    await pagesChanged(req.test, page.kind);
    res.json({ page: page.toPublic() });
  });

  router.delete('/:id/pages/:pageId', async (req, res) => {
    const page = await loadPage(req);
    await refuseWhileReading(req.test, page.kind);
    await pagesChanged(req.test, page.kind);
    if (page.startsStudent) {
      // The next page takes over as the first page, so two students are not joined by mistake.
      await Page.findOneAndUpdate(
        { test: page.test, kind: page.kind, order: trusted({ $gt: page.order }) },
        { startsStudent: true },
        { sort: { order: 1 } },
      );
    }
    await Page.deleteOne({ _id: page._id });
    await removeFiles([page]);
    res.status(204).end();
  });

  router.put('/:id/order', async (req, res) => {
    const { kind, ids } = validate(orderSchema, req.body);
    const pages = await Page.find({ test: req.test._id, kind }).select('_id');
    const known = new Set(pages.map((p) => p.id));
    if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((i) => known.has(i))) {
      throw new AppError(409, 'CHANGED', 'The pages have changed. Please check them and try again.');
    }
    await refuseWhileReading(req.test, kind);
    await pagesChanged(req.test, kind);
    if (ids.length) {
      await Page.bulkWrite(ids.map((_id, order) => ({
        updateOne: { filter: { _id: new mongoose.Types.ObjectId(_id) }, update: { $set: { order } } },
      })));
    }
    res.status(204).end();
  });

  // The teacher confirms which pages belong to which student.
  router.post('/:id/students', async (req, res) => {
    const of = { test: req.test._id };
    if (await Upload.exists({ ...of, status: trusted({ $in: ['waiting', 'working'] }) })) {
      throw new AppError(409, 'STILL_WORKING', 'Some pages are still getting ready. Please wait.');
    }
    const pages = await Page.find(of).sort({ order: 1 });
    for (const [kind, label] of [['paper', 'question paper'], ['key', 'answer key'], ['answers', 'answer sheets']]) {
      if (!pages.some((p) => p.kind === kind)) throw new AppError(400, 'MISSING', `Please upload the ${label} first.`);
    }
    const answers = pages.filter((p) => p.kind === 'answers');
    // The teacher must be confirming exactly what is on the screen.
    const { groups } = validate(z.object({ groups: z.array(z.array(id)).max(400) }), req.body);
    const actual = [];
    answers.forEach((p, i) => {
      if (i === 0 || p.startsStudent) actual.push([]);
      actual.at(-1).push(p.id);
    });
    if (JSON.stringify(groups) !== JSON.stringify(actual)) {
      throw new AppError(409, 'CHANGED', 'The pages have changed. Please check them and try again.');
    }
    if (actual.some((g) => g.length > MAX_STUDENT_PAGES)) {
      throw new AppError(400, 'TOO_MANY_PAGES', `One student can have up to ${MAX_STUDENT_PAGES} pages. Please check the grouping.`);
    }
    await refuseWhileReading(req.test, 'answers');
    await Test.updateOne({ _id: req.test._id }, { studentsConfirmed: false });
    const students = await saveStudents(req.test, actual.map((ids) => ids.map((i) => answers.find((p) => p.id === i))));
    await Test.updateOne({ _id: req.test._id }, { studentsConfirmed: true });
    res.json({ students: students.map((s) => s.toPublic()) });
  });

  addCheckingRoutes(router);
  addReviewRoutes(router);
  return router;
}
