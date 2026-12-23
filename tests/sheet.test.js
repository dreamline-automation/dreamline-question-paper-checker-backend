import { generateKeyPairSync } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resultExists, syncSheet } from '../src/jobs/sheet.js';
import { Result, studentKey } from '../src/models/Result.js';
import { SheetState } from '../src/models/SheetState.js';
import { User } from '../src/models/User.js';
import { createSheet, HEADINGS, TAB } from '../src/services/sheet.js';
import { clearDb, env, send, signup, startDb, stopDb } from './helpers.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const setup = { ...env, GOOGLE_SHEET_ID: 'sheet-id', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'x@y.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: privateKey.replaceAll('\n', '\\n') };

// A small stand-in for Google that keeps the rows in memory.
let tabs;
let calls;
let fail; // (method, path) => { status, error } or 'lost' (done, but the answer never arrives)
const columnNumber = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
async function fakeGoogle(url, { method = 'GET', body } = {}) {
  const u = new URL(url);
  const reply = (status, data) => new Response(JSON.stringify(data), { status });
  const path = decodeURIComponent(u.pathname).replace('/v4/spreadsheets/sheet-id', '');
  calls.push(`${method} ${path}`);
  const bad = fail?.(method, path);
  if (bad && bad !== 'lost') return reply(bad.status, { error: bad.error ?? {} });
  if (u.host === 'oauth2.googleapis.com') return reply(200, { access_token: 't', expires_in: 3600 });
  const data = body && JSON.parse(body);
  if (path === '') return reply(200, { sheets: Object.keys(tabs).map((title) => ({ properties: { title } })) });
  if (path === ':batchUpdate') tabs[data.requests[0].addSheet.properties.title] = [];
  else if (path.endsWith(':append')) {
    expect(u.searchParams.get('valueInputOption')).toBe('RAW');
    tabs[TAB].push(...data.values.map((r) => r.map((c) => c ?? '')));
  } else if (path === '/values:batchUpdate') {
    expect(data.valueInputOption).toBe('RAW');
    for (const { range, values } of data.data) {
      const [, col, row] = /!([A-Z]+)(\d+)$/.exec(range);
      tabs[TAB][row - 1][columnNumber(col)] = values[0][0];
    }
  } else return reply(200, { values: tabs[TAB].map((r) => r.map(String)) });
  if (bad === 'lost') throw new TypeError('fetch failed');
  return reply(200, {});
}

let owner;
let sheet;
const make = (name, over = {}) => {
  const d = { name, rollNo: '', className: '10', subject: 'Maths', testNumber: '1' };
  const id = () => new mongoose.Types.ObjectId();
  return Result.create({
    ...d, studentKey: studentKey(d), owner, test: id(), submission: id(), total: 6.5, maximum: 12, percentage: 54.17, approvedBy: owner, approvedAt: new Date(),
    topics: [{ topic: 'Circles', marks: 1, maxMarks: 4 }],
    rows: [{ label: '1', marks: 2.5, maxMarks: 4, status: 'counted' }, { label: '2', marks: 0, maxMarks: 4, status: 'extra' }], ...over,
  });
};
const again = (r, over) => Result.updateOne({ _id: r._id }, { ...over, approvedAt: new Date(Date.now() + 1000), sheetSaved: false });
const col = (name, head = tabs[TAB][0]) => tabs[TAB].slice(1).map((r) => r[head.indexOf(name)]);
const retryNow = () => SheetState.updateOne({ _id: 'sheet' }, { nextAt: new Date(0) });

beforeAll(async () => {
  await startDb();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  await signup();
  owner = (await User.findOne())._id;
  [tabs, calls, fail] = [{ Sheet1: [['my own data']] }, [], null];
  sheet = createSheet(setup, { fetch: fakeGoogle, stillExists: resultExists });
});

