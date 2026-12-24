import { createHash, randomBytes } from 'node:crypto';
import { Session } from '../models/Session.js';

const MONTH = 30 * 24 * 60 * 60 * 1000;
const hashToken = (t) => createHash('sha256').update(t).digest('hex');

// The __Host- prefix makes browsers refuse the cookie unless it is secure and set by this exact site.
const cookieName = (env) => (env.NODE_ENV === 'production' ? '__Host-session' : 'session');
const cookieOptions = (env) => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
});

export async function startSession(env, res, userId) {
  const token = randomBytes(32).toString('base64url');
  await Session.create({ tokenHash: hashToken(token), user: userId, expiresAt: new Date(Date.now() + MONTH) });
  res.cookie(cookieName(env), token, { ...cookieOptions(env), maxAge: MONTH });
}

export async function findSessionUser(env, req) {
  const token = req.cookies[cookieName(env)];
  if (typeof token !== 'string') return null;
  const session = await Session.findOne({ tokenHash: hashToken(token) }).populate('user');
  if (!session || session.expiresAt <= new Date()) return null;
  return session.user;
}

export async function endSession(env, req, res) {
  const token = req.cookies[cookieName(env)];
  if (typeof token === 'string') await Session.deleteOne({ tokenHash: hashToken(token) });
  res.clearCookie(cookieName(env), cookieOptions(env));
}

export const endAllSessions = (userId) => Session.deleteMany({ user: userId });
