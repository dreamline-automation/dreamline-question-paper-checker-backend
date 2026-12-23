// Asks simple questions and creates the .env file.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { loadEnv } from '../src/config/env.js';

const file = new URL('../.env', import.meta.url);
if (existsSync(file)) {
  console.log('\nThe .env file already exists, so nothing was changed. Delete it first if you want to start again.\n');
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log('\nYour answers are saved only in the .env file on this computer.\n');
const uri = (await rl.question('1. Paste the MongoDB address, with your real password in it: ')).trim();
const admin = (await rl.question('2. Admin email: ')).trim();
const key = (await rl.question('3. Checking key from platform.claude.com (press Enter to add it later): ')).trim();
rl.close();

const values = {
  MONGODB_URI: uri,
  SIGNUP_SECRET: randomBytes(9).toString('base64url'),
  ADMIN_EMAIL: admin,
  ANTHROPIC_API_KEY: key,
  CHECK_MODELS: 'claude-sonnet-5-6,claude-opus-5-6',
  MONTHLY_LIMIT_USD: '25',
  APP_ORIGIN: 'http://localhost:5173',
  FILE_DAYS: '30',
  STORAGE_LIMIT_MB: '400',
  PORT: '4000',
  NODE_ENV: 'development',
  TRUST_PROXY: '0',
};
try {
  if (/[<>'"\s]/.test(uri)) throw new Error('The MongoDB address still has < > or a quote or space in it. Put your real password there.');
  loadEnv(values);
} catch (err) {
  console.error(`\n${err.message}\n\nNothing was saved. Run "npm run setup" again.\n`);
  process.exit(1);
}
writeFileSync(file, Object.entries(values).map(([k, v]) => `${k}='${v}'\n`).join(''), { mode: 0o600 });
console.log(`\nDone. Your signup code is:  ${values.SIGNUP_SECRET}\nIt is also saved in .env as SIGNUP_SECRET. Share it only with your teachers.\n`);
