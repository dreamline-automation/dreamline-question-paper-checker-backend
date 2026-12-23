import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/security.js';
import { AuditLog } from '../models/AuditLog.js';
import { Result } from '../models/Result.js';
import { AppError } from '../services/errors.js';
import { makeReport } from '../services/reportFile.js';

const word = z.string().trim().max(80, 'The search text is too long.').regex(/^\P{Cc}*$/u, 'The search text is not correct.').default('');
const searchSchema = z.object({ name: word, className: word, subject: word, testNumber: word });
const PAGE = 50;

export function resultRoutes() {
  const router = Router();
  const mine = (req) => (req.user.role === 'admin' ? {} : { owner: req.user._id });
  const load = async (req) => {
    const _id = validate(z.string().regex(/^[a-f0-9]{24}$/, 'Not found.'), req.params.id);
    const result = await Result.findOne({ _id, ...mine(req) });
    if (!result) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    return result;
  };

  router.get('/', async (req, res) => {
    const search = validate(searchSchema, req.query);
    const filter = mine(req);
    for (const [name, value] of Object.entries(search)) {
      if (!value) continue;
      const safe = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // typed text is only text, never a pattern
      filter[name] = new RegExp(name === 'name' || name === 'subject' ? safe : `^${safe}$`, 'i');
    }
    const results = await Result.find(filter).sort({ approvedAt: -1 }).limit(PAGE + 1);
    res.json({ results: results.slice(0, PAGE).map((r) => r.toPublic()), more: results.length > PAGE });
  });

  router.get('/:id/report', async (req, res) => {
    const result = await load(req);
    const name = `${result.name} - ${result.subject} - Test ${result.testNumber}`.replace(/[^\p{L}\p{M}\p{N} ._-]/gu, ' ').slice(0, 120);
    res.attachment(`${name}.pdf`).type('application/pdf').send(await makeReport(result));
  });

  router.delete('/:id', async (req, res) => {
    const result = await load(req);
    await Result.deleteOne({ _id: result._id });
    await AuditLog.create({ actor: req.user._id, action: 'result.deleted', target: result._id });
    res.status(204).end();
  });

  return router;
}
