import { Router } from 'express';
import { z } from 'zod';
import { PENDING } from '../jobs/sheet.js';
import { requireAdmin, validate } from '../middleware/security.js';
import { AuditLog } from '../models/AuditLog.js';
import { Job } from '../models/Job.js';
import { Result } from '../models/Result.js';
import { SheetState } from '../models/SheetState.js';
import { Usage } from '../models/Usage.js';
import { User } from '../models/User.js';
import { giveTemporaryPassword } from '../services/accounts.js';
import { errorMessage } from '../services/checkErrors.js';
import { AppError } from '../services/errors.js';
import { MB, storedBytes } from '../services/files.js';
import { endAllSessions } from '../services/sessions.js';
import { sheetMessage, sheetReady } from '../services/sheet.js';
import { spentThisMonth } from '../services/usage.js';

const idSchema = z.string().regex(/^[a-f0-9]{24}$/, 'Teacher not found.');
const statusSchema = z.object({ status: z.enum(['approved', 'blocked'], 'Choose approve or block.') });

async function sheetView(env) {
  if (!sheetReady(env)) return { connected: false };
  const [waiting, state] = await Promise.all([Result.countDocuments(PENDING), SheetState.findById('sheet')]);
  return {
    connected: true,
    url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(env.GOOGLE_SHEET_ID)}`,
    waiting,
    problem: waiting && state?.error ? sheetMessage(state.error) : null,
  };
}

export function adminRoutes(env) {
  const router = Router();
  router.use(requireAdmin);

  router.get('/teachers', async (_req, res) => {
    const teachers = await User.find({ role: 'teacher' }).sort({ createdAt: -1 });
    res.json({ teachers: teachers.map((t) => t.toPublic()) });
  });

  router.patch('/teachers/:id', async (req, res) => {
    const id = validate(idSchema, req.params.id);
    const { status } = validate(statusSchema, req.body);
    const teacher = await User.findOneAndUpdate({ _id: id, role: 'teacher' }, { status }, { returnDocument: 'after' });
    if (!teacher) throw new AppError(404, 'NOT_FOUND', 'Teacher not found.');
    if (status === 'blocked') await endAllSessions(teacher._id);
    await AuditLog.create({ actor: req.user._id, action: `teacher.${status}`, target: teacher._id });
    res.json({ teacher: teacher.toPublic() });
  });

  router.post('/teachers/:id/password', async (req, res) => {
    const teacher = await User.findOne({ _id: validate(idSchema, req.params.id), role: 'teacher' });
    if (!teacher) throw new AppError(404, 'NOT_FOUND', 'Teacher not found.');
    const password = await giveTemporaryPassword(teacher);
    await AuditLog.create({ actor: req.user._id, action: 'teacher.password', target: teacher._id });
    res.json({ password });
  });

  router.get('/usage', async (req, res) => {
    // If this is not the admin's own internet address, TRUST_PROXY is wrong and the login limits do not work well.
    const visitor = req.ip;
    const [stored, spent, recent, failed, sheet] = await Promise.all([
      storedBytes(),
      spentThisMonth(),
      Usage.find().sort({ createdAt: -1 }).limit(50).populate('test', 'className subject testNumber'),
      Job.find({ status: 'failed' }).sort({ updatedAt: -1 }).limit(20).populate('test', 'className subject testNumber'),
      sheetView(env),
    ]);
    const testName = (t) => (t ? `Class ${t.className}, ${t.subject}, Test ${t.testNumber}` : 'Deleted test');
    res.json({
      visitor,
      storedMb: Math.round(stored / MB),
      storageLimitMb: env.STORAGE_LIMIT_MB,
      spentUsd: spent,
      limitUsd: env.MONTHLY_LIMIT_USD,
      sheet,
      recent: recent.map((u) => ({ id: u.id, at: u.createdAt, purpose: u.purpose, test: testName(u.test), costUsd: u.costUsd })),
      problems: failed.map((j) => ({ id: j.id, at: j.updatedAt, test: testName(j.test), message: errorMessage(j.error, req.user) })),
    });
  });

  router.post('/sheet/retry', async (_req, res) => {
    await SheetState.updateOne({ _id: 'sheet' }, { nextAt: new Date(0) });
    res.status(204).end();
  });

  return router;
}
