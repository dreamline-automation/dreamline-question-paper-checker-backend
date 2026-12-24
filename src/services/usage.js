import { Usage } from '../models/Usage.js';

// US dollars per 1 million tokens. Update this when prices change.
const PRICES = {
  'claude-sonnet-5-6': { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  'claude-opus-5-6': { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  'claude-haiku-5-5': { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
};
// This model costs 5 times as much when one request is longer than 100,000 tokens.
const LONG = { 'claude-haiku-5-5': { above: 100_000, times: 5 } };
// A model without a known price is counted at a high price, so the limit is never passed silently.
const UNKNOWN = { input: 10, cacheWrite: 12.5, cacheRead: 1, output: 50 };

export function costOf(model, usage) {
  const p = PRICES[model] ?? UNKNOWN;
  const sent = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const times = sent > LONG[model]?.above ? LONG[model].times : 1;
  return (
    (times * ((usage.input_tokens ?? 0) * p.input +
      (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
      (usage.output_tokens ?? 0) * p.output)) / 1_000_000
  );
}

export const currentMonth = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(date).slice(0, 7);

export async function spentThisMonth() {
  const [row] = await Usage.aggregate([
    { $match: { month: currentMonth() } },
    { $group: { _id: null, total: { $sum: '$costUsd' } } },
  ]);
  return row?.total ?? 0;
}

export const recordUsage = (model, usage, info) =>
  Usage.create({
    ...info,
    month: currentMonth(),
    model,
    inputTokens: usage.input_tokens,
    cacheWriteTokens: usage.cache_creation_input_tokens,
    cacheReadTokens: usage.cache_read_input_tokens,
    outputTokens: usage.output_tokens,
    costUsd: costOf(model, usage),
  });
