// For a forgotten password, also the admin's. Works only on the computer that has the .env file.
import { createInterface } from 'node:readline/promises';
import mongoose from 'mongoose';
import { connectDb } from '../src/config/db.js';
import { loadEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { giveTemporaryPassword } from '../src/services/accounts.js';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const email = (await rl.question('\nEmail of the account: ')).trim().toLowerCase();
rl.close();
try {
  await connectDb(loadEnv().MONGODB_URI);
  const user = await User.findOne({ email });
  if (user) console.log(`\nNew password for ${user.name}:  ${await giveTemporaryPassword(user)}\nLog in with it. The app will then ask for your own password.\n`);
  else console.log('\nThere is no account with this email. Nothing was changed.\n');
} catch (err) {
  console.error(`\n${err.message}\n`);
  process.exitCode = 1;
}
await mongoose.disconnect();
