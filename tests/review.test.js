import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Result } from '../src/models/Result.js';
import { Submission } from '../src/models/Submission.js';
import { Test } from '../src/models/Test.js';
import { User } from '../src/models/User.js';
import { createReport } from '../src/services/report.js';
import { app, clearDb, login, send, signup, startDb, stopDb } from './helpers.js';

let admin;
let teacher;
let test;
const details = { name: 'Aarav Sharma', rollNo: '', className: '10', subject: 'Maths', testNumber: '1' };
const attempt = (marks, over = {}) => ({
  page: 1, position: 1, crossedOut: false, readable: 'yes', work: 'x = 1', steps: [{ step: 'Answer', outOf: 4, marks, reason: 'ok' }],
  mistake: 'sign', correctMethod: 'x = 2', feedback: 'good', reviewReason: null, ...over,
});
const makeStudent = (number, answers, over = {}) => Submission.create({
  test: test._id, number, pagesKey: `k${number}${Math.random()}`, pages: [], details: { name: 'Aarav Sharma' }, answers, ...over,
});
const full = () => [
  { questionId: 'q1', topic: 'Algebra', attempts: [attempt(2), attempt(4, { position: 2 })] },
  { questionId: 'q2', topic: 'Circles', attempts: [attempt(0, { position: 3, readable: 'no', steps: [] })] },
  { questionId: 'q3', topic: 'Circles', attempts: [attempt(3, { position: 4 })] },
  { questionId: 'q4', topic: 'Circles', attempts: [attempt(4, { position: 5 })] },
];
const path = (s, rest = '') => `/api/tests/${test.id}/students/${s.id}${rest}`;
const change = (s, q, body, agent = admin) => send('patch', path(s, `/questions/${q}`), body, agent);
const saveDetails = (s, over = {}) => send('put', path(s, '/details'), { ...details, ...over }, teacher);
const approve = (s) => send('post', path(s, '/approve'), {}, teacher);
async function finish(s, over) {
  await change(s, 'q2', { marks: 1.5 }).expect(200);
  await saveDetails(s, over).expect(200);
  return approve(s);
}

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  admin = request.agent(app);
  await signup({}, admin).expect(201);
  await signup({ name: 'Teacher', email: 't@example.com' });
  await User.updateOne({ email: 't@example.com' }, { status: 'approved' });
  teacher = request.agent(app);
  await login('t@example.com', undefined, teacher).expect(200);
  const owner = (await User.findOne({ email: 't@example.com' }))._id;
  const questions = ['q1', 'q2', 'q3', 'q4'].map((id, i) => ({ id, label: `${i + 1}`, text: 'Q', maxMarks: 4, answer: 'A', marking: '' }));
  test = await Test.create({
    owner, className: '10', subject: 'Maths', testNumber: '1', keyConfirmed: true, studentsConfirmed: true,
    key: { questions, choices: [{ choose: 1, options: [['q3'], ['q4']] }] },
  });
});

