import { createSign } from 'node:crypto';
import { studentKey } from '../models/Result.js';
import { readStudents, saveToTracker, TESTS } from './tracker.js';

export const TAB = 'Paper Checker';
export const HEADINGS = [
  'Date', 'Name', 'Roll number', 'Class', 'Subject', 'Test number', 'Marks', 'Maximum marks', 'Percentage',
  'Topics to improve', 'Question-wise marks', 'Teacher', 'Dreamline Tracker', 'Result ID',
];
const ID = 'Result ID';

const MESSAGES = {
  KEY: 'Google does not accept the key. Run "npm run set-sheet" again with a new key file.',
  API_OFF: 'The Google Sheets API is not turned on in your Google Cloud project.',
  NO_ACCESS: 'The app cannot change the Google Sheet. Share the sheet with the service account email as Editor.',
  NOT_FOUND: 'The Google Sheet was not found. It may be deleted, or its ID is wrong.',
  NOT_A_SHEET: 'This file is not a real Google Sheet. Open it, then choose File > Save as Google Sheets, and use the new link.',
  HEADING: `The heading "${ID}" is missing in the first row of the "${TAB}" tab. Put it back, or rename the tab and a new one will be made.`,
  TESTS_HEADING: `A heading in the first row of the "${TESTS}" tab was changed. Put the old headings back.`,
  BUSY: 'Google is not answering right now. The app will try again by itself.',
  REFUSED: 'Google refused the change. The exact reason is in the backend window.',
};
export const sheetMessage = (code) => MESSAGES[code] ?? MESSAGES.BUSY;

export class SheetError extends Error {
  constructor(code, detail = '') {
    super(`${sheetMessage(code)}${detail && ` (${detail})`}`);
    this.code = code;
  }
}

export const sheetReady = (env) => Boolean(env.GOOGLE_SHEET_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_PRIVATE_KEY);

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }); // 2026-12-23, so sorting works
const COUNTED = ['counted', 'notAttempted'];

export const toRow = (r, teacher) => ({
  Date: day.format(r.approvedAt),
  Name: r.name,
  'Roll number': r.rollNo,
  Class: r.className,
  Subject: r.subject,
  'Test number': r.testNumber,
  Marks: r.total,
  'Maximum marks': r.maximum,
  Percentage: r.percentage,
  'Topics to improve': r.topics.map((t) => t.topic).join(', ').slice(0, 2000),
  'Question-wise marks': r.rows.map((q) => `Q${q.label}: ${COUNTED.includes(q.status) ? `${q.marks}/${q.maxMarks}` : '–'}`).join(', ').slice(0, 10_000),
  Teacher: teacher,
  [ID]: r.id,
});

