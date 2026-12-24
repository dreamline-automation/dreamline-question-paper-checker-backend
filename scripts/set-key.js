// Saves the checking key in .env and tests it. The test costs nothing.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import Anthropic from '@anthropic-ai/sdk';
import { loadEnv } from '../src/config/env.js';

const file = new URL('../.env', import.meta.url);
if (!existsSync(file)) {
  console.error('\nThere is no .env file yet. Run "npm run setup" first.\n');
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const key = (await rl.question('\nPaste the checking key from platform.claude.com and press Enter: ')).trim();
rl.close();
if (!/^[\w-]{20,}$/.test(key)) {
  console.error('\nThat does not look like a complete key. Nothing was changed.\n');
  process.exit(1);
}

const client = new Anthropic({ apiKey: key, authToken: null });
const { CHECK_MODELS, MARK_MODELS } = loadEnv();
try {
  for (const model of new Set([...CHECK_MODELS, ...MARK_MODELS])) await client.models.retrieve(model);
} catch (err) {
  const reason =
    err instanceof Anthropic.AuthenticationError ? 'The key is wrong or was deleted.'
    : err instanceof Anthropic.NotFoundError ? 'The key works, but it cannot use one of the names in CHECK_MODELS or MARK_MODELS.'
    : err instanceof Anthropic.APIConnectionError ? 'No internet connection.'
    : err.message;
  console.error(`\nThe key was not saved. ${reason}\n`);
  process.exit(1);
}
const rest = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('ANTHROPIC_API_KEY='));
writeFileSync(file, [...rest, `ANTHROPIC_API_KEY='${key}'`, ''].join('\n'), { mode: 0o600 });
console.log('\nThe key works and is saved. Now start the backend with: npm run dev\n');
