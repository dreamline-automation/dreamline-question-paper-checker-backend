import mongoose from 'mongoose';
import { z } from 'zod';
import { ACTIVE, startJob } from '../jobs/checking.js';
import { validate } from '../middleware/security.js';
import { Job } from '../models/Job.js';
import { Page } from '../models/Page.js';
import { Submission } from '../models/Submission.js';
import { Test } from '../models/Test.js';
import { Upload } from '../models/Upload.js';
import { errorMessage } from '../services/checkErrors.js';
import { AppError } from '../services/errors.js';
import { maximumMarks, scoreSheet } from '../services/score.js';

const { trusted } = mongoose;

const line = (max) => z.string().trim().max(max, 'This text is too long.');
const keySchema = z.object({
  confirm: z.boolean(),
  questions: z.array(z.object({
    id: z.string().regex(/^q\d{1,4}$/).nullish(),
    label: line(30).min(1, 'Every question needs a number.'),
    text: line(5000),
    maxMarks: z.number('Enter the marks for every question.').positive('Marks must be more than 0.').max(200, 'Marks are too high.').nullable(),
    answer: line(5000),
    marking: line(3000),
    issues: z.array(line(2000)).max(10).default([]),
  })).min(1, 'Add at least one question.').max(300),
  choices: z.array(z.object({
    choose: z.number().int().min(1, 'Enter how many must be answered.'),
    options: z.array(z.array(line(30)).min(1)).min(2, 'A choice needs at least two options.'),
  })).max(60),
});

function cleanKey(input) {
  let last = Math.max(0, ...input.questions.map((q) => Number(q.id?.slice(1) ?? 0)));
  const questions = input.questions.map((q) => ({ ...q, id: q.id ?? `q${++last}` }));
  const idOf = new Map(questions.map((q) => [q.label, q.id]));
  if (idOf.size !== questions.length || new Set(idOf.values()).size !== questions.length) {
    throw new AppError(400, 'SAME_LABEL', 'Two questions have the same number. Please change one.');
  }
  const used = new Set();
  const choices = input.choices.map((c) => {
    if (c.choose >= c.options.length) throw new AppError(400, 'BAD_CHOICE', 'In a choice, fewer questions must be answered than are offered.');
    const options = c.options.map((o) => o.map((label) => {
      const id = idOf.get(label);
      if (!id) throw new AppError(400, 'BAD_CHOICE', `The choice uses question ${label}, which is not in the list.`);
      if (used.has(id)) throw new AppError(400, 'BAD_CHOICE', `Question ${label} is used twice in the choices.`);
      used.add(id);
      return id;
    }));
    return { choose: c.choose, options };
  });
  return { questions, choices };
}

export const jobView = (job, user) =>
  job ? { status: job.status, message: job.status === 'failed' ? errorMessage(job.error, user) : undefined } : null;

// Pages must not change while they are being read.
export async function refuseWhileReading(test, kind) {
  const types = kind === 'answers' ? ['readSheets', 'checkStudent'] : ['readPaper', 'checkStudent'];
  if (await Job.exists({ test: test._id, type: trusted({ $in: types }), status: trusted({ $in: ACTIVE }) })) {
    throw new AppError(409, 'READING', 'These pages are being read right now. Please wait until it is finished.');
  }
}

export async function checkingView(test, user) {
  const [jobs, students] = await Promise.all([Job.find({ test: test._id }), Submission.find({ test: test._id }).sort({ number: 1 })]);
  const jobFor = (type, id) => jobs.find((j) => j.type === type && (!id || j.submission?.equals(id)));
  const paper = test.paper?.ready ? test.paper : null;
  return {
    paper: {
      job: jobView(jobFor('readPaper'), user),
      confirmed: test.keyConfirmed,
      printedTotal: paper?.printedTotal ?? null,
      questions: paper?.questions ?? [],
      choices: paper?.choices ?? [],
      total: paper ? maximumMarks(paper.questions, paper.choices) : 0,
    },
    sheets: { job: jobView(jobFor('readSheets'), user) },
    students: test.studentsConfirmed ? students.map((s) => studentView(s, test, jobFor('checkStudent', s._id), user)) : [],
  };
}

function studentView(s, test, job, user) {
  const all = test.key?.questions.length ?? 0;
  const checked = all > 0 && s.answers.length >= all;
  const view = { ...s.toPublic(), checkedQuestions: s.answers.length, allQuestions: all, checked, job: jobView(job, user) };
  if (checked && test.keyConfirmed) {
    const { total, maximum, percentage, needsReview } = scoreSheet(test.key.toObject(), s.toObject().answers);
    view.score = { total, maximum, percentage, needsReview };
  }
  return view;
}

