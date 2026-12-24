// Attacks on the app. Each test tries something a bad person could try.
import { createCanvas } from '@napi-rs/canvas';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { deleteOldFiles } from '../src/jobs/cleanup.js';
import { processNextUpload } from '../src/jobs/pages.js';
import { Attempt } from '../src/models/Attempt.js';
import { Session } from '../src/models/Session.js';
import { Test } from '../src/models/Test.js';
import { Upload } from '../src/models/Upload.js';
import { User } from '../src/models/User.js';
import { makeReport } from '../src/services/reportFile.js';
import { app, clearDb, env, login, ORIGIN, PASSWORD, send, signup, startDb, stopDb } from './helpers.js';

const { ObjectId } = mongoose.Types;
const proxied = createApp({ ...env, TRUST_PROXY: 1 }); // as on the live server
let admin;
let teacher;
const teacherId = async () => (await User.findOne({ email: 't@example.com' })).id;
const newTest = async (agent = teacher) =>
  (await send('post', '/api/tests', { className: '10', subject: 'Maths', testNumber: '1' }, agent).expect(201)).body.test.id;
const upload = (id, body, agent = teacher, on = '/uploads') =>
  agent.post(`/api/tests/${id}${on}`).query({ kind: 'answers', name: 'a' }).set('Origin', ORIGIN).set('Content-Type', 'application/octet-stream').send(body);

const app404 = () => request(app).get('/api/nothing');

beforeAll(async () => {
  await startDb();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  admin = request.agent(app);
  await signup({}, admin).expect(201);
  await signup({ name: 'Teacher', email: 't@example.com' }).expect(201);
  await User.updateMany({}, { status: 'approved' });
  teacher = request.agent(app);
  await login('t@example.com', undefined, teacher).expect(200);
});

