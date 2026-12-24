// All marks are added here, by code. Nothing in this file asks the checking service.

const round = (n) => Math.round(n * 4) / 4; // smallest step: a quarter mark
const clamp = (n, max) => Math.min(Math.max(Number.isFinite(n) ? n : 0, 0), max);
const sum = (list) => list.reduce((a, b) => a + b, 0);

export function attemptMarks(attempt, maxMarks) {
  if (attempt.readable === 'no') return 0; // never guess: no marks for writing that nobody can read
  return clamp(round(sum(attempt.steps.map((s) => clamp(s.marks, clamp(s.outOf, maxMarks))))), maxMarks);
}

// The highest marks possible, counting only as many options as the student may answer.
export function maximumMarks(questions, choices) {
  const max = new Map(questions.map((q) => [q.id, q.maxMarks ?? 0]));
  const inChoice = new Set(choices.flatMap((c) => c.options.flat()));
  const fixed = sum(questions.filter((q) => !inChoice.has(q.id)).map((q) => max.get(q.id)));
  const chosen = choices.map((c) =>
    sum(c.options.map((o) => sum(o.map((id) => max.get(id) ?? 0))).sort((a, b) => b - a).slice(0, c.choose)));
  return fixed + sum(chosen);
}

const place = (a) => a.page * 1000 + a.position;
export const sortAttempts = (attempts = []) => attempts.toSorted((a, b) => place(a) - place(b));

function scoreQuestion(q, answer, review) {
  const attempts = sortAttempts(answer?.attempts);
  const valid = attempts.filter((a) => !a.crossedOut);
  // The first attempt that is not crossed out and can be read. The admin can choose another one.
  const picked = attempts[review?.picked] ?? valid.find((a) => a.readable !== 'no') ?? valid[0] ?? null;
  const flags = [];
  if (!answer) flags.push('notChecked');
  if (valid.length > 1) flags.push('answeredTwice');
  if (!valid.length && attempts.length) flags.push('onlyCrossedOut');
  if (picked?.readable === 'no') flags.push('unreadable');
  if (picked?.readable === 'partly') flags.push('partlyReadable');
  if (picked?.reviewReason) flags.push('unsure');

  const given = review?.marks ?? null; // marks typed by the admin
  const answered = picked !== null || given > 0;
  const marks = given !== null ? clamp(given, q.maxMarks) : picked ? attemptMarks(picked, q.maxMarks) : 0;
  return {
    questionId: q.id,
    label: q.label,
    maxMarks: q.maxMarks,
    topic: answer?.topic ?? null,
    status: answered ? 'counted' : 'notAttempted',
    marks,
    picked: picked ? attempts.indexOf(picked) : null,
    attempts,
    mistake: review?.mistake ?? picked?.mistake ?? '',
    correctMethod: review?.correctMethod ?? picked?.correctMethod ?? '',
    feedback: review?.feedback ?? picked?.feedback ?? '',
    changed: given !== null,
    flags,
    start: picked ? place(picked) : answered ? Number.MAX_SAFE_INTEGER : Infinity,
    preferred: Boolean(review?.preferred),
  };
}

export function scoreSheet({ questions, choices }, answers, reviews = []) {
  const found = new Map(answers.map((a) => [a.questionId, a]));
  const changes = new Map(reviews.map((r) => [r.questionId, r]));
  const rows = questions.map((q) => scoreQuestion(q, found.get(q.id), changes.get(q.id)));

  const byId = new Map(rows.map((r) => [r.questionId, r]));
  for (const choice of choices) {
    const options = choice.options.map((ids) => {
      const list = ids.map((id) => byId.get(id)).filter(Boolean);
      return { list, start: Math.min(...list.map((r) => r.start)), preferred: list.some((r) => r.preferred) };
    });
    // The admin's choice comes first, then the order in which the student wrote.
    const attempted = options.filter((o) => o.start !== Infinity).sort((a, b) => b.preferred - a.preferred || a.start - b.start);
    for (const extra of attempted.slice(choice.choose)) {
      for (const r of extra.list) Object.assign(r, { status: 'extra', marks: 0, flags: [...r.flags, 'extraAttempt'] });
    }
    if (attempted.length >= choice.choose) {
      for (const o of options.filter((x) => x.start === Infinity)) for (const r of o.list) r.status = 'notNeeded';
    }
  }

  for (const r of rows) {
    delete r.start;
    delete r.preferred;
  }
  const maximum = maximumMarks(questions, choices);
  const total = Math.min(sum(rows.map((r) => r.marks)), maximum);
  return {
    rows,
    total,
    maximum,
    percentage: maximum ? Math.round((total / maximum) * 10_000) / 100 : 0,
    // Only a note: a clearer photo could help. It never stops the report.
    hardToRead: rows.filter((r) => r.status === 'counted' && !r.changed && r.flags.some((f) => f === 'unreadable' || f === 'partlyReadable')).length,
  };
}

// Topics where the student lost a quarter of the marks or more, the weakest first.
export function topicsToImprove(rows) {
  const topics = new Map();
  for (const r of rows) {
    if (!r.topic || !['counted', 'notAttempted'].includes(r.status)) continue;
    const t = topics.get(r.topic) ?? { topic: r.topic, marks: 0, maxMarks: 0 };
    t.marks += r.marks;
    t.maxMarks += r.maxMarks;
    topics.set(r.topic, t);
  }
  return [...topics.values()]
    .filter((t) => t.marks / t.maxMarks <= 0.75)
    .sort((a, b) => a.marks / a.maxMarks - b.marks / b.maxMarks || b.maxMarks - a.maxMarks)
    .slice(0, 6);
}
