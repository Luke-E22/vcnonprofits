import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const sendEmailMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email')>()),
  sendEmail: sendEmailMock,
}));

const runImportMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/irs/run-import', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/irs/run-import')>()),
  runImport: runImportMock,
}));

import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import { notifyHiddenProfile } from './notify';
import { SupabaseImportStore, type HiddenOrganization, type RunImportOptions } from './run-import';

describe('notifyHiddenProfile', () => {
  const organization: HiddenOrganization = {
    ein: '100000001',
    name: 'Oxnard Learning Center',
    email: 'director@example.org',
    reason: 'revoked',
  };

  beforeEach(() => {
    sendEmailMock.mockReset();
    runImportMock.mockReset();
  });

  it('sends the SPEC 12 notice to the member and reports whether it went out', async () => {
    sendEmailMock.mockResolvedValueOnce({ sent: true, id: 'em_1' });
    expect(await notifyHiddenProfile(organization)).toBe(true);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const message = sendEmailMock.mock.calls[0][0] as {
      to: string;
      subject: string;
      text: string;
      html: string;
    };
    expect(message.to).toBe('director@example.org');
    expect(message.subject).toBe('Your profile for Oxnard Learning Center is hidden for now');
    expect(message.text).toContain('no longer lists Oxnard Learning Center as active');
    expect(message.text).toContain('Nothing was deleted');

    sendEmailMock.mockResolvedValueOnce({ skipped: true, reason: 'RESEND_API_KEY is not set' });
    expect(await notifyHiddenProfile(organization)).toBe(false);
    sendEmailMock.mockResolvedValueOnce({ error: 'boom' });
    expect(await notifyHiddenProfile(organization)).toBe(false);
  });

  it('sends the same notice for an organization the file no longer lists', async () => {
    sendEmailMock.mockResolvedValueOnce({ sent: true, id: 'em_2' });
    expect(await notifyHiddenProfile({ ...organization, reason: 'unknown' })).toBe(true);
    const message = sendEmailMock.mock.calls[0][0] as { to: string; subject: string };
    expect(message.subject).toBe('Your profile for Oxnard Learning Center is hidden for now');
  });

  it('sends nothing when the member has no email', async () => {
    expect(await notifyHiddenProfile({ ...organization, email: null })).toBe(false);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('is the one copy the cron route and the admin Data screen share', async () => {
    const imports = await import('@/lib/admin/imports');
    expect('notifyHiddenProfile' in imports).toBe(false);

    // The Data screen's manual refresh hands runImport this notifier, as the cron route does.
    runImportMock.mockResolvedValueOnce({ counts: {}, hidden: [] });
    await imports.runIrsRefresh({} as AdminSupabaseClient);
    expect(runImportMock).toHaveBeenCalledTimes(1);
    const options = runImportMock.mock.calls[0][0] as RunImportOptions;
    expect(options.mode).toBe('refresh');
    expect(options.dryRun).toBe(false);
    expect(options.fresh).toBe(true);
    expect(options.store).toBeInstanceOf(SupabaseImportStore);
    expect(options.notify).toBe(notifyHiddenProfile);
  });
});
