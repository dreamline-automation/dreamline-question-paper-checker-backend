import { z } from 'zod';
import { validate } from '../middleware/security.js';
import { AuditLog } from '../models/AuditLog.js';
import { Result } from '../models/Result.js';
import { Submission } from '../models/Submission.js';
import { AppError } from '../services/errors.js';
import { scoreSheet, sortAttempts, topicsToImprove } from '../services/score.js';
import { refuseWhileReading } from './checking.js';

const note = z.string().trim().max(3000, 'This text is too long.');
const changeSchema = z.object({
  picked: z.number().int().min(0).max(50).optional(),
  marks: z.number('Enter the marks.').min(0, 'Marks cannot be less than 0.').multipleOf(0.25, 'Use steps of 0.25 marks.').optional(),
  preferred: z.literal(true).optional(),
  mistake: note.optional(),
  correctMethod: note.optional(),
  feedback: note.optional(),
});
const field = (label, max) => z.string(`Enter the ${label}.`).trim().min(1, `Enter the ${label}.`).max(max, `The ${label} is too long.`);
const detailsSchema = z.object({
  name: field('student name', 80),
  rollNo: z.string().trim().max(30, 'The roll number is too long.').default(''),
  className: field('class', 30),
  subject: field('subject', 60),
  testNumber: field('test number', 30),
});

const plain = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// Details confirmed by the teacher, or a first suggestion from the answer sheet and the test.
function detailsOf(student, test) {
  if (student.confirmedDetails) return { ...student.confirmedDetails, confirmed: true };
  const read = student.details ?? {};
  const pick = (name) => read[name] || test[name];
  return { name: read.name ?? '', rollNo: '', className: pick('className'), subject: pick('subject'), testNumber: pick('testNumber'), confirmed: false };
}

export async function reviewView(test, doc) {
  const student = doc.toObject();
  const key = test.key.toObject();
  const questions = new Map(key.questions.map((q) => [q.id, q]));
  const inChoice = new Set(key.choices.flatMap((c) => c.options.flat()));
  const score = scoreSheet(key, student.answers, student.reviews);
  const result = await Result.findOne({ submission: doc._id });
  return {
    test: test.toPublic(),
    student: { ...doc.toPublic(), details: detailsOf(student, test) },
    unmatched: student.unmatched,
    approved: Boolean(student.approvedAt),
    resultId: result?.id ?? null,
    score: {
      ...score,
      rows: score.rows.map((r) => ({
        ...r, text: questions.get(r.questionId).text, answer: questions.get(r.questionId).answer, inChoice: inChoice.has(r.questionId),
      })),
    },
  };
}