describe('google sheet', () => {
  it('makes its own tab and adds one row per student', async () => {
    await make('Aarav');
    await make('=HYPERLINK("http://x")');
    expect(await syncSheet(sheet)).toBe(true);
    expect(tabs[TAB]).toHaveLength(3);
    expect(tabs[TAB][0]).toEqual(HEADINGS);
    expect(tabs[TAB][1].slice(1, 12)).toEqual(['Aarav', '', '10', 'Maths', '1', 6.5, 12, 54.17, 'Circles', 'Q1: 2.5/4, Q2: –', 'Admin']);
    expect(tabs[TAB][1][0]).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(tabs.Sheet1).toEqual([['my own data']]);
    calls.length = 0;
    expect(await syncSheet(sheet)).toBe(false);
    expect(calls).toEqual([]); // nothing waiting, so Google is not asked
  });

  it('updates the old row after a recheck, even when rows and columns were moved', async () => {
    const [a] = [await make('Aarav'), await make('Diya')];
    await syncSheet(sheet);
    const [head, first, second] = tabs[TAB];
    tabs[TAB] = [['Parent phone', ...head.toReversed()], ['222', ...second.toReversed()], ['111', ...first.toReversed()]];
    await again(a, { name: 'Aarav Sharma', total: 9 });
    await syncSheet(sheet);
    expect(col('Name')).toEqual(['Diya', 'Aarav Sharma']);
    expect(col('Marks')).toEqual([6.5, 9]);
    expect(col('Parent phone')).toEqual(['222', '111']);
    await make('Kabir');
    await syncSheet(sheet);
    expect(col('Name')).toEqual(['Diya', 'Aarav Sharma', 'Kabir']);
  });

  it('a result deleted and made again uses the same row, but never the row of another result', async () => {
    const a = await make('Aarav');
    await syncSheet(sheet);
    await Result.deleteOne({ _id: a._id });
    const b = await make('aarav ');
    await syncSheet(sheet);
    expect(col('Result ID')).toEqual([b.id]);
    const other = (await User.create({ name: 'Admin', email: 'z@example.com', passwordHash: 'x' }))._id;
    await make('Aarav', { owner: other });
    await syncSheet(sheet);
    expect(tabs[TAB]).toHaveLength(3);
  });

  it('keeps the data and retries, waiting longer each time', async () => {
    const r = await make('Aarav');
    fail = (m, p) => p === '' && { status: 503 };
    const waits = [];
    for (let i = 0; i < 8; i++) {
      await syncSheet(sheet);
      waits.push(Math.round(((await SheetState.findById('sheet')).nextAt - Date.now()) / 60_000));
      expect(await syncSheet(sheet)).toBe(false); // not before the waiting time is over
      await retryNow();
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    expect(calls.filter((c) => c === 'GET ')).toHaveLength(8);
    fail = null;
    expect(await syncSheet(sheet)).toBe(true);
    expect(col('Result ID')).toEqual([r.id]);
    expect(await SheetState.findById('sheet')).toMatchObject({ tries: 0 });
  });

  it('adds no second row when the answer from Google was lost', async () => {
    await make('Aarav');
    await sheet.open();
    fail = (m, p) => p.endsWith(':append') && 'lost';
    expect(await syncSheet(sheet)).toBe(false);
    fail = null;
    await retryNow();
    await syncSheet(sheet);
    expect(col('Name')).toEqual(['Aarav']);
  });

  it('two servers at the same time add one row', async () => {
    await make('Aarav');
    await sheet.open();
    await Promise.all(Array.from({ length: 5 }, () => syncSheet(sheet)));
    expect(col('Name')).toEqual(['Aarav']);
  });

  it('a result approved again during saving is sent again', async () => {
    const r = await make('Aarav');
    fail = (m, p) => { if (p.endsWith(':append') && tabs[TAB].length) again(r, { total: 8 }).exec(); return null; };
    await syncSheet(sheet);
    fail = null;
    await syncSheet(sheet);
    expect(col('Marks')).toEqual([8]);
  });

  it.each([
    ['KEY', () => ({ status: 400, error: 'invalid_grant' }), 'does not accept the key'],
    ['API_OFF', (p) => p !== '/token' && { status: 403, error: { details: [{ reason: 'SERVICE_DISABLED' }] } }, 'not turned on'],
    ['NO_ACCESS', (p) => p !== '/token' && { status: 403 }, 'as Editor'],
    ['NOT_FOUND', (p) => p !== '/token' && { status: 404 }, 'not found'],
    ['NOT_A_SHEET', (p) => p !== '/token' && { status: 400, error: { message: 'This operation is not supported for this document' } }, 'real Google Sheet'],
  ])('tells the admin about %s', async (code, bad, text) => {
    await make('Aarav');
    fail = (_m, p) => bad(p);
    await syncSheet(sheet);
    const agent = request.agent(createApp(setup));
    await send('post', '/api/auth/login', { email: 'admin@example.com', password: 'long-password-1' }, agent).expect(200);
    const { body } = await agent.get('/api/admin/usage').expect(200);
    expect(body.sheet).toMatchObject({ connected: true, waiting: 1 });
    expect(body.sheet.problem).toContain(text);
    expect(JSON.stringify(body)).not.toContain('PRIVATE KEY');
    await send('post', '/api/admin/sheet/retry', undefined, agent).expect(204);
    fail = null;
    expect(await syncSheet(sheet)).toBe(true);
    expect((await agent.get('/api/admin/usage')).body.sheet).toMatchObject({ waiting: 0, problem: null });
  });

  it('never writes into a tab whose headings are missing', async () => {
    tabs[TAB] = [['something', 'else']];
    await make('Aarav');
    await syncSheet(sheet);
    expect(tabs[TAB]).toEqual([['something', 'else']]);
    expect((await SheetState.findById('sheet')).error).toBe('HEADING');
  });

  it('only the admin can see or retry', async () => {
    expect((await send('post', '/api/admin/sheet/retry')).status).toBe(401);
    await signup({ name: 'Teacher', email: 't@example.com' });
    await User.updateOne({ email: 't@example.com' }, { status: 'approved' });
    const agent = request.agent(createApp(setup));
    await send('post', '/api/auth/login', { email: 't@example.com', password: 'long-password-1' }, agent).expect(200);
    expect((await send('post', '/api/admin/sheet/retry', undefined, agent)).status).toBe(403);
  });
});
