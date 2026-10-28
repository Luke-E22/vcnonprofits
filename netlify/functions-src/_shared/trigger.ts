// What the four scheduled functions share. Netlify runs a scheduled function on the published
// production deploy only, for at most 30 seconds, so each one does nothing but start its
// background function: a POST to /.netlify/functions/<name> on the site, with the CRON_SECRET
// bearer header the background function checks. Netlify answers 202 as soon as the background
// function is invoked, and the scheduled function answers 202 after that. Any other answer, a
// network failure or a missing secret or site address is logged and answered 500 or 502, so the
// run shows as failed in the function log.
//
// Nothing here imports from src: a scheduled function stays a few lines once bundled.

import type { Context } from '@netlify/functions';

/** How long the POST may take; Netlify answers a background invocation at once. */
export const TRIGGER_TIMEOUT_MS = 10_000;

function answer(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status });
}

/**
 * POST to the background function `name` on the site this scheduled function belongs to and
 * answer 202 once it accepted the run.
 */
export async function startBackgroundFunction(
  name: string,
  context: Pick<Context, 'site'> | undefined,
): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error(`[${name}] not started: CRON_SECRET is not set for functions`);
    return answer(500, { ok: false, error: 'CRON_SECRET is not set for functions.' });
  }
  const base = context?.site?.url || process.env.URL;
  if (!base) {
    console.error(`[${name}] not started: the site address is unknown`);
    return answer(500, { ok: false, error: 'The site address is unknown.' });
  }

  const target = new URL(`/.netlify/functions/${name}`, base);
  let response: Response;
  try {
    response = await globalThis.fetch(target, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
      // A redirect is answered, not followed, so the secret only ever goes to the site itself.
      redirect: 'manual',
      signal: AbortSignal.timeout(TRIGGER_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[${name}] not started: ${message}`);
    return answer(502, { ok: false, function: name, error: message });
  }

  if (response.status < 200 || response.status > 299) {
    console.error(`[${name}] not started: the background function answered ${response.status}`);
    return answer(502, { ok: false, function: name, status: response.status });
  }
  console.log(`[${name}] started (${response.status})`);
  return answer(202, { ok: true, function: name, status: response.status });
}
