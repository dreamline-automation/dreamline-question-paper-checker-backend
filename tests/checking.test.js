import { createCanvas } from '@napi-rs/canvas';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processNextJob } from '../src/jobs/checking.js';
import { processNextUpload } from '../src/jobs/pages.js';
import { Job } from '../src/models/Job.js';
import { Submission } from '../src/models/Submission.js';
import { Usage } from '../src/models/Usage.js';
import { User } from '../src/models/User.js';
import { createAsk } from '../src/services/ask.js';
import { costOf, currentMonth } from '../src/services/usage.js';
import { goodReply, kindOf, startFakeService } from './fakeService.js';
import { app, clearDb, env, login, ORIGIN, send, signup, startDb, stopDb } from './helpers.js';

let fake;
let ask;
let teacher;
let admin;
let url;
let photo;
const setup = { ...env, ANTHROPIC_API_KEY: 'test-key' };
const fast = { pause: 1, maxRetries: 0 };

beforeAll(async () => {
  await startDb();
  fake = await startFakeService();
  process.env.ANTHROPIC_BASE_URL = fake.url;
  const canvas = createCanvas(900, 1200);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 900, 1200);
  ctx.fillStyle = '#000';
  for (let y = 60; y < 1100; y += 50) for (let x = 40; x < 850; x += 30) ctx.fillRect(x, y, 6, 24);
  photo = await canvas.encode('jpeg', 90);
});
afterAll(async () => {
  fake.stop();
  await stopDb();
});

const upload = (kind, newStudent = '0') =>
  teacher.post(`${url}/uploads`).query({ kind, name: 'a.jpg', newStudent }).set('Origin', ORIGIN)
    .set('Content-Type', 'application/octet-stream').send(photo).expect(201);
const work = async (a = ask) => { while (await processNextJob(a)); };
const view = async (agent = teacher) => (await agent.get(url).expect(200)).body;
const post = (path, body) => send('post', `${url}${path}`, body, teacher);
const confirmKey = async (edit = (q) => q) => {
  const { paper } = await view();
  const label = new Map(paper.questions.map((q) => [q.id, q.label]));
  return send('put', `${url}/key`, {
    confirm: true,
    questions: paper.questions.map(edit),
    choices: paper.choices.map((c) => ({ ...c, options: c.options.map((o) => o.map((id) => label.get(id))) })),
  }, admin);
};
const confirmStudents = async () => {
  const groups = [];
  for (const p of (await view()).pages.filter((x) => x.kind === 'answers')) {
    if (!groups.length || p.startsStudent) groups.push([]);
    groups.at(-1).push(p.id);
  }
  return post('/students', { groups });
};
async function readyToCheck() {
  await post('/read-paper').expect(202);
  await work();
  await post('/use-key').expect(204);
  const { pages } = await view();
  await send('patch', `${url}/pages/${pages.filter((p) => p.kind === 'answers')[2].id}`, { startsStudent: true }, teacher).expect(200);
  expect((await confirmStudents()).status).toBe(200);
  fake.calls.length = 0;
}

beforeEach(async () => {
  await clearDb();
  fake.calls.length = 0;
  fake.state.script = goodReply;
  ask = createAsk(setup, fast);
  admin = request.agent(app);
  await signup({}, admin);
  await signup({ name: 'Teacher', email: 't@example.com' });
  await User.updateMany({}, { status: 'approved' });
  teacher = request.agent(app);
  await login('t@example.com', undefined, teacher).expect(200);
  const { body } = await send('post', '/api/tests', { className: '10', subject: 'Maths', testNumber: '1' }, teacher);
  url = `/api/tests/${body.test.id}`;
  await upload('paper');
  await upload('key');
  for (let i = 0; i < 4; i++) await upload('answers', i === 0 ? '1' : '0');
  while (await processNextUpload());
});

