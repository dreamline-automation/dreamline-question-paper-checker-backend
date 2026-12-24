import { AppError } from '../services/errors.js';
import { findSessionUser } from '../services/sessions.js';

// Requests that change something must come from our own website.
export const sameOriginOnly = (env) => {
  const allowed = [env.APP_ORIGIN];
  // The app runs only for this computer (for example behind a temporary link), so its own address works too.
  if (env.HOST === '127.0.0.1') allowed.push(`http://localhost:${env.PORT}`);
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || allowed.includes(req.get('origin'))) return next();
    next(new AppError(403, 'BAD_ORIGIN', `Please open the app at ${env.APP_ORIGIN} and try again.`));
  };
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
