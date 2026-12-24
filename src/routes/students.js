import { Router } from 'express';
import { createSheet, sheetReady } from '../services/sheet.js';

const MINUTE = 60_000;

// The student list of the academy's Google Sheet, so that staff choose a student and do not type names.
export function studentRoutes(env) {
  const router = Router();
  const sheet = sheetReady(env) ? createSheet(env) : null;
  let saved = { students: [], until: 0 };
  let loading = null;

  const load = async () => {
    try {
      saved = { students: await sheet.students(), until: Date.now() + 5 * MINUTE };
    } catch (err) {
      console.error('The student list was not read from the Google Sheet:', err.message);
      saved = { students: saved.students, until: Date.now() + MINUTE / 2 }; // names can still be typed
    }
  };

  router.get('/', async (_req, res) => {
    if (sheet && saved.until <= Date.now()) {
      loading ??= load().finally(() => { loading = null; });
      await loading;
    }
    res.json({ students: saved.students });
  });
  return router;
}