describe('question paper and key', () => {
  it('reads the paper and key together in one request, and trusts the key', async () => {
    await post('/read-paper').expect(202);
    await work();
    expect(fake.calls.map(kindOf)).toEqual(['paper']);
    const sent = fake.calls[0].messages[0].content;
    expect(sent.filter((b) => b.type === 'image')).toHaveLength(2); // one page of each
    expect(fake.calls.map((c) => c.model)).toEqual(['claude-haiku-5-5']); // the cheapest one
    const { paper } = await view();
    expect(paper).toMatchObject({ confirmed: true, printedTotal: 10, total: 9 });
    expect(paper.choices).toEqual([{ choose: 1, options: [['q3'], ['q4']] }]);
    expect(paper.questions.map((q) => q.issues.length)).toEqual([1, 0, 0, 0]);
    expect(paper.questions[0].issues[0]).toMatch(/does not show the marks.* 2 is used/);
    expect(paper.questions[1].answer).toBe('x = 2');
  });
  it('never answers a question that is missing in the key, and waits for the admin', async () => {
    fake.state.script = (body) => {
      const reply = goodReply(body);
      if (kindOf(body) === 'paper') Object.assign(reply.data.questions[1], { inKey: false, answer: 'my own answer', marking: 'my own steps' });
      return reply;
    };
    await post('/read-paper');
    await work();
    const { paper } = await view();
    expect(paper.confirmed).toBe(false);
    expect(paper.questions[1]).toMatchObject({ answer: '', marking: '' });
    expect(paper.questions[1].issues[0]).toMatch(/not in the answer key/);
    expect((await post('/use-key').expect(400)).body.message).toMatch(/Question 2 is not in the answer key/);
    expect((await post('/check').expect(409)).body.code).toBe('KEY_FIRST');
    expect((await confirmKey((q) => (q.id === 'q2' ? { ...q, answer: 'x = 5' } : q))).status).toBe(204);
    expect((await view()).paper.confirmed).toBe(true);
    expect(fake.calls).toHaveLength(1);
  });
  it('checking cannot start before the paper is read', async () => {
    expect((await post('/check').expect(409)).body.code).toBe('KEY_FIRST');
  });
  it('refuses missing marks, repeated numbers and wrong choices', async () => {
    await post('/read-paper');
    await work();
    expect((await confirmKey((q) => ({ ...q, maxMarks: null }))).status).toBe(400);
    expect((await confirmKey((q) => ({ ...q, label: 'same' }))).status).toBe(400);
    expect((await confirmKey((q) => ({ ...q, maxMarks: -1 }))).status).toBe(400);
  });
  it('is used as decided, and only the admin can change it', async () => {
    expect((await post('/use-key').expect(409)).body.code).toBe('NOT_READY');
    await post('/read-paper');
    await work();
    const { paper } = await view();
    expect((await send('put', `${url}/key`, { confirm: true, questions: paper.questions, choices: [] }, teacher)).body.code).toBe('ADMIN_ONLY');
    await post('/use-key', { questions: [] }).expect(204);
    const after = (await view()).paper;
    expect(after).toMatchObject({ confirmed: true, total: 9 });
    expect(after.questions).toEqual(paper.questions);
  });
  it('must be read again after the paper changes', async () => {
    await post('/read-paper');
    await work();
    await confirmKey();
    await upload('key');
    expect((await view()).paper).toMatchObject({ confirmed: false, questions: [] });
  });
});

describe('grouping pages', () => {
  it('is done by the staff and costs nothing', async () => {
    const pages = (await view()).pages.filter((p) => p.kind === 'answers');
    expect(pages.map((p) => p.startsStudent)).toEqual([true, false, false, false]);
    await send('patch', `${url}/pages/${pages[2].id}`, { startsStudent: true }, teacher).expect(200);
    expect((await confirmStudents()).body.students.map((s) => s.pages.length)).toEqual([2, 2]);
    await work();
    expect(fake.calls).toHaveLength(0);
    expect(await Usage.countDocuments()).toBe(0);
  });
});

