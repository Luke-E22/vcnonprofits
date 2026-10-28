// The body POST /api/match accepts, checked against the question bank (SPEC 6.1, 6.5): every
// question the answers make visible is answered with one of its own option ids, and nothing else
// is sent. Question 2 (the city) counts only after "My city" on question 1.

import { z } from 'zod';

import { isQuestionVisible, QUESTION_BANK, questionById, type Answers } from '@/lib/match';

/** Longest question or option id the bank uses is well under these; anything longer is junk. */
const MAX_QUESTION_ID_LENGTH = 16;
const MAX_OPTION_ID_LENGTH = 64;

function issue(ctx: z.RefinementCtx, questionId: string, message: string) {
  ctx.addIssue({ code: 'custom', path: ['answers', questionId], message });
}

/** The issues with a set of answers, as plain sentences. Empty when the answers are complete. */
export function answerIssues(answers: Readonly<Answers>): Array<{ id: string; message: string }> {
  const issues: Array<{ id: string; message: string }> = [];
  for (const [questionId, optionId] of Object.entries(answers)) {
    const question = questionById(questionId);
    if (!question) {
      issues.push({ id: questionId, message: `${questionId} is not a question in the bank.` });
      continue;
    }
    if (!isQuestionVisible(question, answers)) {
      issues.push({ id: questionId, message: `${questionId} does not apply to these answers.` });
      continue;
    }
    if (!question.options.some((option) => option.id === optionId)) {
      issues.push({ id: questionId, message: `${questionId} has no option ${optionId}.` });
    }
  }
  for (const question of QUESTION_BANK) {
    if (isQuestionVisible(question, answers) && !Object.hasOwn(answers, question.id)) {
      issues.push({ id: question.id, message: `${question.id} is not answered.` });
    }
  }
  return issues;
}

export const MatchRequestSchema = z
  .strictObject({
    answers: z.record(
      z.string().min(1).max(MAX_QUESTION_ID_LENGTH),
      z.string().min(1).max(MAX_OPTION_ID_LENGTH),
    ),
  })
  .superRefine(({ answers }, ctx) => {
    for (const { id, message } of answerIssues(answers)) issue(ctx, id, message);
  });

export type MatchRequest = z.infer<typeof MatchRequestSchema>;
