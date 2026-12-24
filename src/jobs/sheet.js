import mongoose from 'mongoose';
import { Result } from '../models/Result.js';
import { SheetState } from '../models/SheetState.js';

const { trusted } = mongoose;
const MINUTE = 60_000;
const BATCH = 50;
export const PENDING = { sheetSaved: trusted({ $ne: true }) };

export const resultExists = async (id) => mongoose.isValidObjectId(id) && Boolean(await Result.exists({ _id: id }));

// Sends approved results to the Google Sheet. Only one server does this at a time, so no row is added twice.
export async function syncSheet(sheet) {
  if (!(await Result.exists(PENDING))) return false;
  const now = new Date();
  const free = { busyUntil: trusted({ $lte: now }), nextAt: trusted({ $lte: now }) };
  await SheetState.updateOne({ _id: 'sheet' }, {}, { upsert: true, setDefaultsOnInsert: true }).catch((err) => {
    if (err.code !== 11000) throw err;
  });
  const busyUntil = new Date(now.getTime() + 5 * MINUTE);
  const state = await SheetState.findOneAndUpdate({ _id: 'sheet', ...free }, { busyUntil });
  if (!state) return false;

  const results = await Result.find(PENDING).sort({ approvedAt: 1 }).limit(BATCH).populate('owner', 'name');
  try {
    await sheet.save(await Promise.all(results.map(async (r) => ({
      result: r,
      owner: r.owner?.name ?? '',
      siblings: (await Result.distinct('_id', { test: r.test, _id: trusted({ $ne: r._id }) })).map(String), // other students of this test
    }))));
  } catch (err) {
    console.error('Google Sheet was not updated, will try again:', err.message);
    const wait = Math.min(MINUTE * 2 ** state.tries, 60 * MINUTE);
    await SheetState.updateOne({ _id: 'sheet' }, {
      busyUntil: new Date(0), nextAt: new Date(Date.now() + wait), tries: Math.min(state.tries + 1, 10), error: err.code ?? 'BUSY',
    });
    return false;
  }
  // A result approved again meanwhile has a newer time, so it stays waiting for its new marks.
  for (const r of results) await Result.updateOne({ _id: r._id, approvedAt: r.approvedAt }, { sheetSaved: true });
  await SheetState.updateOne({ _id: 'sheet' }, { busyUntil: new Date(0), tries: 0, $unset: { error: 1 } });
  return true;
}
