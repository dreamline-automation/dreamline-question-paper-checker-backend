import { setTimeout as sleep } from 'node:timers/promises';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { CheckError } from './checkErrors.js';
import { recordUsage, spentThisMonth } from './usage.js';

// What to do after an error: stop (and tell the admin), try the next model, or try again.
function sortError(err) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'BAD_KEY';
  if (err instanceof Anthropic.NotFoundError) return 'NEXT_MODEL';
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.APIConnectionError) return 'BUSY';
  if (err instanceof Anthropic.APIError) {
    if (err.status === 402 || err.type === 'billing_error') return 'NO_CREDIT';
    // No status: the answer broke off in the middle because the service was busy.
    if (!err.status || err.status >= 500 || err.status === 408 || err.status === 409) return 'BUSY';
    return 'SETUP';
  }
  return null;
}

// Returns ask(), which sends one request and gives back data in the exact shape of "schema".
// "marking" uses the cheaper models for students' answers. "giveUpAfter" stops after that many unusable answers, so the caller can ask in a cheaper way.
// "lastResort" leaves out the first (cheapest) model, because it has already failed.
export function createAsk(env, { pause = 20_000, maxRetries = 4 } = {}) {
  const client = env.ANTHROPIC_API_KEY
    ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, authToken: null, maxRetries }) // waits longer before each retry
    : null;

  return async function ask({ purpose, schema, check, system, content, effort, signal, marking, giveUpAfter, lastResort, ...info }) {
    if (!client) throw new CheckError('NO_KEY');
    const { type, schema: shape } = zodOutputFormat(schema);
    let problem = lastResort ? 'BAD_OUTPUT' : 'BUSY';
    let unusable = 0;

    for (const model of (marking ? env.MARK_MODELS : env.CHECK_MODELS).slice(lastResort ? 1 : 0)) {
      for (let round = 1; round <= 2; round++) {
        if ((await spentThisMonth()) >= env.MONTHLY_LIMIT_USD) throw new CheckError('LIMIT');
        let message;
        try {
          message = await client.messages
            .stream(
              {
                model,
                max_tokens: 64_000,
                system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
                messages: [{ role: 'user', content }],
                output_config: { effort, format: { type, schema: shape } },
              },
              { signal },
            )
            .finalMessage();
        } catch (err) {
          signal?.throwIfAborted();
          const kind = sortError(err);
          if (!kind) throw err;
          console.error(`Checking request failed (${purpose}, ${model}):`, err.status ?? '', err.message);
          if (['BAD_KEY', 'NO_CREDIT', 'SETUP'].includes(kind)) throw new CheckError(kind);
          if (kind === 'NEXT_MODEL') {
            problem = 'SETUP';
            break;
          }
          problem = 'BUSY';
          if (round === 1) await sleep(pause, undefined, { signal });
          continue;
        }

        let data = null;
        if (message.stop_reason === 'end_turn') data = readAnswer(message, schema, check);
        await recordUsage(model, message.usage, { ...info, purpose, result: data ? 'ok' : `unusable: ${message.stop_reason}` });
        if (data) return data;
        console.error(`Checking answer was not usable (${purpose}, ${model}): ${message.stop_reason}`);
        problem = 'BAD_OUTPUT';
        unusable++;
        if (giveUpAfter && (unusable >= giveUpAfter || message.stop_reason === 'refusal')) throw new CheckError(problem);
        if (message.stop_reason === 'refusal') break; // the same model would refuse again
      }
    }
    throw new CheckError(problem);
  };
}

function readAnswer(message, schema, check) {
  try {
    const data = schema.parse(JSON.parse(message.content.findLast((b) => b.type === 'text').text));
    return !check || check(data) ? data : null;
  } catch {
    return null;
  }
}
