// Connects the Google Sheet: reads the key file, tests everything and saves it in .env.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { createSheet, TAB } from '../src/services/sheet.js';

const file = new URL('../.env', import.meta.url);
const stop = (message) => {
  console.error(`\n${message}\nNothing was changed. Run "npm run set-sheet" to try again.\n`);
  process.exit(1);
};
if (!existsSync(file)) stop('There is no .env file yet. Run "npm run setup" first.');

const rl = createInterface({ input: process.stdin, output: process.stdout });
const link = (await rl.question('\n1. Paste the link of your Google Sheet: ')).trim();
const id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(link)?.[1] ?? /^[\w-]{20,}$/.exec(link)?.[0];
if (!id) stop('That is not the link of a Google Sheet.');

const typed = await rl.question('2. Drag the downloaded key file (.json) into this window and press Enter: ');
const path = typed.trim().replace(/^&\s*/, '').replace(/^(['"])(.*)\1$/, '$2');
const plainPath = existsSync(path) ? path : path.replace(/\\(.)/g, '$1'); // Mac adds \ before spaces
let account;
try {
  account = JSON.parse(readFileSync(plainPath, 'utf8'));
} catch {
  stop('This file could not be opened. Use the .json file downloaded from Google Cloud.');
}
if (account.type !== 'service_account' || !/^[\w.@-]+$/.test(account.client_email) || !/^-----BEGIN PRIVATE KEY-----[\w+/=\s]+-----END PRIVATE KEY-----\s*$/.test(account.private_key)) {
  stop('This is not a service account key file.');
}
console.log(`\n3. In your Google Sheet press Share, add this email as Editor, and press Send:\n\n   ${account.client_email}\n`);
await rl.question('Press Enter when it is done: ');
rl.close();

const values = {
  GOOGLE_SHEET_ID: id,
  GOOGLE_SERVICE_ACCOUNT_EMAIL: account.client_email,
  GOOGLE_PRIVATE_KEY: account.private_key.trim().replaceAll('\n', '\\n'),
};
try {
  await createSheet(values).open();
} catch (err) {
  stop(err.message);
}
const names = Object.keys(values);
const rest = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !names.some((n) => l.startsWith(`${n}=`)));
writeFileSync(file, [...rest, ...names.map((n) => `${n}='${values[n]}'`), ''].join('\n'), { mode: 0o600 });
console.log(`\nThe Google Sheet is connected. Results will appear in its "${TAB}" tab.`);
console.log('Now delete the .json key file from your Downloads folder and empty the bin.\nStart the backend with: npm run dev\n');