const columnName = (n) => (n >= 26 ? columnName(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function createSheet(env, { fetch = globalThis.fetch, stillExists = async () => true } = {}) {
  const key = env.GOOGLE_PRIVATE_KEY.replaceAll('\\n', '\n');
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.GOOGLE_SHEET_ID)}`;
  const tab = encodeURIComponent(`'${TAB}'`);
  let token = null;

  async function call(url, options) {
    let res;
    try {
      res = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
      return { status: res.status, body: await res.json() };
    } catch (err) {
      if (res?.ok) throw new SheetError('BUSY', 'broken answer');
      return { status: res?.status ?? 0, body: { error: { message: err.name } } };
    }
  }

  async function getToken() {
    const now = Math.floor(Date.now() / 1000);
    if (token?.until > now) return token.value;
    const claims = {
      iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    };
    const text = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}`;
    let signature;
    try {
      signature = createSign('RSA-SHA256').update(text).sign(key, 'base64url');
    } catch {
      throw new SheetError('KEY');
    }
    const { status, body } = await call(claims.aud, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${text}.${signature}` }),
    });
    if (status === 400 || status === 401) throw new SheetError('KEY', body.error);
    if (status !== 200) throw new SheetError('BUSY', `status ${status}`);
    token = { value: body.access_token, until: now + Math.min(body.expires_in, 3600) - 120 };
    return token.value;
  }

  async function google(method, path, data) {
    const { status, body } = await call(base + path, {
      method,
      headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
      body: data && JSON.stringify(data),
    });
    if (status === 200) return body;
    const { message = '', details = [] } = body.error ?? {};
    if (status === 401) token = null;
    if (status === 0 || status === 401 || status === 429 || status >= 500) throw new SheetError('BUSY', `status ${status}`);
    if (details.some((d) => d.reason === 'SERVICE_DISABLED')) throw new SheetError('API_OFF');
    if (status === 403) throw new SheetError('NO_ACCESS', message);
    if (status === 404) throw new SheetError('NOT_FOUND');
    if (/not supported for this document/i.test(message)) throw new SheetError('NOT_A_SHEET');
    throw new SheetError('REFUSED', message);
  }

  // RAW: names and notes are saved as plain text, so they can never run as a formula.
  const append = (rows) => google('POST', `/values/${tab}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: rows });

  const read = async (name, range) => (await google('GET', `/values/${encodeURIComponent(`'${name}'!${range}`)}`)).values ?? [];
  const tracker = { google, read, fail: (code) => new SheetError(code) };

  // Makes the tab and its headings when needed, then returns everything in it.
  async function open() {
    const { sheets } = await google('GET', '?fields=sheets.properties.title');
    if (!sheets.some((s) => s.properties.title === TAB)) {
      await google('POST', ':batchUpdate', { requests: [{ addSheet: { properties: { title: TAB, gridProperties: { frozenRowCount: 1 } } } }] });
    }
    const { values = [] } = await google('GET', `/values/${tab}`);
    if (!values.length) {
      await append([HEADINGS]);
      return [HEADINGS];
    }
    if (!values[0].includes(ID)) throw new SheetError('HEADING');
    return values;
  }

  // Updates the row of each result, or adds one when it has no row yet.
  async function save(results) {
    const rows = results.map(({ result, owner }) => toRow(result, owner));
    const grid = await open();
    const heads = grid[0]; // the owner may move columns, or add their own
    const cell = (row, name) => row[heads.indexOf(name)] ?? '';
    const byId = new Map(grid.slice(1).map((row, i) => [cell(row, ID), i + 2]));
    const personOf = (get) => JSON.stringify([
      studentKey({ name: get('Name'), rollNo: get('Roll number'), className: get('Class'), subject: get('Subject'), testNumber: get('Test number') }),
      get('Teacher'),
    ]);
    const byPerson = new Map(grid.slice(1).map((row, i) => [personOf((n) => cell(row, n)), { number: i + 2, id: cell(row, ID) }]));

    const numbers = new Map();
    const replaced = new Map(); // new result > the deleted one it takes the place of
    for (const row of rows) {
      let number = byId.get(row[ID]);
      if (!number) {
        // The result was deleted in the app and made again: use its old row.
        const old = byPerson.get(personOf((n) => row[n]));
        if (old && !(await stillExists(old.id))) {
          number = old.number;
          replaced.set(row[ID], old.id);
        }
      }
      numbers.set(row, number);
    }

    // First the tracker: if it fails, this tab still knows the old results and everything is tried again.
    const done = await saveToTracker(tracker, results, replaced);
    const changes = [];
    const added = [];
    for (const row of rows) {
      const number = numbers.get(row);
      row['Dreamline Tracker'] = done[row[ID]] ?? '';
      if (!number) added.push(heads.map((h) => row[h] ?? null)); // null leaves the owner's own columns alone
      else heads.forEach((h, i) => { if (h in row) changes.push({ range: `'${TAB}'!${columnName(i)}${number}`, values: [[row[h]]] }); });
    }
    if (changes.length) await google('POST', '/values:batchUpdate', { valueInputOption: 'RAW', data: changes });
    if (added.length) await append(added);
  }

  return { open, save, students: () => readStudents(tracker) };
}
