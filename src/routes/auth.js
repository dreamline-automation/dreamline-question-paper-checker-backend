import { Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { validate } from '../middleware/security.js';
import { clearAttempts, countAttempt } from '../services/attempts.js';
import { AppError } from '../services/errors.js';
import { checkPassword, hashPassword, sameSecret } from '../services/passwords.js';
import { endAllSessions, endSession, startSession } from '../services/sessions.js';

const email = z.string('Enter your email.').trim().toLowerCase().max(200, 'Email is too long.')
  .pipe(z.email('Enter a correct email.'));

const newPassword = z.string('Enter a password.').min(10, 'Password must have at least 10 characters.').max(128, 'Password is too long.');
// One home or phone has very many IPv6 addresses, so the whole group is counted as one.
const address = (req) => ipKeyGenerator(req.ip ?? '');

const signupSchema = z.object({
  name: z.string('Enter your name.').trim().min(2, 'Enter your name.').max(80, 'Name is too long.'),
  email,
  password: newPassword,
  code: z.string('Enter the signup code.').trim().min(1, 'Enter the signup code.').max(200, 'Signup code is wrong.'),
});

const loginSchema = z.object({
  email,
  password: z.string('Enter your password.').min(1, 'Enter your password.').max(128, 'Email or password is wrong.'),
});

const passwordSchema = z.object({
  current: z.string('Enter your current password.').min(1, 'Enter your current password.').max(128, 'Your current password is wrong.'),
  password: newPassword,
}).refine((v) => v.current !== v.password, 'Please choose a different password.');

// Signup and login are the only parts of the API that work without login.
export function publicAuthRoutes(env) {
  const router = Router();

  router.post('/signup', async (req, res) => {
    await countAttempt(`signup:${address(req)}`, 10, 60);
    const input = validate(signupSchema, req.body);
    if (!sameSecret(input.code, env.SIGNUP_SECRET)) throw new AppError(403, 'BAD_CODE', 'Signup code is wrong.');

    const isAdmin = input.email === env.ADMIN_EMAIL;
    if (!isAdmin && !(await User.exists({ role: 'admin' }))) {
      throw new AppError(403, 'ADMIN_FIRST', 'The admin must sign up first.');
    }
    const passwordHash = await hashPassword(input.password);
    let user;
    try {
      user = await User.create({
        name: input.name,
        email: input.email,
        passwordHash,
        role: isAdmin ? 'admin' : 'teacher',
        status: isAdmin ? 'approved' : 'pending',
      });
    } catch (err) {
      if (err.code === 11000) throw new AppError(409, 'EMAIL_USED', 'This email already has an account. Please log in.');
      throw err;
    }
    if (isAdmin) await startSession(env, res, user._id);
    res.status(201).json({ user: user.toPublic() });
  });

  router.post('/login', async (req, res) => {
    const input = validate(loginSchema, req.body);
    const personKey = `login:${address(req)}:${input.email}`;
    // This order matters: an attacker who is already stopped by the first limit
    // cannot use up the last one, which would lock the real owner out.
    await countAttempt(personKey, 5, 15);
    await countAttempt(`login:${address(req)}`, 60, 15);
    await countAttempt(`login:${input.email}`, 100, 60);

    const user = await User.findOne({ email: input.email }).select('+passwordHash');
    if (!(await checkPassword(user?.passwordHash, input.password))) {
      throw new AppError(401, 'BAD_LOGIN', 'Email or password is wrong.');
    }
    await clearAttempts(personKey);
    if (user.status === 'pending') throw new AppError(403, 'PENDING', 'Your account is waiting for admin approval.');
    if (user.status === 'blocked') throw new AppError(403, 'BLOCKED', 'Your account is blocked. Please contact the admin.');

    await endSession(env, req, res); // remove any older session in this browser
    await startSession(env, res, user._id);
    res.json({ user: user.toPublic() });
  });

  return router;
}

export function accountRoutes(env) {
  const router = Router();
  router.get('/me', (req, res) => res.json({ user: req.user.toPublic() }));
  router.post('/password', async (req, res) => {
    const key = `password:${req.user.id}`;
    await countAttempt(key, 5, 15);
    const input = validate(passwordSchema, req.body);
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!(await checkPassword(user.passwordHash, input.current))) throw new AppError(400, 'BAD_PASSWORD', 'Your current password is wrong.');
    await user.updateOne({ passwordHash: await hashPassword(input.password), mustChangePassword: false });
    await clearAttempts(key);
    await endAllSessions(user._id); // logs out every phone and computer, then this one is logged in again
    await startSession(env, res, user._id);
    await AuditLog.create({ actor: user._id, action: 'password.changed', target: user._id });
    res.json({ user: { ...user.toPublic(), mustChangePassword: false } });
  });
  router.post('/logout', async (req, res) => {
    await endSession(env, req, res);
    res.status(204).end();
  });
  return router;
}