describe('review', () => {
  it('counts the first answer until the admin chooses another', async () => {
    const s = await makeStudent(1, full());
    let { score } = (await teacher.get(path(s)).expect(200)).body;
    expect(score.rows.map((r) => r.marks)).toEqual([2, 0, 3, 0]);
    expect(score.hardToRead).toBe(1);
    ({ score } = (await change(s, 'q1', { picked: 1 }).expect(200)).body);
    expect(score.rows[0]).toMatchObject({ marks: 4, picked: 1 });
    ({ score } = (await change(s, 'q4', { preferred: true }).expect(200)).body);
    expect(score.rows.slice(2).map((r) => [r.status, r.marks])).toEqual([['extra', 0], ['counted', 4]]);
    ({ score } = (await change(s, 'q3', { preferred: true }).expect(200)).body);
    expect(score.rows.slice(2).map((r) => r.status)).toEqual(['counted', 'extra']);
  });

  it('keeps marks inside the limit and never overwrites the first checking', async () => {
    const s = await makeStudent(1, full());
    for (const marks of [4.25, -1, 1.1, '3', null, 1e9]) expect((await change(s, 'q1', { marks })).status).toBe(400);
    const { score } = (await change(s, 'q1', { marks: 3.25, feedback: 'Better' }).expect(200)).body;
    expect(score.rows[0]).toMatchObject({ marks: 3.25, feedback: 'Better', mistake: 'sign', changed: true });
    expect((await Submission.findById(s._id)).answers[0].attempts[0].steps[0].marks).toBe(2);
    expect((await change(s, 'q9', {})).status).toBe(404);
    expect((await change(s, 'q1', { picked: 7 })).status).toBe(400);
  });

  it('needs no decision about marks, and lets only the admin change them', async () => {
    const s = await makeStudent(1, full());
    for (const body of [{}, { marks: 4 }, { picked: 1 }, { preferred: true }]) expect((await change(s, 'q1', body, teacher)).body.code).toBe('ADMIN_ONLY');
    await saveDetails(s).expect(200);
    expect((await approve(s)).body).toMatchObject({ approved: true, score: { total: 5, maximum: 12 } });
  });

  it('approves only a fully checked paper with details, and a change removes the approval', async () => {
    const s = await makeStudent(1, full());
    expect((await approve(s)).body.code).toBe('DETAILS');
    for (const name of ['', '   ', 'x'.repeat(81)]) expect((await saveDetails(s, { name })).status).toBe(400);
    await saveDetails(s).expect(200);
    const half = await makeStudent(2, full().slice(0, 2));
    await saveDetails(half, { rollNo: '2' }).expect(200);
    expect((await approve(half)).body.code).toBe('NOT_CHECKED');
    const done = (await finish(s)).body;
    expect(done).toMatchObject({ approved: true, score: { total: 6.5, maximum: 12, percentage: 54.17 } });
    expect((await change(s, 'q1', { marks: 4 })).body.approved).toBe(false);
    expect((await approve(s)).body.resultId).toBe(done.resultId);
    expect(await Result.find()).toMatchObject([{ total: 8.5 }]);
  });

  it('two students cannot share a name and roll number', async () => {
    const [a, b] = [await makeStudent(1, full()), await makeStudent(2, full())];
    expect((await finish(a)).status).toBe(200);
    expect((await finish(b, { name: ' aarav  SHARMA' })).body.code).toBe('SAME_STUDENT');
    expect((await finish(b, { rollNo: '7' })).status).toBe(200);
    expect(await Result.countDocuments()).toBe(2);
  });

  it('the same student uploaded again replaces the old result', async () => {
    const a = await makeStudent(1, full());
    const first = (await finish(a)).body.resultId;
    await Submission.deleteOne({ _id: a._id });
    expect((await finish(await makeStudent(1, full()))).body.resultId).toBe(first);
    expect(await Result.countDocuments()).toBe(1);
  });

  it('is private to the teacher and the admin', async () => {
    const s = await makeStudent(1, full());
    const { resultId } = (await finish(s)).body;
    await signup({ name: 'Other', email: 'o@example.com' });
    await User.updateOne({ email: 'o@example.com' }, { status: 'approved' });
    const other = request.agent(app);
    await login('o@example.com', undefined, other).expect(200);
    expect((await other.get(path(s))).status).toBe(404);
    expect((await change(s, 'q1', { marks: 4 }, other)).status).toBe(404);
    expect((await send('post', `/api/tests/${test.id}/use-key`, {}, other)).status).toBe(404);
    expect((await other.get(`/api/results/${resultId}/report`)).status).toBe(404);
    expect((await send('delete', `/api/results/${resultId}`, undefined, other)).status).toBe(404);
    expect((await other.get('/api/results')).body.results).toEqual([]);
    expect((await request(app).get(`/api/results/${resultId}/report`)).status).toBe(401);
    expect((await admin.get('/api/results')).body.results).toHaveLength(1);
  });
});

describe('results', () => {
  it('searches by name, class, subject and test number, treating input as plain text', async () => {
    await finish(await makeStudent(1, full()));
    await finish(await makeStudent(2, full()), { name: 'दिया (A)', className: '9' });
    const names = async (q) => (await teacher.get('/api/results').query(q).expect(200)).body.results.map((r) => r.name);
    expect(await names({})).toEqual(['दिया (A)', 'Aarav Sharma']);
    expect(await names({ name: 'aarav' })).toEqual(['Aarav Sharma']);
    expect(await names({ name: 'दिया (' })).toEqual(['दिया (A)']);
    expect(await names({ className: '1' })).toEqual([]);
    expect(await names({ subject: 'math', testNumber: '1', className: '10' })).toEqual(['Aarav Sharma']);
    expect(await names({ name: '.*' })).toEqual([]);
    expect([400, 200]).toContain((await teacher.get('/api/results?name[$ne]=x')).status);
    expect((await teacher.get('/api/results?name=a&name=b')).status).toBe(400);
  });

  it('sends the report as a private PDF and can be deleted', async () => {
    const { resultId } = (await finish(await makeStudent(1, full()), { name: 'दिया "x"/..' })).body;
    const res = await teacher.get(`/api/results/${resultId}/report`).buffer().expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename=/);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res.body.toString('latin1')).not.toMatch(/claude|anthropic/i);
    await send('delete', `/api/results/${resultId}`, undefined, teacher).expect(204);
    expect((await teacher.get(`/api/results/${resultId}/report`)).status).toBe(404);
  });

  it('makes a long report quickly', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ label: `${i}`, maxMarks: 5, marks: 1, status: 'counted', mistake: 'ग़लत '.repeat(600), correctMethod: 'x²'.repeat(1500), feedback: 'ok' }));
    const from = Date.now();
    createReport({ ...details, approvedAt: new Date(), total: 1, maximum: 5, percentage: 20, topics: [], rows });
    expect(Date.now() - from).toBeLessThan(8000);
  });
});
