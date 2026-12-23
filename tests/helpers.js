import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'long-password-1';
export const baseEnv = {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://unused',
  SIGNUP_SECRET: 'test-secret-code',
  ADMIN_EMAIL: 'Admin@Example.com',
  APP_ORIGIN: ORIGIN,
};
export const env = loadEnv(baseEnv);
export const app = createApp(env);

let memory;
export async function startDb() {
  let uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memory = await MongoMemoryServer.create();
    uri = memory.getUri();
  }
  await connectDb(uri, `test_${randomUUID()}`);
}
export async function stopDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await memory?.stop();
}
export const clearDb = async () => {
  for (const c of await mongoose.connection.db.collections()) await c.deleteMany({});
};

export const send = (method, path, body, agent = request(app)) => agent[method](path).set('Origin', ORIGIN).send(body);
export const signup = (over = {}, agent) =>
  send('post', '/api/auth/signup', { name: 'Admin', email: 'admin@example.com', password: PASSWORD, code: env.SIGNUP_SECRET, ...over }, agent);
export const login = (email, password = PASSWORD, agent) => send('post', '/api/auth/login', { email, password }, agent);