export function addCheckingRoutes(router) {
  const noUploadsRunning = async (test) => {
    if (await Upload.exists({ test: test._id, status: trusted({ $in: ACTIVE }) })) {
      throw new AppError(409, 'STILL_WORKING', 'Some pages are still getting ready. Please wait.');
    }
  };

  // Start (or continue) reading the question paper and answer key.
  router.post('/:id/read-paper', async (req, res) => {
    await noUploadsRunning(req.test);
    for (const [kind, label] of [['paper', 'question paper'], ['key', 'answer key']]) {
      if (!(await Page.exists({ test: req.test._id, kind }))) throw new AppError(400, 'MISSING', `Please upload the ${label} first.`);
    }
    if (!req.test.paper?.ready) await startJob('readPaper', req.test);
    res.status(202).end();
  });

  // Save the teacher's changes, or confirm the key.
  router.put('/:id/key', async (req, res) => {
    const input = validate(keySchema, req.body);
    if (!req.test.paper?.ready) throw new AppError(409, 'NOT_READY', 'The question paper has not been read yet.');
    await refuseWhileReading(req.test, 'paper');
    const { questions, choices } = cleanKey(input);
    const draft = { 'paper.questions': questions, 'paper.choices': choices };
    if (!input.confirm) {
      await Test.updateOne({ _id: req.test._id }, { ...draft, keyConfirmed: false });
      return res.status(204).end();
    }

    for (const q of questions) {
      if (!q.maxMarks) throw new AppError(400, 'NO_MARKS', `Enter the marks for question ${q.label}.`);
      if (!q.answer) throw new AppError(400, 'NO_ANSWER', `Enter the correct answer for question ${q.label}.`);
    }
    const strip = ({ id, label, text, maxMarks, answer, marking }) => ({ id, label, text, maxMarks, answer, marking });
    const key = { questions: questions.map(strip), choices };
    const same = new Map((req.test.key?.toObject().questions ?? []).map((q) => [q.id, JSON.stringify(strip(q))]));
    const unchanged = key.questions.filter((q) => same.get(q.id) === JSON.stringify(q)).map((q) => q.id);
    // Only questions that changed must be checked again.
    await Submission.updateMany({ test: req.test._id }, { $pull: { answers: { questionId: { $nin: unchanged } } } });
    await Test.updateOne({ _id: req.test._id }, { ...draft, key, keyConfirmed: true });
    res.status(204).end();
  });

  // Start (or continue) suggesting which pages belong to which student.
  router.post('/:id/read-sheets', async (req, res) => {
    await noUploadsRunning(req.test);
    if (await Page.exists({ test: req.test._id, kind: 'answers', readAt: null })) await startJob('readSheets', req.test);
    res.status(202).end();
  });

  // Start (or continue) checking every student who is not finished.
  router.post('/:id/check', async (req, res) => {
    if (!req.test.keyConfirmed) throw new AppError(409, 'KEY_FIRST', 'Please confirm the answers and marks first.');
    if (!req.test.studentsConfirmed) throw new AppError(409, 'STUDENTS_FIRST', 'Please confirm the students first.');
    const students = await Submission.find({ test: req.test._id }).sort({ number: 1 });
    for (const s of students) if (s.answers.length < req.test.key.questions.length) await startJob('checkStudent', req.test, s);
    res.status(202).end();
  });

  router.get('/:id/students/:studentId', async (req, res) => {
    const id = validate(z.string().regex(/^[a-f0-9]{24}$/, 'Not found.'), req.params.studentId);
    const student = await Submission.findOne({ _id: id, test: req.test._id });
    if (!student || !req.test.key) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    const key = req.test.key.toObject();
    const { answers, unmatched } = student.toObject();
    const questions = new Map(key.questions.map((q) => [q.id, q]));
    const topics = new Map(answers.map((a) => [a.questionId, a.topic]));
    const score = scoreSheet(key, answers);
    res.json({
      test: req.test.toPublic(),
      student: student.toPublic(),
      unmatched,
      score: {
        ...score,
        rows: score.rows.map((r) => ({
          ...r, text: questions.get(r.questionId).text, answer: questions.get(r.questionId).answer, topic: topics.get(r.questionId),
        })),
      },
    });
  });
}
