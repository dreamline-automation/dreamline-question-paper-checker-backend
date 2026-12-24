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
  if (path === '') return reply(200, { sheets: Object.keys(tabs).map((title, sheetId) => ({ properties: { title, sheetId, gridProperties: { columnCount: 26 } } })) });
  if (path === ':batchUpdate') {
    for (const { addSheet, insertDimension, updateCells } of data.requests) {
      if (addSheet) tabs[addSheet.properties.title] = [];
      const at = Object.values(tabs)[(insertDimension ?? updateCells)?.range.sheetId];
      if (insertDimension) at.splice(insertDimension.range.startIndex, 0, []);
      if (updateCells) {
        const { startRowIndex: r, startColumnIndex: c } = updateCells.range;
        const { numberValue, stringValue } = updateCells.rows[0].values[0].userEnteredValue;
        at[r] ??= [];
        at[r][c] = numberValue ?? stringValue;
      }
    }
  }
  else if (path.endsWith(':append')) {
    expect(u.searchParams.get('valueInputOption')).toBe('RAW');
    tabs[TAB].push(...data.values.map((r) => r.map((c) => c ?? '')));
  } else if (path === '/values:batchUpdate') {
    expect(data.valueInputOption).toBe('RAW');
    for (const { range, values } of data.data) {
      const [, col, row] = /!([A-Z]+)(\d+)$/.exec(range);
      tabs[TAB][row - 1][columnNumber(col)] = values[0][0];
    }
  } else {
    const name = /'(.+)'/.exec(path)[1];
    return reply(200, { values: tabs[name].map((r) => Array.from(r, (c) => String(c ?? ''))) });
  }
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
    const [head, first, second] = tabs[TAB]; // the owner moves everything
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
    let change;
    fail = (m, p) => { if (p.endsWith(':append') && tabs[TAB].length) change = again(r, { total: 8 }).exec(); return null; };
    await syncSheet(sheet);
    await change;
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

  describe('with the Dreamline Tracker', () => {
    const TEST_HEADS = ['तारीख (DD/MM/YYYY)', 'Test Type', 'बच्चा चुनें', 'Subject', 'Chapter / Topic', 'Teacher', 'Marks मिले', 'Total Marks', '% (auto)', 'Calc %'];
    const testOn = (time) => mongoose.Types.ObjectId.createFromTime(Date.parse(time) / 1000);
    const typed = ['16/12/2026', 'Unit Test', 'Diya | Cl 10 | S002', 'Maths', 'Circles', 'Lalit Sir', '30', '80', '', '0.375'];
    beforeEach(() => {
      tabs = {
        Students: [['Student ID (auto)', 'Name', 'Class', 'Father', 'Mobile'], ['S001', 'Aarav', '10', 'F', '99999'], ['S002', 'Diya', '10'], ['S003', 'Naitik', '12'], ['S004', 'Naitik', '12'], ['', '', '']],
        Lists: [['Test Type', 'Subject', 'Teacher'], ['Unit Test', 'Maths', 'Lalit Sir'], ['', 'Science', 'Deepa'], ['', 'Other', '']],
        Batches: [['Student ID', 'Subject', 'Teacher'], ['S001', 'Science', 'Deepa'], ['S001', 'Maths', 'Lalit Sir'], ['S003', 'All Subjects', 'Deepa and Lalit Sir']],
        // Formulas fill the last column of the empty rows too.
        Tests: [[...TEST_HEADS], [...typed], ['', '', '', '', '', '', '', '', '', '#']],
      };
    });

    it('adds a result under the last typed row and keeps everything else', async () => {
      const r = await make('aarav', { className: 'Class 10', subject: 'mathematics', test: testOn('2026-12-23T20:00:00Z') });
      expect(await syncSheet(sheet)).toBe(true);
      expect(tabs.Tests).toHaveLength(4);
      expect(tabs.Tests[0]).toEqual([...TEST_HEADS, 'Paper Checker ID']);
      expect(tabs.Tests[1]).toEqual(typed);
      // 24 December in India is day 46380.
      expect(Array.from(tabs.Tests[2])).toEqual([46380, 'Unit Test', 'Aarav | Cl 10 | S001', 'Maths', 'Test 1', 'Lalit Sir', 6.5, 12, undefined, undefined, r.id]);
      expect(col('Dreamline Tracker')).toEqual(['Added to Tests']);
    });

    it('a recheck changes the marks in the same row, but not the date, type and teacher', async () => {
      const r = await make('Aarav');
      await make('Diya', { testNumber: 'Real Numbers' });
      await syncSheet(sheet);
      expect(tabs.Tests.map((t) => t[4])).toEqual(['Chapter / Topic', 'Circles', 'Test 1', 'Real Numbers', '']);
      tabs.Tests.splice(1, 1); // the owner deletes a row and corrects another
      Object.assign(tabs.Tests[1], { 0: 46000, 1: 'Re-Test', 5: 'Deepa' });
      await again(r, { total: 9 });
      await syncSheet(sheet);
      expect(tabs.Tests[1].slice(0, 8)).toEqual([46000, 'Re-Test', 'Aarav | Cl 10 | S001', 'Maths', 'Test 1', 'Deepa', 9, 12]);
      expect(tabs.Tests).toHaveLength(4);
    });

    it('keeps all students of one test on one line of the Test Register', async () => {
      const test = testOn('2026-12-20T06:00:00Z');
      const line = (row) => [0, 1, 4, 5].map((c) => row[c]);
      await make('Aarav', { test });
      await make('Diya', { test, createdAt: new Date('2026-12-28') }); // not in Batches, report made later
      await syncSheet(sheet);
      expect(line(tabs.Tests[2])).toEqual([46376, 'Unit Test', 'Test 1', 'Lalit Sir']);
      expect(line(tabs.Tests[3])).toEqual(line(tabs.Tests[2]));
      // The owner corrects both rows; Google shows the date as text.
      for (const n of [2, 3]) Object.assign(tabs.Tests[n], { 0: '19/12/2026', 1: 'Chapter Test', 4: 'Circles', 5: 'Deepa' });
      await make('Naitik', { test, rollNo: 'S003' });
      await syncSheet(sheet);
      expect(line(tabs.Tests[4])).toEqual([46375, 'Chapter Test', 'Circles', 'Deepa']);
    });

    it('never guesses between two students with one name', async () => {
      const r = await make('Naitik', { className: '12' });
      await syncSheet(sheet);
      expect(tabs.Tests).toHaveLength(3);
      expect(col('Dreamline Tracker')[0]).toContain('choose the student');
      await again(r, { rollNo: 'S004', subject: 'Astronomy' });
      await syncSheet(sheet);
      expect(tabs.Tests[2].slice(2, 4)).toEqual(['Naitik | Cl 12 | S004', 'Other']);
      expect(tabs.Tests[2][5]).toBeUndefined(); // teacher not known
      expect(col('Dreamline Tracker')).toEqual(['Added to Tests']);
    });

    it('adds no second row after a lost answer, or when a deleted result is made again', async () => {
      const a = await make('Aarav');
      fail = (m, p) => p === ':batchUpdate' && tabs[TAB]?.length && 'lost';
      expect(await syncSheet(sheet)).toBe(false);
      fail = null;
      await retryNow();
      await syncSheet(sheet);
      expect(tabs.Tests).toHaveLength(4);
      await Result.deleteOne({ _id: a._id });
      const b = await make('Aarav', { total: 3 });
      fail = (m, p) => p === ':batchUpdate' && { status: 503 };
      await syncSheet(sheet);
      fail = null;
      await retryNow();
      await syncSheet(sheet);
      expect(tabs.Tests).toHaveLength(4);
      expect([tabs.Tests[2][6], tabs.Tests[2][10]]).toEqual([3, b.id]);
      expect(col('Result ID')).toEqual([b.id]);
    });

    it('changes nothing when a heading of Tests was changed', async () => {
      tabs.Tests[0][6] = 'Marks';
      const before = structuredClone(tabs.Tests);
      await make('Aarav');
      expect(await syncSheet(sheet)).toBe(false);
      expect(tabs.Tests).toEqual(before);
      expect((await SheetState.findById('sheet')).error).toBe('TESTS_HEADING');
    });

    it('gives staff the student list without phone numbers, and only after login', async () => {
      vi.stubGlobal('fetch', fakeGoogle);
      const agent = request.agent(createApp(setup));
      vi.unstubAllGlobals();
      await agent.get('/api/students').expect(401);
      await send('post', '/api/auth/login', { email: 'admin@example.com', password: 'long-password-1' }, agent).expect(200);
      const { body } = await agent.get('/api/students').expect(200);
      expect(body.students).toHaveLength(4);
      expect(body.students[0]).toEqual({ id: 'S001', name: 'Aarav', className: '10' });
      expect(calls.at(-1)).toBe("GET /values/'Students'!A1:C");
    });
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
