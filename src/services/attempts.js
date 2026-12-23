import { Attempt } from '../models/Attempt.js';
import { AppError } from './errors.js';

// Counts the attempt first and checks afterwards, so many requests at once cannot slip through.
export async function countAttempt(key, max, minutes) {
  const now = new Date();
  const fresh = new Date(now.getTime() + minutes * 60_000);
  const active = { $gt: ['$expiresAt', now] };
  const update = [
    {
      $set: {
        count: { $cond: [active, { $add: ['$count', 1] }, 1] },
        expiresAt: { $cond: [active, '$expiresAt', fresh] },
      },
    },
  ];
  const run = () =>
    Attempt.findOneAndUpdate({ _id: key }, update, { upsert: true, returnDocument: 'after', updatePipeline: true });
  // Two first attempts at the same moment can clash once; the second try then succeeds.
  const doc = await run().catch((err) => (err.code === 11000 ? run() : Promise.reject(err)));
  if (doc.count > max) {
    const wait = Math.max(1, Math.ceil((doc.expiresAt - now) / 60_000));
    throw new AppError(429, 'TOO_MANY', `Too many attempts. Please try again after ${wait} minute${wait > 1 ? 's' : ''}.`);
  }
}

export const clearAttempts = (key) => Attempt.deleteOne({ _id: key });
