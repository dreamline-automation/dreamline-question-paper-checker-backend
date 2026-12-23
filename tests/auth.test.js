import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { Session } from '../src/models/Session.js';
import { User } from '../src/models/User.js';

const ORIGIN = 'http://localhost:5173';
const base = {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://unused',
  SIGNUP_SECRET: 'test-secret-code',
  ADMIN_EMAIL: 'Admin@Example.com',
  APP_ORIGIN: ORIGIN,
};
const env = loadEnv(base);
const app = createApp(env);
const PASSWORD = 'long-password-1';
let memory;

beforeAll(async () => {
  let uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memory = await MongoMemoryServer.create();
    uri = memory.getUri();
  }
  await connectDb(uri, `test_${randomUUID()}`);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await memory?.stop();
});
beforeEach(() => Promise.all(Object.values(mongoose.models).map((m) => m.deleteMany({}))));

const send = (method, path, body, agent = request(app)) => agent[method](path).set('Origin', ORIGIN).send(body);
const signup = (over = {}, agent) =>
  send('post', '/api/auth/signup', { name: 'Admin', email: 'admin@example.com', password: PASSWORD, code: env.SIGNUP_SECRET, ...over }, agent);
const login = (email, password = PASSWORD, agent) => send('post', '/api/auth/login', { email, password }, agent);

async function adminAndTeacher() {
  const admin = request.agent(app);
  await signup({}, admin).expect(201);
  const res = await signup({ name: 'Teacher', email: 'teacher@example.com' }).expect(201);
  return { admin, teacherId: res.body.user.id };
}

describe('signup', () => {
  it('refuses a wrong code and creates nothing', async () => {
    const res = await signup({ code: 'wrong' }).expect(403);
    expect(res.body.code).toBe('BAD_CODE');
    expect(await User.countDocuments()).toBe(0);
  });
  it('makes the admin email an approved admin; others wait', async () => {
    const early = await signup({ email: 'teacher@example.com' }).expect(403);
    expect(early.body.code).toBe('ADMIN_FIRST');
    const a = await signup().expect(201);
    expect(a.body.user).toMatchObject({ role: 'admin', status: 'approved' });
    const t = await signup({ email: 'teacher@example.com' }).expect(201);
    expect(t.body.user).toMatchObject({ role: 'teacher', status: 'pending' });
    expect(t.headers['set-cookie']).toBeUndefined();
  });
  it('ignores role and status sent by the user', async () => {
    await signup();
    const t = await signup({ email: 't@example.com', role: 'admin', status: 'approved' }).expect(201);
    expect(t.body.user).toMatchObject({ role: 'teacher', status: 'pending' });
  });
  it('refuses duplicate emails and short passwords', async () => {
    await signup();
    await signup({ email: 'ADMIN@example.com' }).expect(409);
    await signup({ email: 'x@example.com', password: 'short' }).expect(400);
  });
  it('stores only a password hash and never returns it', async () => {
    const res = await signup();
    expect(JSON.stringify(res.body)).not.toMatch(/password|argon/i);
    const saved = await User.findOne().select('+passwordHash');
    expect(saved.passwordHash).toMatch(/^\$argon2id\$/);
  });
  it('limits attempts', async () => {
    for (let i = 0; i < 10; i++) await signup({ code: 'wrong' }).expect(403);
    await signup().expect(429);
  });
});

describe('login', () => {
  it('blocks pending teachers until approved, and logs out blocked ones', async () => {
    const { admin, teacherId } = await adminAndTeacher();
    expect((await login('teacher@example.com').expect(403)).body.code).toBe('PENDING');

    await send('patch', `/api/admin/teachers/${teacherId}`, { status: 'approved' }, admin).expect(200);
    const teacher = request.agent(app);
    await login('teacher@example.com', PASSWORD, teacher).expect(200);
    await teacher.get('/api/auth/me').expect(200);
    await teacher.get('/api/admin/teachers').expect(403);
    await send('patch', `/api/admin/teachers/${teacherId}`, { status: 'approved' }, teacher).expect(403);

    await send('patch', `/api/admin/teachers/${teacherId}`, { status: 'blocked' }, admin).expect(200);
    await teacher.get('/api/auth/me').expect(401);
    expect((await login('teacher@example.com').expect(403)).body.code).toBe('BLOCKED');
  });
  it('gives the same answer for a wrong password and an unknown email', async () => {
    await signup();
    const a = await login('admin@example.com', 'wrong').expect(401);
    const b = await login('nobody@example.com', 'wrong').expect(401);
    expect(a.body).toEqual(b.body);
  });
  it('stops after 5 wrong passwords, even when sent together', async () => {
    await signup();
    const all = await Promise.all(Array.from({ length: 12 }, () => login('admin@example.com', 'wrong')));
    expect(all.filter((r) => r.status === 401)).toHaveLength(5);
    await login('admin@example.com').expect(429);
  });
  it('refuses database commands in place of text', async () => {
    await signup();
    await login({ $ne: null }, { $ne: null }).expect(400);
  });
});

describe('sessions', () => {
  it('uses a protected cookie and stores only its hash', async () => {
    const res = await signup();
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const token = cookie.match(/session=([^;]+)/)[1];
    expect((await Session.findOne()).tokenHash).not.toContain(token);
  });
  it('marks the cookie Secure on the live server', async () => {
    const prod = createApp({ ...env, NODE_ENV: 'production' });
    const res = await signup({}, request(prod));
    expect(res.headers['set-cookie'][0]).toMatch(/^__Host-session=.*Secure/);
  });
  it('logout ends the session on the server', async () => {
    const res = await signup();
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    await request(app).post('/api/auth/logout').set('Origin', ORIGIN).set('Cookie', cookie).expect(204);
    await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401);
  });
  it('refuses expired sessions', async () => {
    const agent = request.agent(app);
    await signup({}, agent);
    await Session.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    await agent.get('/api/auth/me').expect(401);
  });
});

describe('protection', () => {
  it('needs login for every other address', async () => {
    for (const path of ['/api/auth/me', '/api/admin/teachers', '/api/anything']) {
      await request(app).get(path).expect(401);
    }
  });
  it('refuses changes sent from another website', async () => {
    const body = { email: 'a@example.com', password: PASSWORD };
    await request(app).post('/api/auth/login').set('Origin', 'https://evil.example').send(body).expect(403);
    await request(app).post('/api/auth/login').send(body).expect(403);
  });
  it('sends security headers and no CORS permission', async () => {
    const res = await request(app).get('/api/auth/me').set('Origin', 'https://evil.example');
    expect(res.headers['content-security-policy']).toBeTruthy();
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
  it('cannot block the admin and handles a wrong id', async () => {
    const { admin } = await adminAndTeacher();
    const adminId = (await User.findOne({ role: 'admin' })).id;
    await send('patch', `/api/admin/teachers/${adminId}`, { status: 'blocked' }, admin).expect(404);
    await send('patch', '/api/admin/teachers/xyz', { status: 'blocked' }, admin).expect(400);
  });
  it('explains bad settings without showing their values', () => {
    expect(() => loadEnv({ ...base, SIGNUP_SECRET: 'tiny' })).toThrow(/SIGNUP_SECRET/);
    expect(() => loadEnv({ ...base, SIGNUP_SECRET: 'tiny' })).not.toThrow(/tiny/);
  });
});
