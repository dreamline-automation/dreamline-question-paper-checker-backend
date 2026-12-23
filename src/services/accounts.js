import { randomInt } from 'node:crypto';
import { hashPassword } from './passwords.js';
import { endAllSessions } from './sessions.js';

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no letters that look alike

// Gives an account a new random password. The person must choose their own at the next login.
export async function giveTemporaryPassword(user) {
  const part = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  const password = `${part()}-${part()}-${part()}`;
  await user.updateOne({ passwordHash: await hashPassword(password), mustChangePassword: true });
  await endAllSessions(user._id);
  return password;
}
