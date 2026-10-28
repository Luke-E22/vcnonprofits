// Sending through Resend. A missing key skips, a Resend failure is returned, never thrown, so a
// webhook or a route never fails because of an email.
//
// 'server-only' makes the build fail if this module, or the barrel that re-exports it beside the
// templates, is ever pulled into a client component. Tests mock it, as session.test.ts does.

import 'server-only';

import { Resend } from 'resend';

export type EmailMessage = {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
};

export type OutgoingEmail = EmailMessage & { from: string };

export type TransportResult =
  { id: string | null; error?: undefined } | { id?: undefined; error: string };

/** Anything that can deliver one email. Tests inject a fake; production uses Resend. */
export interface EmailTransport {
  send(email: OutgoingEmail): Promise<TransportResult>;
}

export type SendEmailResult =
  { sent: true; id: string | null } | { skipped: true; reason: string } | { error: string };

export type EmailEnv = {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  NODE_ENV?: string;
};

export type SendEmailOptions = {
  transport?: EmailTransport;
  env?: EmailEnv;
  log?: Pick<Console, 'info' | 'warn'>;
};

export function createResendTransport(apiKey: string): EmailTransport {
  const client = new Resend(apiKey);
  return {
    async send(email) {
      const { data, error } = await client.emails.send({
        from: email.from,
        to: email.to,
        subject: email.subject,
        text: email.text,
        html: email.html,
        replyTo: email.replyTo,
      });
      if (error) return { error: `${error.name}: ${error.message}` };
      return { id: data?.id ?? null };
    },
  };
}

function recipients(to: string | string[]): string[] {
  return (Array.isArray(to) ? to : [to]).map((address) => address.trim()).filter(Boolean);
}

/**
 * Send one email. Without RESEND_API_KEY it logs the subject and recipient in development and
 * returns { skipped: true }. Transport errors come back as { error } and are never thrown.
 */
export async function sendEmail(
  message: EmailMessage,
  options: SendEmailOptions = {},
): Promise<SendEmailResult> {
  const env = options.env ?? (process.env as EmailEnv);
  const log = options.log ?? console;
  const to = recipients(message.to);
  if (to.length === 0) return { error: 'No recipient' };

  const apiKey = env.RESEND_API_KEY?.trim();
  if (!options.transport && !apiKey) {
    if (env.NODE_ENV !== 'production') {
      log.info(
        `[email] Skipped, RESEND_API_KEY is not set. "${message.subject}" to ${to.join(', ')}`,
      );
    } else {
      log.warn('[email] Skipped, RESEND_API_KEY is not set.');
    }
    return { skipped: true, reason: 'RESEND_API_KEY is not set' };
  }

  const from = env.EMAIL_FROM?.trim();
  if (!from) return { error: 'EMAIL_FROM is not set' };

  try {
    const transport = options.transport ?? createResendTransport(apiKey as string);
    const result = await transport.send({ ...message, to, from });
    if (result.error !== undefined) {
      log.warn(`[email] Send failed for "${message.subject}": ${result.error}`);
      return { error: result.error };
    }
    return { sent: true, id: result.id };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Send failed';
    log.warn(`[email] Send failed for "${message.subject}": ${reason}`);
    return { error: reason };
  }
}
