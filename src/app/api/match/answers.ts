// The body POST /api/match accepts, checked against the question bank (SPEC 6.1, 6.5): every
// question is answered with one of its own option ids, and nothing else is sent. Since version 2
// of the bank that includes the city question (q2) for every donor, "Outside the county" among
// its options, so a body without q2 is refused. The rules live in answerIssues
// (src/lib/match/questions.ts), which the admin preview of a pasted answer set shares.

import { z } from 'zod';

import { answerIssues } from '@/lib/match';

/** Longest question or option id the bank uses is well under these; anything longer is junk. */
const MAX_QUESTION_ID_LENGTH = 16;
const MAX_OPTION_ID_LENGTH = 64;

function issue(ctx: z.RefinementCtx, questionId: string, message: string) {
  ctx.addIssue({ code: 'custom', path: ['answers', questionId], message });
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
