import mongoose from 'mongoose';
import sharp from 'sharp';
import { Job } from '../models/Job.js';
import { Page } from '../models/Page.js';
import { Submission } from '../models/Submission.js';
import { Test } from '../models/Test.js';
import { CheckError } from '../services/checkErrors.js';
import { AppError } from '../services/errors.js';
import { readFile } from '../services/files.js';
import { useKey } from '../services/key.js';
import {
  KEY_SYSTEM, keySchema, MARK_SYSTEM, markSchema, PAPER_SYSTEM, paperSchema, SHEETS_SYSTEM, sheetsSchema,
} from '../services/prompts.js';

const { trusted } = mongoose;
const LEASE = 3 * 60_000;
const SHEET_BATCH = 20;
const QUESTION_BATCH = 8;
const MAX_UNUSABLE = 10; // for one student; after this, smaller groups are not tried any more
const CACHE = { cache_control: { type: 'ephemeral' } };

const text = (value) => ({ type: 'text', text: value });

async function image(page, longEdge) {
  const data = await sharp(await readFile(page.image))
    .rotate(page.rotation)
    .resize({ width: longEdge, height: longEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data.toString('base64') } };
}
const LARGE = 2240; // the largest size the service reads without shrinking an A4 page
const MEDIUM = 1500;

async function numberedImages(pages, longEdge, first = 1) {
  const content = [];
  for (const [i, page] of pages.entries()) content.push(text(`Page ${first + i}`), await image(page, longEdge));
  return content;
}

const pagesOf = (test, kind) => Page.find({ test: test._id, kind }).sort({ order: 1 });

// ---- 1. Question paper and answer key ----

async function readPaper({ test, ask, signal }) {
  const info = { owner: test.owner, test: test._id, signal };
  let extract = test.paper?.extract;
  if (!extract) {
    const pages = await pagesOf(test, 'paper');
    if (!pages.length) throw new CheckError('FILES_GONE');
    extract = await ask({
      ...info,
      purpose: 'read paper',
      system: PAPER_SYSTEM,
      schema: paperSchema,
      effort: 'high',
      content: [...(await numberedImages(pages, LARGE)), text('List and solve every question of this paper.')],
      check: (d) => d.questions.length > 0 && d.questions.every((q) => q.maxMarks > 0),
    });
    extract.questions = uniqueLabels(extract.questions);
    await Test.updateOne({ _id: test._id }, { paper: { extract } }); // saved, so Try Again continues from here
  }

  const keyPages = await pagesOf(test, 'key');
  if (!keyPages.length) throw new CheckError('FILES_GONE');
  const list = extract.questions.map(({ label, text: question, maxMarks, solution, answer }) => ({ label, question, maxMarks, solution, answer }));
  const compared = await ask({
    ...info,
    purpose: 'read key',
    system: KEY_SYSTEM,
    schema: keySchema,
    effort: 'high',
    content: [
      ...(await numberedImages(keyPages, LARGE)),
      text(`Questions with separate solutions:\n${JSON.stringify(list, null, 1)}\n\nCompare the answer key with every question.`),
    ],
    check: (d) => list.every((q) => d.answers.some((a) => a.label === q.label)),
  });
  const paper = { extract, ...buildKey(extract, compared) };
  await Test.updateOne({ _id: test._id }, { paper });
  // The answers and marks are used right away. If something is missing, the admin is asked for it on the screen.
  await useKey(test, paper).catch((err) => { if (!(err instanceof AppError)) throw err; });
}

function uniqueLabels(questions) {
  const seen = new Set();
  return questions.map((q) => {
    const base = q.label.trim().slice(0, 30) || '?';
    let label = base;
    for (let n = 2; seen.has(label); n++) label = `${base} (${n})`;
    seen.add(label);
    return { ...q, label };
  });
}