describe('attacks on login', () => {
  it('one attacker cannot lock the owner out', async () => {
    const from = (ip) => (password) => request(proxied).post('/api/auth/login').set('Origin', ORIGIN).set('X-Forwarded-For', ip).send({ email: 'admin@example.com', password });
    for (let i = 0; i < 60; i++) await from('203.0.113.5')('wrong-password');
    expect((await from('203.0.113.5')(PASSWORD)).status).toBe(429);
    expect((await from('198.51.100.7')(PASSWORD)).status).toBe(200);
  });

  it('changing the IPv6 address does not give more guesses', async () => {
    const statuses = [];
    for (let i = 1; i <= 12; i++) {
      const res = await request(proxied).post('/api/auth/signup').set('Origin', ORIGIN).set('X-Forwarded-For', `2001:db8:1:1::${i}`)
        .send({ name: 'Someone', email: `x${i}@example.com`, password: PASSWORD, code: 'wrong' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(403));
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('a stolen password can be changed, which logs the thief out', async () => {
    const thief = request.agent(app);
    await login('t@example.com', PASSWORD, thief).expect(200);
    const change = (current, password) => send('post', '/api/auth/password', { current, password }, teacher);
    expect((await change('wrong-password', 'new-password-22')).status).toBe(400);
    expect((await change(PASSWORD, 'short')).status).toBe(400);
    await change(PASSWORD, 'new-password-22').expect(200);
    await thief.get('/api/auth/me').expect(401);
    await teacher.get('/api/auth/me').expect(200);
    await login('t@example.com', PASSWORD).expect(401);
    await login('t@example.com', 'new-password-22').expect(200);
  });

  it('a borrowed phone cannot be used to guess the password', async () => {
    const guess = () => send('post', '/api/auth/password', { current: 'wrong-password', password: 'new-password-22' }, teacher);
    for (let i = 0; i < 5; i++) expect((await guess()).status).toBe(400);
    expect((await guess()).status).toBe(429);
  });

  it('a new password from the admin works once and must be changed', async () => {
    const path = `/api/admin/teachers/${await teacherId()}/password`;
    expect((await send('post', path, undefined, teacher)).status).toBe(403);
    const { password } = (await send('post', path, undefined, admin).expect(200)).body;
    expect(password.length).toBeGreaterThanOrEqual(12);
    await teacher.get('/api/auth/me').expect(401);
    await login('t@example.com', PASSWORD).expect(401);
    const { body } = await login('t@example.com', password, teacher).expect(200);
    expect(body.user.mustChangePassword).toBe(true);
    expect((await teacher.get('/api/tests')).body.code).toBe('NEW_PASSWORD');
    expect((await send('post', '/api/auth/password', { current: password, password }, teacher)).status).toBe(400);
    await send('post', '/api/auth/password', { current: password, password: 'my-own-password' }, teacher).expect(200);
    await teacher.get('/api/tests').expect(200);
    const adminId = (await User.findOne({ role: 'admin' })).id;
    expect((await send('post', `/api/admin/teachers/${adminId}/password`, undefined, admin)).status).toBe(404);
  });

  it('made-up and changed cookies do not work', async () => {
    const { tokenHash } = await Session.findOne();
    for (const c of ['x', tokenHash, 'j:{"$ne":null}', '%E0%A4%A', 'a'.repeat(5000)]) {
      expect((await request(app).get('/api/auth/me').set('Cookie', `session=${c}`)).status).toBe(401);
    }
  });
});

describe('attacks on the addresses', () => {
  const X = '0123456789abcdef01234567';
  const routes = [
    ['get', '/api/auth/me'], ['post', '/api/auth/logout'], ['post', '/api/auth/password'],
    ['get', '/api/admin/teachers'], ['patch', `/api/admin/teachers/${X}`], ['post', `/api/admin/teachers/${X}/password`], ['get', '/api/admin/usage'], ['post', '/api/admin/sheet/retry'],
    ['get', '/api/tests'], ['post', '/api/tests'], ['get', `/api/tests/${X}`], ['delete', `/api/tests/${X}`], ['post', `/api/tests/${X}/uploads`],
    ['delete', `/api/tests/${X}/uploads/${X}`], ['get', `/api/tests/${X}/pages/${X}/image`], ['patch', `/api/tests/${X}/pages/${X}`], ['delete', `/api/tests/${X}/pages/${X}`],
    ['put', `/api/tests/${X}/order`], ['post', `/api/tests/${X}/students`], ['post', `/api/tests/${X}/read-paper`], ['put', `/api/tests/${X}/key`], ['post', `/api/tests/${X}/use-key`],
    ['post', `/api/tests/${X}/read-sheets`], ['post', `/api/tests/${X}/check`], ['get', `/api/tests/${X}/students/${X}`],
    ['patch', `/api/tests/${X}/students/${X}/questions/q1`], ['put', `/api/tests/${X}/students/${X}/details`], ['post', `/api/tests/${X}/students/${X}/approve`],
    ['get', '/api/students'], ['get', '/api/results'], ['get', `/api/results/${X}/report`], ['delete', `/api/results/${X}`],
  ];

  it('every address needs login', async () => {
    for (const [method, path] of routes) expect([path, (await send(method, path)).status]).toEqual([path, 401]);
  });

  it('every change from another website is refused', async () => {
    for (const [method, path] of routes.filter(([m]) => m !== 'get')) {
      expect([path, (await admin[method](path).set('Origin', 'https://evil.example')).status]).toEqual([path, 403]);
      expect([path, (await admin[method](path)).status]).toEqual([path, 403]);
    }
  });

  it("another teacher's test is hidden behind every address", async () => {
    const id = await newTest(admin);
    for (const [method, path] of routes.filter(([, p]) => p.startsWith(`/api/tests/${X}`))) {
      expect([path, (await send(method, path.replace(X, id), {}, teacher)).status]).toEqual([path, 404]);
    }
  });

  it('every admin address refuses teachers', async () => {
    for (const [method, path] of routes.filter(([, p]) => p.startsWith('/api/admin'))) {
      expect([path, (await send(method, path, undefined, teacher)).status]).toEqual([path, 403]);
    }
  });

  it('strange input is refused politely, never with a server error', async () => {
    const id = await newTest();
    for (const path of ['/api/tests/%E0%A4%A', '/%E0%A4%A', '/api/results?name=%00a', `/api/tests/${id}%00`, '/api/results?name[$gt]=', '/api/tests/__proto__', '/api/../.env', '/.env', '/api/tests/%2e%2e%2f%2e%2e%2f.env']) {
      const res = await teacher.get(path);
      expect([path, res.status < 500]).toEqual([path, true]);
      expect(res.text).not.toMatch(/node_modules|at .*\.js|SIGNUP_SECRET/);
    }
    const bodies = [null, [], 1, 'x', { $where: 'sleep(1000)' }, { className: { $gt: '' } }, { className: 'a\u0000', subject: 'b', testNumber: '\u0000' }, { toString: 1 }];
    for (const [method, path] of routes.filter(([m]) => m !== 'get' && m !== 'delete')) {
      if (path.includes('logout')) continue;
      for (const body of bodies) {
        const res = await teacher[method](path.replace(X, id)).set('Origin', ORIGIN).set('Content-Type', 'application/json').send(JSON.stringify(body));
        expect([path, body, res.status < 500]).toEqual([path, body, true]);
      }
    }
  });

  it('nobody can give a test to another person or change its state', async () => {
    const other = new ObjectId();
    const res = await send('post', '/api/tests', { className: '1', subject: 's', testNumber: '9', owner: other, keyConfirmed: true, key: {} }, teacher).expect(201);
    const test = await Test.findById(res.body.test.id);
    expect(test.owner.toString()).toBe(await teacherId());
    expect(test.keyConfirmed).toBeFalsy();
  });
});

describe('harmful files', () => {
  const finish = async (id) => {
    while (await processNextUpload());
    return Upload.findOne({ test: id }).sort({ _id: -1 });
  };

  it('refuses web pages, scripts and drawings with hidden code', async () => {
    const id = await newTest();
    for (const body of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', '<html><script>1</script>', '#!/bin/sh\n', 'GIF89a', 'MZ']) {
      expect((await upload(id, Buffer.from(body.padEnd(1100)))).status).toBe(415);
    }
  });

  it('refuses a small photo that opens into a giant one', async () => {
    const id = await newTest();
    const png = Buffer.from(await createCanvas(10, 10).encode('png'));
    png.writeUInt32BE(60_000, 16);
    png.writeUInt32BE(60_000, 20);
    await upload(id, png).expect(201);
    expect((await finish(id)).status).toBe('failed');
  });

  it('a page is always sent as a picture', async () => {
    const id = await newTest();
    const canvas = createCanvas(1100, 1500);
    canvas.getContext('2d').fillRect(100, 100, 500, 500);
    await upload(id, Buffer.concat([await canvas.encode('png'), Buffer.from('<script>alert(1)</script>')])).expect(201);
    await finish(id);
    const { pages } = (await teacher.get(`/api/tests/${id}`)).body;
    const res = await teacher.get(`/api/tests/${id}/pages/${pages[0].id}/image`).query({ size: 'full' });
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.includes('<script>')).toBe(false);
  });

  it('a PDF with a web link or code inside is only drawn, never run', async () => {
    const id = await newTest();
    const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(process.exit\\(1\\))>>>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 99999999 3]/Annots[<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/A<</S/URI/URI(http://127.0.0.1:1/)>>>>]>>endobj
trailer<</Root 1 0 R>>`;
    await upload(id, Buffer.from(pdf)).expect(201);
    expect(['done', 'failed']).toContain((await finish(id)).status);
  });

  it('files cannot fill the database', async () => {
    const small = createApp({ ...env, STORAGE_LIMIT_MB: 0.001 });
    const agent = request.agent(small);
    await login('t@example.com', undefined, agent).expect(200);
    const id = await newTest(agent);
    const photo = await createCanvas(600, 600).encode('png');
    const res = await upload(id, Buffer.concat([photo, Buffer.alloc(3000)]), agent);
    expect(res.body.code).toBe('STORAGE_FULL');
    expect(await mongoose.connection.db.collection('private.chunks').countDocuments()).toBe(0);
  });
});

describe('student privacy', () => {
  it('pieces of a file left by a crash are deleted, files in use are not', async () => {
    const chunks = mongoose.connection.db.collection('private.chunks');
    const id = await newTest();
    await upload(id, await createCanvas(1100, 1500).encode('png')).expect(201);
    const daysAgo = (d) => new ObjectId((Math.floor(Date.now() / 1000) - d * 86_400).toString(16).padEnd(24, '0'));
    await chunks.insertMany([{ files_id: daysAgo(2), n: 0 }, { files_id: daysAgo(0), n: 0 }]);
    const before = await chunks.countDocuments();
    await deleteOldFiles();
    expect(await chunks.countDocuments()).toBe(before - 1);
    expect(await chunks.countDocuments({ files_id: daysAgo(2) })).toBe(0);
  });

  it('logs have no student names, passwords or cookies', async () => {
    const lines = [];
    const logged = createApp({ ...env, NODE_ENV: 'development' }, { write: (l) => lines.push(l) });
    const agent = request.agent(logged);
    await login('t@example.com', PASSWORD, agent).expect(200);
    await agent.get('/api/results?name=Aarav').expect(200);
    const all = lines.join('');
    expect(all).toContain('/api/results');
    expect(all).not.toMatch(/Aarav|long-password|session=|t@example/);
  });

  it('counts attempts without keeping them for ever', async () => {
    const indexes = await Attempt.collection.indexes();
    expect(indexes.some((i) => i.expireAfterSeconds === 0)).toBe(true);
  });
});

it('a very long report does not hold up other people', async () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ label: `${i}`, maxMarks: 5, marks: 1, status: 'counted', mistake: 'ग़'.repeat(1500), correctMethod: 'x²'.repeat(1500), feedback: 'a '.repeat(1500) }));
  const result = { name: 'a', rollNo: '', className: '1', subject: 's', testNumber: '1', approvedAt: new Date(), total: 1, maximum: 5, percentage: 20, topics: [], rows };
  let done = false;
  const report = makeReport({ toObject: () => result }).then((pdf) => { done = true; return pdf; });
  let slowest = 0;
  while (!done) {
    const from = Date.now();
    await app404();
    slowest = Math.max(slowest, Date.now() - from);
    await new Promise((r) => { setTimeout(r, 20); });
  }
  expect((await report).subarray(0, 5).toString()).toBe('%PDF-');
  expect(slowest).toBeLessThan(1000);
}, 60_000);
