import { describe, expect, it } from 'vitest';
import { attemptMarks, maximumMarks, scoreSheet } from '../src/services/score.js';

const q = (id, maxMarks = 4) => ({ id, label: id, maxMarks });
const attempt = (marks, over = {}) => ({ page: 1, position: 10, crossedOut: false, readable: 'yes', reviewReason: null, steps: [{ outOf: 4, marks }], ...over });
const answer = (questionId, ...attempts) => ({ questionId, attempts });
const row = (r, id) => r.rows.find((x) => x.questionId === id);

describe('marks', () => {
  it('never go above the maximum or below zero', () => {
    expect(attemptMarks(attempt(0, { steps: [{ outOf: 4, marks: 99 }, { outOf: 4, marks: 4 }] }), 4)).toBe(4);
    expect(attemptMarks(attempt(0, { steps: [{ outOf: 100, marks: 100 }] }), 4)).toBe(4);
    expect(attemptMarks(attempt(0, { steps: [{ outOf: 2, marks: -5 }, { outOf: -3, marks: 2 }, { outOf: 2, marks: 1.5 }] }), 4)).toBe(1.5);
    expect(attemptMarks(attempt(0, { steps: [{ outOf: 2, marks: NaN }] }), 4)).toBe(0);
  });
  it('are never given for an answer that cannot be read', () => {
    const r = scoreSheet({ questions: [q('q1')], choices: [] }, [answer('q1', attempt(4, { readable: 'no' }))]);
    expect(row(r, 'q1')).toMatchObject({ marks: 0, flags: ['unreadable'] });
    expect(r).toMatchObject({ total: 0, hardToRead: 1 });
    const again = scoreSheet({ questions: [q('q1')], choices: [] }, [answer('q1', attempt(4, { readable: 'no' }), attempt(3, { page: 2 }))]);
    expect(row(again, 'q1')).toMatchObject({ marks: 3, picked: 1 });
  });
  it('adds up total and percentage', () => {
    const r = scoreSheet({ questions: [q('q1'), q('q2'), q('q3', 1)], choices: [] }, [answer('q1', attempt(2.5)), answer('q2'), answer('q3', attempt(1))]);
    expect(r).toMatchObject({ total: 3.5, maximum: 9, percentage: 38.89, hardToRead: 0 });
    expect(row(r, 'q2').status).toBe('notAttempted');
  });
});

describe('same question answered twice', () => {
  it('counts the first one that is not crossed out, and flags it', () => {
    const first = attempt(4, { page: 1, crossedOut: true });
    const second = attempt(1, { page: 2 });
    const third = attempt(3, { page: 3 });
    const r = scoreSheet({ questions: [q('q1')], choices: [] }, [answer('q1', third, first, second)]);
    expect(row(r, 'q1')).toMatchObject({ marks: 1, picked: 1, flags: ['answeredTwice'] });
    expect(r.total).toBe(1);
  });
  it('gives nothing for only crossed-out work, but tells the teacher', () => {
    const r = scoreSheet({ questions: [q('q1')], choices: [] }, [answer('q1', attempt(4, { crossedOut: true }))]);
    expect(row(r, 'q1')).toMatchObject({ marks: 0, status: 'notAttempted', flags: ['onlyCrossedOut'] });
  });
});

describe('choices', () => {
  const questions = [q('q1'), q('q2'), q('q3'), q('q4')];
  it('counts the maximum only for the questions that must be answered', () => {
    expect(maximumMarks(questions, [{ choose: 1, options: [['q3'], ['q4']] }])).toBe(12);
    expect(maximumMarks(questions, [{ choose: 2, options: [['q1'], ['q2'], ['q3'], ['q4']] }])).toBe(8);
    expect(maximumMarks(questions, [{ choose: 1, options: [['q1', 'q2'], ['q3']] }])).toBe(12);
  });
  it('does not count extra attempts, in the order they were written', () => {
    const r = scoreSheet({ questions, choices: [{ choose: 2, options: [['q1'], ['q2'], ['q3'], ['q4']] }] }, [
      answer('q1', attempt(4, { page: 3 })), answer('q2'), answer('q3', attempt(1, { page: 1 })), answer('q4', attempt(2, { page: 2 })),
    ]);
    expect(row(r, 'q1')).toMatchObject({ status: 'extra', marks: 0, flags: ['extraAttempt'] });
    expect(row(r, 'q2').status).toBe('notNeeded');
    expect(r).toMatchObject({ total: 3, maximum: 8 });
  });
});