export function buildKey(extract, compared) {
  const idOf = new Map(extract.questions.map((q, i) => [q.label, `q${i + 1}`]));
  const questions = extract.questions.map((q) => {
    const a = compared.answers.find((x) => x.label === q.label);
    const issues = [];
    if (!(q.maxMarks > 0)) issues.push('The marks for this question are not shown on the paper.');
    else if (q.marksPrinted === false) issues.push(`The paper does not show the marks of this question, so ${q.maxMarks} is used.`);
    if (q.problem) issues.push(`The question may have a mistake: ${q.problem}`);
    if (a.result === 'missing') issues.push('This question is not in the answer key, so it was solved separately.');
    if (a.result === 'different') issues.push(`The answer key says "${a.keyAnswer}", but solving it gives "${q.answer}". ${a.note ?? ''}`.trim());
    else if (a.note) issues.push(a.note);
    return {
      id: idOf.get(q.label),
      label: q.label,
      text: q.text,
      maxMarks: q.maxMarks > 0 ? q.maxMarks : null,
      answer: a.answer,
      marking: a.marking,
      issues,
    };
  });
  const used = new Set();
  const choices = [];
  for (const c of extract.choices) {
    const options = c.options.map((o) => o.map((l) => idOf.get(l.trim())).filter(Boolean)).filter((o) => o.length);
    const ids = options.flat();
    const valid = options.length > 1 && c.choose >= 1 && c.choose < options.length && new Set(ids).size === ids.length && !ids.some((i) => used.has(i));
    if (!valid) continue;
    ids.forEach((i) => used.add(i));
    choices.push({ choose: c.choose, options });
  }
  return { ready: true, printedTotal: extract.printedTotal, questions, choices };
}

// ---- 2. Which page belongs to which student ----

async function readSheets({ test, ask, signal }) {
  const pages = await pagesOf(test, 'answers');
  for (;;) {
    const start = pages.findIndex((p) => !p.readAt);
    if (start < 0) return;
    // The page before is included, so a change of student at the edge of a batch is noticed.
    const from = Math.max(0, start - 1);
    const batch = pages.slice(from, from + SHEET_BATCH);
    const numbers = batch.map((_, i) => from + i + 1);
    const { pages: found } = await ask({
      owner: test.owner, test: test._id, signal,
      purpose: 'group pages',
      system: SHEETS_SYSTEM,
      schema: sheetsSchema,
      effort: 'low',
      content: [...(await numberedImages(batch, MEDIUM, from + 1)), text(`Describe pages ${numbers[0]} to ${numbers.at(-1)}.`)],
      check: (d) => numbers.every((n) => d.pages.some((p) => p.page === n)),
    });
    for (const [i, page] of batch.entries()) {
      if (page.readAt) continue;
      const r = found.find((p) => p.page === numbers[i]);
      const clean = (v) => v?.trim().slice(0, 80) || null;
      page.readAt = new Date();
      page.details = { name: clean(r.name), className: clean(r.className), subject: clean(r.subject), testNumber: clean(r.testNumber) };
      if (r.newStudent && !page.groupedByTeacher) page.startsStudent = true;
      const extra = [r.quality !== 'good' && !page.warnings.includes('blank') && 'unclear', r.cut && 'cut', r.sideways && 'sideways'].filter(Boolean);
      page.warnings = [...new Set([...page.warnings, ...extra])];
      await Page.updateOne(
        { _id: page._id },
        { readAt: page.readAt, details: page.details, startsStudent: page.startsStudent, warnings: page.warnings },
      );
    }
  }
}

// ---- 3. Checking one student ----

// The first request of a test stores the question paper at the service. Other students of the same test
// wait for it, because reading the stored copy costs far less than sending the paper again.
const storing = new Map();
async function afterPaperIsStored(test, work) {
  const id = String(test._id);
  if (storing.has(id)) {
    await storing.get(id);
    return work();
  }
  const current = work();
  storing.set(id, current.then(() => {}, () => {}));
  try {
    return await current;
  } finally {
    storing.delete(id);
  }
}

