'use server';

// "Email me my matches" (SPEC 5.2, 8.3, 12). The only place a donor's email is collected, and it
// is used for this one email: the shown matches, their Why this matched lines, the Featured Tag
// on Featured placements and the disclosure line, which the quizResults template always carries.

import { headers } from 'next/headers';
import { z } from 'zod';

import { clientIp, emailRateLimiter } from '@/app/api/match/rate-limit';
import {
  EMAIL_FAILED_MESSAGE,
  EMAIL_INVALID_MESSAGE,
  EMAIL_MISSING_RESULT_MESSAGE,
  EMAIL_NOT_SET_UP_MESSAGE,
  EMAIL_RATE_LIMITED_MESSAGE,
  EMAIL_SENT_MESSAGE,
  type EmailMatchesState,
} from '@/components/match/email-state';
import { isPreviewMode } from '@/lib/data';
import { isUuid } from '@/lib/data/shared';
import { quizResults, sendEmail, siteUrl } from '@/lib/email';
import { createAdminClient } from '@/lib/supabase/admin';

import { loadMatchResults } from './load';

/** The longest address SMTP allows. */
const MAX_EMAIL_LENGTH = 254;

/** The same shape quiz_results_email_check accepts in the migrations, so a valid address saves. */
const STORED_EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const EmailSchema = z.email();

function isValidEmail(email: string): boolean {
  return (
    email.length > 0 &&
    email.length <= MAX_EMAIL_LENGTH &&
    STORED_EMAIL_SHAPE.test(email) &&
    EmailSchema.safeParse(email).success
  );
}

function failure(email: string, message: string): EmailMatchesState {
  return { status: 'error', message, detail: null, email };
}

/**
 * Record the opt-in on the quiz_results row, after the email went out, so an address is never
 * kept for an email that was not sent. quiz_results has no public write policy, so this goes
 * through the service role client (supabase/migrations, rls). A failure is logged, not shown: the
 * donor has their email either way.
 */
async function recordEmail(resultId: string, email: string): Promise<void> {
  if (isPreviewMode()) {
    // Preview mode keeps quiz results in .cache/quiz-results and the data layer has no method to
    // update one, so the address is acknowledged and not stored.
    return;
  }
  const admin = createAdminClient();
  if (!admin) {
    console.warn('[match] SUPABASE_SERVICE_ROLE_KEY is not set; the results email was not stored.');
    return;
  }
  const { error } = await admin.from('quiz_results').update({ email }).eq('id', resultId);
  if (error) console.warn('[match] Could not store the results email:', error.message);
}

export async function emailMyMatches(
  _previous: EmailMatchesState,
  formData: FormData,
): Promise<EmailMatchesState> {
  const rawEmail = formData.get('email');
  const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  if (!isValidEmail(email)) {
    return { status: 'invalid', message: EMAIL_INVALID_MESSAGE, detail: null, email };
  }

  const resultId = formData.get('resultId');
  if (typeof resultId !== 'string' || !isUuid(resultId)) {
    return failure(email, EMAIL_MISSING_RESULT_MESSAGE);
  }

  if (!emailRateLimiter().check(clientIp(await headers())).allowed) {
    return failure(email, EMAIL_RATE_LIMITED_MESSAGE);
  }

  let loaded: Awaited<ReturnType<typeof loadMatchResults>>;
  try {
    loaded = await loadMatchResults(resultId);
  } catch (error) {
    console.error(
      '[match] Could not read a quiz result for its email:',
      error instanceof Error ? error.message : String(error),
    );
    return failure(email, EMAIL_FAILED_MESSAGE);
  }
  if (!loaded || loaded.shown.length === 0) return failure(email, EMAIL_MISSING_RESULT_MESSAGE);

  const origin = siteUrl();
  const content = quizResults({
    resultsUrl: `${origin}/match/results/${loaded.result.id}`,
    matches: loaded.shown.map((card) => ({
      name: card.org.name,
      city: card.org.city_normalized ?? 'Ventura County',
      why: card.why,
      featured: card.featured,
      profileUrl: `${origin}/directory/${card.org.slug}`,
    })),
  });

  const sent = await sendEmail({ to: email, ...content });
  if ('skipped' in sent) {
    return {
      status: 'not_sent',
      message: EMAIL_NOT_SET_UP_MESSAGE,
      detail: 'Nothing was sent and your address was not stored.',
      email,
    };
  }
  if ('error' in sent) return failure(email, EMAIL_FAILED_MESSAGE);

  await recordEmail(loaded.result.id, email);
  return { status: 'sent', message: EMAIL_SENT_MESSAGE, detail: null, email };
}