describe('checking students', () => {
  it('checks everyone and adds the marks in code', async () => {
    await readyToCheck();
    await post('/check').expect(202);
    await work();
    const { students } = await view();
    expect(students.map((s) => s.score)).toEqual(Array(2).fill({ total: 3, maximum: 9, percentage: 33.33, hardToRead: 0 }));
    const { body } = await teacher.get(`${url}/students/${students[0].id}`).expect(200);
    expect(body.score.rows.map((r) => r.status)).toEqual(['counted', 'counted', 'counted', 'notNeeded']);
    expect(await Usage.countDocuments({ purpose: 'check answers' })).toBe(2);
    // Paying twice for finished work is not possible.
    await post('/check').expect(202);
    await work();
    expect(fake.calls).toHaveLength(2);
  });
  it('retries when busy, then stops without using another model', async () => {
    await readyToCheck();
    fake.state.script = () => ({ status: 529, error: 'overloaded_error' });
    await post('/check');
    await work();
    expect(fake.calls.map((c) => c.model)).toEqual(Array(4).fill('claude-haiku-5-5'));
    expect((await view()).students.map((s) => s.job.status)).toEqual(['failed', 'failed']);
    fake.state.script = goodReply;
    await post('/check').expect(202);
    await work();
    expect((await view()).students.every((s) => s.checked)).toBe(true);
  });
  it('handles an answer that breaks off, is cut short or has the wrong shape', async () => {
    await readyToCheck();
    const bad = [{ breakOff: true }, { stop: 'max_tokens', text: '{"answers": [' }, { data: { answers: [], unmatched: [] } }];
    fake.state.script = (body, n) => bad[n - 1] ?? goodReply(body);
    await post('/check');
    await work();
    expect((await view()).students.every((s) => s.checked)).toBe(true);
    expect(await Usage.countDocuments({ result: /unusable/ })).toBe(2); // these also cost money
  });
  it('splits a group that fails, keeps what worked, and tries only the rest again', async () => {
    await readyToCheck();
    const idsOf = (body) => body.messages[0].content.at(-1).text.match(/q\d+(?= \()/g).join();
    const failed = { stop: 'schema_enforcement_failed', text: '{"answers": [' };
    fake.state.script = (body) => (idsOf(body).includes('q2') ? failed : goodReply(body));
    await post('/check');
    await processNextJob(ask);
    expect(fake.calls.map(idsOf)).toEqual(['q1,q2,q3,q4', 'q1,q2', 'q1', 'q2', 'q2', 'q3,q4']);
    expect(new Set(fake.calls.map((c) => c.model))).toEqual(new Set(['claude-haiku-5-5']));
    // The beginning stays the same, so it is read at the low price.
    const beginning = (c) => JSON.stringify(c.messages[0].content.slice(0, -1));
    expect(new Set(fake.calls.map(beginning)).size).toBe(1);
    expect((await view()).students[0]).toMatchObject({ checked: false, checkedQuestions: 3, job: { status: 'failed' } });
    fake.state.script = goodReply;
    fake.calls.length = 0;
    await post('/check').expect(202);
    await work();
    expect(fake.calls.map(idsOf).sort()).toEqual(['q1,q2,q3,q4', 'q2']); // the first is the other student
    expect((await view()).students[0]).toMatchObject({ checked: true, score: { total: 3, maximum: 9 } });
  });
  it('stops splitting when nothing works, and keeps the cost low', async () => {
    await readyToCheck();
    fake.state.script = () => ({ stop: 'schema_enforcement_failed', text: '' });
    await post('/check');
    await processNextJob(ask);
    expect(fake.calls).toHaveLength(11); // 4 questions: 1 + 2 + 4 × 2
    expect((await view()).students[0]).toMatchObject({ checked: false, job: { status: 'failed' } });
  });
  it('students checked together do not each pay for the question paper', async () => {
    await readyToCheck();
    let running = 0;
    let most = 0;
    fake.state.script = async (body) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 300));
      running--;
      return goodReply(body);
    };
    await post('/check');
    await Promise.all([processNextJob(ask), processNextJob(ask)]);
    expect(fake.calls).toHaveLength(2);
    expect(most).toBe(1);
    expect((await view()).students.every((s) => s.checked)).toBe(true);
  });
  it('Try Again continues from where it stopped', async () => {
    fake.state.script = (body) => {
      const reply = goodReply(body);
      if (kindOf(body) === 'paper') {
        reply.data.choices = [];
        reply.data.questions = Array.from({ length: 12 }, (_, i) => ({ ...reply.data.questions[0], label: `${i + 1}` }));
      }
      return reply;
    };
    await readyToCheck();
    fake.state.script = (body, n) => (n === 1 ? goodReply(body) : { status: 529, error: 'overloaded_error' });
    await post('/check');
    await processNextJob(ask);
    let [first] = (await view()).students;
    expect(first).toMatchObject({ checkedQuestions: 8, allQuestions: 12, checked: false, job: { status: 'failed' } });
    expect(first.job.message).toMatch(/Try Again/);
    fake.state.script = goodReply;
    fake.calls.length = 0;
    await post('/check').expect(202);
    await work();
    [first] = (await view()).students;
    expect(first.checked).toBe(true);
    expect(fake.calls).toHaveLength(3); // 1 for the rest of student 1, 2 for student 2
  });
  it.each([
    [401, 'authentication_error', /key is wrong/],
    [402, 'billing_error', /no credit/],
  ])('does not retry error %i and explains it only to the admin', async (status, error, message) => {
    await readyToCheck();
    fake.state.script = () => ({ status, error });
    await post('/check');
    await processNextJob(createAsk(setup, { pause: 1, maxRetries: 3 }));
    expect(fake.calls).toHaveLength(1);
    expect((await view()).students[0].job.message).toMatch(/tell the admin/);
    expect((await view(admin)).students[0].job.message).toMatch(message);
    expect((await admin.get('/api/admin/usage').expect(200)).body.problems[0].message).toMatch(message);
    await teacher.get('/api/admin/usage').expect(403);
  });
  it('knows the price of the marking model, also for long requests', () => {
    const tokens = (cache_read_input_tokens) => ({ input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens, output_tokens: 10_000 });
    expect(costOf('claude-haiku-5-5', tokens(100_000))).toBeCloseTo(0.006, 6);
    expect(costOf('claude-haiku-5-5', tokens(200_000))).toBeCloseTo(0.035, 6);
  });
  it('stops at the monthly limit', async () => {
    await readyToCheck();
    await Usage.create({ month: currentMonth(), purpose: 'x', model: 'x', costUsd: 25 });
    await post('/check');
    await work();
    expect(fake.calls).toHaveLength(0);
    expect((await view(admin)).students[0].job.message).toMatch(/monthly limit/);
  });
  it('works without a key, with a clear message', async () => {
    await post('/read-paper').expect(202);
    await work(createAsk(env, fast));
    expect((await view(admin)).paper.job.message).toMatch(/key is missing/);
  });
  it('checks again only the question that the teacher changed', async () => {
    await readyToCheck();
    await post('/check');
    await work();
    fake.calls.length = 0;
    expect((await confirmKey((q) => (q.id === 'q2' ? { ...q, maxMarks: 5 } : q))).status).toBe(204);
    expect((await view()).students[0]).toMatchObject({ checked: false, checkedQuestions: 3 });
    await post('/check');
    await work();
    expect(fake.calls[0].messages[0].content.at(-1).text).toMatch(/now: q2 \(question 2, maximum 5\)\.$/);
  });
  it('keeps finished students when another group changes', async () => {
    await readyToCheck();
    await post('/check');
    await work();
    const pages = (await view()).pages.filter((p) => p.kind === 'answers');
    await send('patch', `${url}/pages/${pages[3].id}`, { startsStudent: true }, teacher).expect(200);
    expect((await confirmStudents()).status).toBe(200);
    expect((await view()).students.map((s) => [s.number, s.checked])).toEqual([[1, true], [2, false], [3, false]]);
  });
  it('does not allow page changes during checking', async () => {
    await readyToCheck();
    await post('/check');
    const [p] = (await view()).pages.filter((x) => x.kind === 'answers');
    expect((await send('delete', `${url}/pages/${p.id}`, undefined, teacher).expect(409)).body.code).toBe('READING');
  });
  it('goes back to waiting when the server is stopped', async () => {
    await readyToCheck();
    await post('/check');
    const stop = new AbortController();
    fake.state.script = () => new Promise(() => { stop.abort(); });
    await processNextJob(ask, stop.signal);
    expect((await Job.find({ type: 'checkStudent' })).map((j) => j.status)).toEqual(['waiting', 'waiting']);
    expect(await Submission.countDocuments({ 'answers.0': { $exists: true } }).setOptions({ sanitizeFilter: false })).toBe(0);
  });
  it('never sends the key to the screen or names the service', async () => {
    await readyToCheck();
    fake.state.script = () => ({ status: 401, error: 'authentication_error' });
    await post('/check');
    await work();
    const everything = JSON.stringify([await view(), await view(admin), (await admin.get('/api/admin/usage')).body]);
    expect(everything).not.toMatch(/test-key|claude|anthropic|\bAI\b/i);
  });
});