async function checkStudent({ test, submission, ask, signal }) {
  if (!submission || !test.key) return;
  const { questions, choices } = test.key.toObject();
  const done = new Set(submission.answers.map((a) => a.questionId));
  const left = questions.filter((q) => !done.has(q.id));
  if (!left.length) return;

  const found = await Page.find({ _id: trusted({ $in: submission.pages }) });
  const pages = submission.pages.map((id) => found.find((p) => p._id.equals(id)));
  if (!pages.length || pages.includes(undefined)) throw new CheckError('FILES_GONE');

  // The same beginning is sent for every student, so it is charged at a much lower price after the first time.
  const sameForAll = [
    text('QUESTION PAPER'),
    ...(await numberedImages(await pagesOf(test, 'paper'), LARGE)),
    { ...text(`CONFIRMED ANSWER KEY\n${JSON.stringify({ questions, choices })}`), ...CACHE },
  ];
  const sheet = [text('STUDENT ANSWER SHEET'), ...(await numberedImages(pages, LARGE))];
  Object.assign(sheet.at(-1), CACHE);

  const start = [...sameForAll, ...sheet];

  // Marks some questions and saves them, so Try Again continues from here. Returns false when the work is out of date.
  async function mark(batch, { content = start, ...options }) {
    const ids = batch.map((q) => q.id);
    const result = await ask({
      owner: test.owner, test: test._id, submission: submission._id, signal,
      purpose: 'check answers',
      system: MARK_SYSTEM,
      schema: markSchema,
      effort: 'medium',
      content: [
        ...content,
        text(`Mark these questions now: ${batch.map((q) => `${q.id} (question ${q.label}, maximum ${q.maxMarks})`).join('; ')}.`),
      ],
      check: (d) =>
        ids.every((id) => d.answers.filter((a) => a.questionId === id).length === 1) &&
        d.answers.every((a) => a.attempts.every((t) => t.page >= 1 && t.page <= pages.length)),
      ...options,
    });
    const answers = result.answers.filter((a) => ids.includes(a.questionId));
    const saved = await Submission.updateOne(
      { _id: submission._id, 'answers.questionId': trusted({ $nin: ids }) },
      { $push: { answers: { $each: answers } }, $addToSet: { unmatched: { $each: result.unmatched } } },
    );
    return saved.matchedCount > 0; // 0 when the student or the key was changed meanwhile
  }

  // A group without a usable answer is halved and tried again on the cheap model, down to single questions.
  // The other model costs much more, so it gets only the questions that still fail, together at the end.
  const waiting = inGroups(left);
  const difficult = [];
  let unusable = 0;
  let first = true;
  while (waiting.length) {
    const batch = waiting.shift();
    try {
      const work = () => mark(batch, { giveUpAfter: batch.length > 1 ? 1 : 2 });
      if (!(await (first ? afterPaperIsStored(test, work) : work()))) return;
    } catch (err) {
      if (!(err instanceof CheckError) || err.code !== 'BAD_OUTPUT') throw err;
      unusable++;
      const half = Math.ceil(batch.length / 2);
      if (batch.length > 1 && unusable < MAX_UNUSABLE) waiting.unshift(batch.slice(0, half), batch.slice(half));
      else difficult.push(...batch);
    }
    first = false;
  }

  const groups = inGroups(difficult);
  // Storing the pages costs extra and only helps when they are sent more than once.
  const content = groups.length > 1 ? start : start.map(({ cache_control, ...block }) => block);
  for (const batch of groups) if (!(await mark(batch, { content, lastResort: true }))) return;
}

function inGroups(questions) {
  const groups = [];
  for (let i = 0; i < questions.length; i += QUESTION_BATCH) groups.push(questions.slice(i, i + QUESTION_BATCH));
  return groups;
}

const HANDLERS = { readPaper, readSheets, checkStudent };
export const ACTIVE = ['waiting', 'working'];

export async function startJob(type, test, submission) {
  const key = `${type}:${submission?._id ?? test._id}`;
  try {
    await Job.findOneAndUpdate(
      { key, status: trusted({ $nin: ACTIVE }) },
      {
        $set: { status: 'waiting', availableAt: new Date(), crashes: 0 },
        $unset: { error: 1 },
        $setOnInsert: { type, test: test._id, submission: submission?._id },
      },
      { upsert: true },
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // it is already waiting or working
  }
}

const release = (job, update) => Job.updateOne({ _id: job._id, status: 'working' }, update);

// Handles one waiting job. Returns false when there is nothing to do.
export async function processNextJob(ask, signal) {
  const job = await Job.findOneAndUpdate(
    { status: trusted({ $in: ACTIVE }), availableAt: trusted({ $lte: new Date() }) },
    { $set: { status: 'working', availableAt: new Date(Date.now() + LEASE) }, $inc: { crashes: 1 } },
    { sort: { availableAt: 1 }, returnDocument: 'after' },
  );
  if (!job) return false;
  // While work goes on, keep telling the database it is not abandoned.
  const heartbeat = setInterval(() => {
    release(job, { availableAt: new Date(Date.now() + LEASE) }).catch(() => {});
  }, LEASE / 3);
  try {
    if (job.crashes > 5) throw new CheckError('BUSY');
    const test = await Test.findById(job.test);
    const submission = job.submission && (await Submission.findById(job.submission));
    if (test) await HANDLERS[job.type]({ test, submission, ask, signal });
    await release(job, { status: 'done' });
  } catch (err) {
    if (signal?.aborted) {
      await release(job, { status: 'waiting', availableAt: new Date(), $inc: { crashes: -1 } }); // server is stopping
    } else if (err instanceof CheckError) {
      await release(job, { status: 'failed', error: err.code });
    } else {
      console.error('Checking stopped unexpectedly, will try again:', err);
      await release(job, { status: 'waiting', availableAt: new Date(Date.now() + 5_000 * 2 ** job.crashes) });
    }
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
