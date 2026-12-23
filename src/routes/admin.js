import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, validate } from '../middleware/security.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { AppError } from '../services/errors.js';
import { endAllSessions } from '../services/sessions.js';

const idSchema = z.string().regex(/^[a-f0-9]{24}$/, 'Teacher not found.');
const statusSchema = z.object({ status: z.enum(['approved', 'blocked'], 'Choose approve or block.') });

export function adminRoutes() {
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

  return router;
}
