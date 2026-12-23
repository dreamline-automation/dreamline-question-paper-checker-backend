// All marks are added here, by code. Nothing in this file asks the checking service.

const round = (n) => Math.round(n * 4) / 4; // smallest step: a quarter mark
const clamp = (n, max) => Math.min(Math.max(Number.isFinite(n) ? n : 0, 0), max);
const sum = (list) => list.reduce((a, b) => a + b, 0);

export function attemptMarks(attempt, maxMarks) {
  if (attempt.readable === 'no') return null; // never guess: the teacher decides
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

export function scoreSheet({ questions, choices }, answers) {
  const found = new Map(answers.map((a) => [a.questionId, a]));
  const rows = questions.map((q) => {
    const answer = found.get(q.id);
    const attempts = (answer?.attempts ?? []).toSorted((a, b) => place(a) - place(b));
    const valid = attempts.filter((a) => !a.crossedOut);
    const picked = valid[0] ?? null; // default: the first attempt that is not crossed out
    const flags = [];
    if (!answer) flags.push('notChecked');
    if (valid.length > 1) flags.push('answeredTwice');
    if (!valid.length && attempts.length) flags.push('onlyCrossedOut');
    if (picked?.readable === 'no') flags.push('unreadable');
    if (picked?.readable === 'partly') flags.push('partlyReadable');
    if (picked?.reviewReason) flags.push('unsure');
    return {
      questionId: q.id,
      label: q.label,
      maxMarks: q.maxMarks,
      status: picked ? 'counted' : 'notAttempted',
      marks: picked ? attemptMarks(picked, q.maxMarks) : 0,
      picked: picked ? attempts.indexOf(picked) : null,
      attempts,
      flags,
    };
  });

  const byId = new Map(rows.map((r) => [r.questionId, r]));
  for (const choice of choices) {
    const options = choice.options.map((ids) => {
      const list = ids.map((id) => byId.get(id)).filter(Boolean);
      const starts = list.filter((r) => r.picked !== null).map((r) => place(r.attempts[r.picked]));
      return { list, start: Math.min(...starts) };
    });
    const attempted = options.filter((o) => o.start !== Infinity).sort((a, b) => a.start - b.start);
    // Extra attempts are not counted. The ones written first are kept.
    for (const extra of attempted.slice(choice.choose)) {
      for (const r of extra.list) Object.assign(r, { status: 'extra', marks: 0, flags: [...r.flags, 'extraAttempt'] });
    }
    if (attempted.length >= choice.choose) {
      for (const o of options.filter((x) => x.start === Infinity)) for (const r of o.list) r.status = 'notNeeded';
    }
  }

  const maximum = maximumMarks(questions, choices);
  const total = Math.min(sum(rows.map((r) => r.marks ?? 0)), maximum);
  return {
    rows,
    total,
    maximum,
    percentage: maximum ? Math.round((total / maximum) * 10_000) / 100 : 0,
    needsReview: rows.filter((r) => r.flags.length).length,
  };
}
