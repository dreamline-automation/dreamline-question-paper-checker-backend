// Used by the Windows app. Reads settings as JSON, tests each one for free, and answers with JSON.
import Anthropic from '@anthropic-ai/sdk';
import mongoose from 'mongoose';
import { connectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { createSheet, sheetReady } from '../src/services/sheet.js';

let input = '';
for await (const part of process.stdin) input += part;
const values = JSON.parse(input);
const answer = (result) => {
  process.stdout.write(JSON.stringify(result), () => process.exit(0));
  return new Promise(() => {});
};

let env;
try {
  if (/[<>'"\s]/.test(values.MONGODB_URI)) await answer({ field: 'MONGODB_URI', message: 'The MongoDB address still has < > or a quote or space in it. Put your real password there.' });
  env = loadEnv({ ...values, APP_ORIGIN: 'http://127.0.0.1' });
} catch (err) {
  const field = ['MONGODB_URI', 'ADMIN_EMAIL', 'SIGNUP_SECRET'].find((n) => err.message.includes(`${n}:`));
  await answer({ field, message: err.message.split('\n').at(-1).replace(/^\s*-\s*\w+:\s*/, 'This ') });
}
let admin;
try {
  await connectDb(env.MONGODB_URI);
  admin = await User.findOne({ role: 'admin' });
  await mongoose.disconnect();
} catch {
  await answer({ field: 'MONGODB_URI', message: 'Could not connect to the database. Check the address and password. In MongoDB Atlas > Network Access, allow this internet address.' });
}
if (admin && admin.email !== env.ADMIN_EMAIL) await answer({ field: 'ADMIN_EMAIL', message: 'This database already has a different admin. Enter that admin email.' });

if (env.ANTHROPIC_API_KEY) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, authToken: null, maxRetries: 1 });
  try {
    for (const model of new Set([...env.CHECK_MODELS, ...env.MARK_MODELS])) await client.models.retrieve(model);
  } catch (err) {
    await answer({
      field: 'ANTHROPIC_API_KEY',
      message: err instanceof Anthropic.AuthenticationError ? 'The checking key is wrong or was deleted.'
        : err instanceof Anthropic.APIConnectionError ? 'The checking key could not be tested. Check your internet.'
        : 'The checking key was refused. Check it, and check that your checking account is active.',
    });
  }
}
if (sheetReady(env)) {
  try {
    await createSheet(env).open();
  } catch (err) {
    await answer({ field: 'GOOGLE_SHEET', message: err.message.replace('Run "npm run set-sheet" again with a new key file.', 'Choose a new key file.') });
  }
}
await answer({ ok: true });
