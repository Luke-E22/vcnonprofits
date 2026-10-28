import { describe, expect, it, vi } from 'vitest';
import { sendEmail, type EmailTransport, type OutgoingEmail } from './send';

vi.mock('server-only', () => ({}));

const message = {
  to: 'member@example.org',
  subject: 'Your claim for Food Share is approved',
  text: 'Body',
  html: '<p>Body</p>',
};

function fakeTransport(impl: EmailTransport['send']) {
  const send = vi.fn(impl);
  return { transport: { send } as EmailTransport, send };
}

const quiet = { info: vi.fn(), warn: vi.fn() };

describe('sendEmail', () => {
  it('skips without RESEND_API_KEY and logs the subject and recipient in development', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    const result = await sendEmail(message, {
      env: { NODE_ENV: 'development', EMAIL_FROM: 'a@b.org' },
      log,
    });
    expect(result).toEqual({ skipped: true, reason: 'RESEND_API_KEY is not set' });
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(String(log.info.mock.calls[0][0])).toContain(message.subject);
    expect(String(log.info.mock.calls[0][0])).toContain('member@example.org');
  });

  it('skips without the key in production and keeps the recipient out of the log', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    const result = await sendEmail(message, {
      env: { NODE_ENV: 'production', EMAIL_FROM: 'a@b.org' },
      log,
    });
    expect(result).toEqual({ skipped: true, reason: 'RESEND_API_KEY is not set' });
    expect(log.info).not.toHaveBeenCalled();
    expect(String(log.warn.mock.calls[0][0])).not.toContain('member@example.org');
  });

  it('sends through an injected transport with the from address from EMAIL_FROM', async () => {
    const { transport, send } = fakeTransport(async () => ({ id: 'email_1' }));
    const result = await sendEmail(message, {
      transport,
      env: { RESEND_API_KEY: 'key', EMAIL_FROM: 'Ventura County Nonprofits <hello@example.org>' },
      log: quiet,
    });
    expect(result).toEqual({ sent: true, id: 'email_1' });
    const sent = send.mock.calls[0][0] as OutgoingEmail;
    expect(sent.from).toBe('Ventura County Nonprofits <hello@example.org>');
    expect(sent.to).toEqual(['member@example.org']);
    expect(sent.subject).toBe(message.subject);
  });

  it('returns a transport error instead of throwing', async () => {
    const { transport } = fakeTransport(async () => ({ error: 'validation_error: bad from' }));
    const result = await sendEmail(message, {
      transport,
      env: { EMAIL_FROM: 'a@b.org' },
      log: quiet,
    });
    expect(result).toEqual({ error: 'validation_error: bad from' });
  });

  it('catches a throwing transport', async () => {
    const { transport } = fakeTransport(async () => {
      throw new Error('socket hang up');
    });
    await expect(
      sendEmail(message, { transport, env: { EMAIL_FROM: 'a@b.org' }, log: quiet }),
    ).resolves.toEqual({ error: 'socket hang up' });
  });

  it('refuses an empty recipient list and a missing EMAIL_FROM', async () => {
    const { transport, send } = fakeTransport(async () => ({ id: 'x' }));
    expect(
      await sendEmail(
        { ...message, to: [' '] },
        { transport, env: { EMAIL_FROM: 'a@b.org' }, log: quiet },
      ),
    ).toEqual({
      error: 'No recipient',
    });
    expect(
      await sendEmail(message, { transport, env: { RESEND_API_KEY: 'key' }, log: quiet }),
    ).toEqual({
      error: 'EMAIL_FROM is not set',
    });
    expect(send).not.toHaveBeenCalled();
  });
});
