import { createHash, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

export const hashPassword = (password) => hash(password); // argon2id

const dummyHash = hash('no-such-account');

// Takes the same time whether or not the account exists, so emails cannot be guessed.
export async function checkPassword(storedHash, password) {
  const ok = await verify(storedHash ?? (await dummyHash), password);
  return Boolean(storedHash) && ok;
}

const digest = (s) => createHash('sha256').update(s).digest();
export const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));
