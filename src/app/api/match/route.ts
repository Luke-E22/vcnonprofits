// POST /api/match (SPEC 3, 5.2, 6.6): answers in, a saved quiz result out. Scoring happens here,
// on the server, over every eligible organization; the client only ever sees the result id.
//
// Body: { "answers": { "q2": "ventura", "q1": "across_county", "q3": "culture", ... } }, an answer
//       to every question in the bank, the city question (q2) included.
// 201: { "id": "<quiz_results uuid>" }. The saved row holds the shown ids, then the five more, and
//      shown_count, the number of shown ids.
// 400: the body is not JSON, or the answers do not fit the question bank.
// 429: more than 30 quizzes a minute from one address (best effort, see rate-limit.ts).
// 500: scoring or saving failed. The message is plain; the details go to the server log only.

import { data } from '@/lib/data';
import { QUESTION_BANK_VERSION, runMatch } from '@/lib/match';

import { MatchRequestSchema } from './answers';
import {
  INVALID_ANSWERS_MESSAGE,
  MATCH_FAILED_MESSAGE,
  MAX_BODY_LENGTH,
  RATE_LIMITED_MESSAGE,
} from './messages';
import { clientIp, matchRateLimiter } from './rate-limit';
import { readMatchSettings } from './settings';

// The preview backend reads data/fixtures and writes .cache/quiz-results from disk.
export const runtime = 'nodejs';

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

export async function POST(request: Request): Promise<Response> {
  const limit = matchRateLimiter().check(clientIp(request.headers));
  if (!limit.allowed) {
    return json({ error: RATE_LIMITED_MESSAGE }, 429, {
      'Retry-After': String(limit.retryAfterSeconds),
    });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_LENGTH) return json({ error: INVALID_ANSWERS_MESSAGE }, 400);
    body = JSON.parse(raw);
  } catch {
    return json({ error: INVALID_ANSWERS_MESSAGE }, 400);
  }

  const parsed = MatchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return json(
      {
        error: INVALID_ANSWERS_MESSAGE,
        issues: parsed.error.issues.map((issue) => issue.message),
      },
      400,
    );
  }

  try {
    const { answers } = parsed.data;
    const [settings, candidates] = await Promise.all([
      readMatchSettings(data),
      data.getMatchCandidates(),
    ]);
    const run = runMatch(answers, candidates, settings);
    const { id } = await data.saveQuizResult({
      answers,
      donorVector: { ...run.donor.vector },
      // The shown results, then the five more, in display order (SPEC 6.6 step 6).
      resultOrgIds: [...run.resultOrgIds, ...run.more.map((entry) => entry.org.id)],
      featuredOrgIds: [...run.featuredOrgIds],
      email: null,
      questionBankVersion: QUESTION_BANK_VERSION,
      // Where the shown results end and the five more begin, so the results page splits the list
      // as it was assembled, whatever match.results_count says later.
      shownCount: run.resultOrgIds.length,
    });
    return json({ id }, 201);
  } catch (error) {
    console.error(
      '[match] Scoring or saving a quiz result failed:',
      error instanceof Error ? error.message : String(error),
    );
    return json({ error: MATCH_FAILED_MESSAGE }, 500);
  }
}
