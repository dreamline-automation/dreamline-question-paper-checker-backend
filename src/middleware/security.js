import { AppError } from '../services/errors.js';
import { findSessionUser } from '../services/sessions.js';

// Requests that change something must come from our own website.
export const sameOriginOnly = (env) => (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('origin') === env.APP_ORIGIN) return next();
  next(new AppError(403, 'BAD_ORIGIN', 'This request was not allowed.'));
};

export const requireLogin = (env) => async (req, _res, next) => {
  const user = await findSessionUser(env, req);
  if (!user || user.status !== 'approved') throw new AppError(401, 'LOGIN_NEEDED', 'Please log in.');
  req.user = user;
  next();
};

export const requireOwnPassword = (req, _res, next) =>
  next(req.user.mustChangePassword ? new AppError(403, 'NEW_PASSWORD', 'Please choose your own password first.') : undefined);

export const requireAdmin = (req, _res, next) =>
  next(req.user.role === 'admin' ? undefined : new AppError(403, 'ADMIN_ONLY', 'Only the admin can do this.'));

export const validate = (schema, data) => {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new AppError(400, 'CHECK_FORM', parsed.error.issues[0].message);
  return parsed.data;
};
