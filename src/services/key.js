import mongoose from 'mongoose';
import { Submission } from '../models/Submission.js';
import { Test } from '../models/Test.js';
import { AppError } from './errors.js';

const strip = ({ id, label, text, maxMarks, answer, marking }) => ({ id, label, text, maxMarks, answer, marking });
const plain = ({ questions, choices }) => ({ questions: questions.map(strip), choices: choices.map(({ choose, options }) => ({ choose, options })) });

export function refuseIncompleteKey(questions) {
  for (const q of questions) {
    if (!q.maxMarks) throw new AppError(400, 'NO_MARKS', `Question ${q.label} has no marks. The admin must enter them.`);
    if (!q.answer) throw new AppError(400, 'NO_ANSWER', `Question ${q.label} is not in the answer key. The admin must open the answers and enter it.`);
  }
}

// From now on, papers are checked with these answers and marks.
export async function useKey(test, draft) {
  refuseIncompleteKey(draft.questions);
  const key = plain(draft);
  const old = test.key ? plain(test.key.toObject()) : null;
  const same = new Map((old?.questions ?? []).map((q) => [q.id, JSON.stringify(q)]));
  const unchanged = key.questions.filter((q) => same.get(q.id) === JSON.stringify(q)).map((q) => q.id);
  // Only questions that changed must be checked again.
  const redo = { questionId: { $nin: unchanged } };
  await Submission.updateMany({ test: test._id }, { $pull: { answers: redo, reviews: redo } });
  // Totals may change, so approved students must be approved again.
  if (JSON.stringify(key) !== JSON.stringify(old)) await Submission.updateMany({ test: test._id }, { approvedAt: null });
  // The paper must still be the one that was read.
  await Test.updateOne(
    { _id: test._id, 'paper.ready': mongoose.trusted({ $eq: true }) },
    { 'paper.questions': draft.questions, 'paper.choices': draft.choices, key, keyConfirmed: true },
  );
}