export function addReviewRoutes(router) {
  const load = async (req) => {
    const id = validate(z.string().regex(/^[a-f0-9]{24}$/, 'Not found.'), req.params.studentId);
    const student = await Submission.findOne({ _id: id, test: req.test._id });
    if (!student || !req.test.key) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    return student;
  };
  const save = async (student) => {
    try {
      await student.save();
    } catch (err) {
      if (err.name === 'VersionError') throw new AppError(409, 'CHANGED', 'This was changed in another window. Please try again.');
      throw err;
    }
  };

  router.get('/:id/students/:studentId', async (req, res) => res.json(await reviewView(req.test, await load(req))));

  // Change one question. Sending nothing means "I looked at it and it is correct".
  router.patch('/:id/students/:studentId/questions/:questionId', async (req, res) => {
    const input = validate(changeSchema, req.body);
    const student = await load(req);
    await refuseWhileReading(req.test, 'answers');
    const question = req.test.key.questions.find((q) => q.id === req.params.questionId);
    const answer = student.answers.find((a) => a.questionId === question?.id);
    if (!question || !answer) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    if (input.marks > question.maxMarks) throw new AppError(400, 'TOO_HIGH', `Question ${question.label} has only ${question.maxMarks} marks.`);
    if (input.picked !== undefined && !sortAttempts(answer.toObject().attempts)[input.picked]) throw new AppError(400, 'NO_ATTEMPT', 'Please choose one of the answers.');

    let review = student.reviews.find((r) => r.questionId === question.id);
    if (!review) {
      student.reviews.push({ questionId: question.id });
      review = student.reviews.at(-1);
    }
    // Another answer was chosen, so changes made for the old answer no longer fit.
    if (input.picked !== undefined) Object.assign(review, { marks: null, mistake: null, correctMethod: null, feedback: null });
    if (input.preferred) {
      const group = req.test.key.choices.find((c) => c.options.flat().includes(question.id));
      const own = group?.options.find((o) => o.includes(question.id)) ?? [];
      for (const r of student.reviews) if (group?.options.flat().includes(r.questionId) && !own.includes(r.questionId)) r.preferred = false;
    }
    Object.assign(review, input);
    const row = scoreSheet(req.test.key.toObject(), student.toObject().answers, student.toObject().reviews).rows.find((r) => r.questionId === question.id);
    if (row.marks === null && input.picked === undefined) throw new AppError(400, 'MARKS_NEEDED', 'This answer could not be read. Please enter the marks.');
    review.reviewed = row.marks !== null;
    student.approvedAt = null;
    await save(student);
    res.json(await reviewView(req.test, student));
  });

  router.put('/:id/students/:studentId/details', async (req, res) => {
    const input = validate(detailsSchema, req.body);
    const student = await load(req);
    student.confirmedDetails = input;
    student.approvedAt = null;
    await save(student);
    res.json(await reviewView(req.test, student));
  });

  router.post('/:id/students/:studentId/approve', async (req, res) => {
    const student = await load(req);
    if (!req.test.keyConfirmed || !req.test.studentsConfirmed) throw new AppError(409, 'NOT_READY', 'Something in this test was changed. Please confirm it and check again.');
    await refuseWhileReading(req.test, 'answers');
    const details = student.toObject().confirmedDetails;
    if (!details) throw new AppError(400, 'DETAILS', 'Please check and save the student details first.');
    const { answers, reviews } = student.toObject();
    const score = scoreSheet(req.test.key.toObject(), answers, reviews);
    if (score.needsReview) throw new AppError(400, 'REVIEW_FIRST', 'Please go through the questions marked in yellow first.');

    const studentKey = JSON.stringify(['className', 'subject', 'testNumber', 'name', 'rollNo'].map((f) => plain(details[f])));
    const other = await Result.findOne({ owner: req.test.owner, studentKey });
    if (other && !other.submission.equals(student._id)) {
      if (await Submission.exists({ _id: other.submission })) {
        throw new AppError(409, 'SAME_STUDENT', 'Another student in this test has the same name and roll number. Please add a different roll number.');
      }
      // The same student was grouped or uploaded again: the new result takes the place of the old one.
      await Result.deleteOne({ submission: student._id });
      await Result.updateOne({ _id: other._id }, { submission: student._id });
    }
    const approvedAt = new Date();
    let result;
    try {
      result = await Result.findOneAndUpdate(
        { submission: student._id },
        {
          ...details,
          owner: req.test.owner,
          test: req.test._id,
          studentKey,
          total: score.total,
          maximum: score.maximum,
          percentage: score.percentage,
          topics: topicsToImprove(score.rows),
          rows: score.rows.map(({ label, maxMarks, marks, status, mistake, correctMethod, feedback }) => ({ label, maxMarks, marks, status, mistake, correctMethod, feedback })),
          approvedBy: req.user._id,
          approvedAt,
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
      );
    } catch (err) {
      if (err.code === 11000) throw new AppError(409, 'SAME_STUDENT', 'Another student in this test has the same name and roll number. Please add a different roll number.');
      throw err;
    }
    student.approvedAt = approvedAt;
    await save(student);
    await AuditLog.create({ actor: req.user._id, action: 'result.approved', target: result._id });
    res.json(await reviewView(req.test, student));
  });
}
