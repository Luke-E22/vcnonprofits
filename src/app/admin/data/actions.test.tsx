// Run the IRS refresh now on both sides of the deploy context: on a Netlify deploy (production or
// preview) it claims the run in the import log, starts the irs-refresh-background function and
// says the counts will reach the import log, and it refuses a second start while a refresh runs;
// in local development it runs the refresh inline and reports the counts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
  revalidatePath: vi.fn(),
  deployContext: vi.fn(() => 'development'),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/env/deploy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/env/deploy')>()),
  deployContext: mocks.deployContext,
}));
vi.mock('@/config/site', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config/site')>();
  return { ...actual, site: { ...actual.site, url: 'https://vcnonprofits.example.org' } };
});
vi.mock('@/lib/irs/run-import', () => ({
  runImport: vi.fn(),
  SupabaseImportStore: class {},
  ImportRefusedError: class extends Error {},
}));

import { fakeSupabase, type RecordedCall } from '@/lib/admin/test-helpers';
import { IRS_REFRESH_RUNNING_NOTE } from '@/lib/jobs/irs-refresh';
import { importLogTable, runRowId } from '@/lib/jobs/test-helpers';
import {
  IRS_REFRESH_FUNCTION_PATH,
  irsRefreshRunsInBackground,
  startIrsRefreshInBackground,
} from '@/lib/admin/imports';
import { runImport } from '@/lib/irs/run-import';

import { runIrsRefreshNow } from './actions';
import AdminDataPage from './page';

const ADMIN = { id: '99999999-9999-4999-8999-999999999999', role: 'admin' };
const SECRET = 'cron-secret-for-tests';
const FUNCTION_URL = 'https://vcnonprofits.example.org/.netlify/functions/irs-refresh-background';
const ORIGINAL_SECRET = process.env.CRON_SECRET;

const MINUTE = 60 * 1000;

let table = importLogTable();

function respond(call: RecordedCall) {
  if (call.kind === 'query' && call.table === 'import_review') return { data: [], count: 0 };
  return table.respond(call);
}

let fake = fakeSupabase(respond);
let fetchMock: ReturnType<typeof vi.fn>;

/** A run row in the import log, started this many minutes ago. */
function runningSince(minutes: number) {
  table = importLogTable([
    {
      id: runRowId(500),
      started_at: new Date(Date.now() - minutes * MINUTE).toISOString(),
      note: IRS_REFRESH_RUNNING_NOTE,
    },
  ]);
}

beforeEach(() => {
  table = importLogTable();
  fake = fakeSupabase(respond);
  mocks.requireAdmin.mockResolvedValue(ADMIN);
  mocks.createAdminClient.mockReturnValue(fake.client);
  mocks.revalidatePath.mockReset();
  mocks.deployContext.mockReturnValue('development');
  vi.mocked(runImport).mockReset();
  fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetchMock);
  process.env.CRON_SECRET = SECRET;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

describe('the deploy context', () => {
  it('runs the refresh in the background on every Netlify deploy and inline on a laptop', () => {
    for (const [context, background] of [
      ['production', true],
      ['preview', true],
      ['development', false],
    ] as const) {
      mocks.deployContext.mockReturnValue(context);
      expect(irsRefreshRunsInBackground(), context).toBe(background);
    }
  });
});

describe('Run the IRS refresh now on a Netlify deploy', () => {
  beforeEach(() => {
    mocks.deployContext.mockReturnValue('production');
  });

  it('starts the background function with the secret and says where the counts will appear', async () => {
    const state = await runIrsRefreshNow();
    expect(state).toMatchObject({
      status: 'ok',
      message:
        'The refresh started. Its counts will appear in the import log within a few minutes.',
      details: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [target, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(target)).toBe(FUNCTION_URL);
    expect(IRS_REFRESH_FUNCTION_PATH).toBe('/.netlify/functions/irs-refresh-background');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      authorization: `Bearer ${SECRET}`,
      'content-type': 'application/json',
    });
    expect(init.redirect).toBe('manual');
    // The function runs under the run row the action claimed, and removes it when it ends.
    expect(JSON.parse(String(init.body))).toEqual({ runId: runRowId(1) });
    expect(table.rows).toMatchObject([
      { id: runRowId(1), source: 'irs_bmf', finished_at: null, note: IRS_REFRESH_RUNNING_NOTE },
    ]);
    // Nothing runs in the action itself: no import, and no write but the run row.
    expect(runImport).not.toHaveBeenCalled();
    expect(fake.writes()).toEqual(['insert import_logs']);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/data');
  });

  it('refuses a second start while the first refresh runs', async () => {
    expect((await runIrsRefreshNow()).status).toBe('ok');
    const second = await runIrsRefreshNow();
    expect(second.status).toBe('error');
    expect(second.message).toMatch(
      /^A refresh is already running\. It started [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M P[DS]T, and its counts will appear in the import log when it finishes\.$/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(table.rows).toHaveLength(1);
  });

  it('refuses while a run row from the schedule is younger than 20 minutes, and starts after', async () => {
    runningSince(19);
    expect((await runIrsRefreshNow()).message).toMatch(/^A refresh is already running\./);
    expect(fetchMock).not.toHaveBeenCalled();

    runningSince(21);
    expect((await runIrsRefreshNow()).status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('starts nothing when the import log cannot be read', async () => {
    table.failNext('select', 'permission denied');
    expect(await runIrsRefreshNow()).toMatchObject({
      status: 'error',
      message: 'The refresh did not start.',
      details: ['Could not read the import log: permission denied'],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts it on a deploy preview too', async () => {
    mocks.deployContext.mockReturnValue('preview');
    expect((await runIrsRefreshNow()).status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runImport).not.toHaveBeenCalled();
  });

  it('says the refresh did not start when the function refuses, is unreachable or redirects', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
    expect(await runIrsRefreshNow()).toMatchObject({
      status: 'error',
      message: 'The refresh did not start.',
      details: ['The background function answered 401.'],
    });
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await runIrsRefreshNow()).toMatchObject({
      status: 'error',
      details: ['The background function could not be reached: fetch failed'],
    });
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 301, headers: { location: 'https://elsewhere.example' } }),
    );
    expect((await runIrsRefreshNow()).details).toEqual(['The background function answered 301.']);
    expect(runImport).not.toHaveBeenCalled();
    // Each failed start removed its run row, so the next click could start.
    expect(table.rows).toEqual([]);
    expect(fake.writes()).toEqual(
      Array(3).fill(['insert import_logs', 'delete import_logs']).flat(),
    );
  });

  it('keeps the run row when the function does not answer in time, since it may have started', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'));
    expect(await runIrsRefreshNow()).toMatchObject({
      status: 'error',
      message:
        'The background function did not answer within 10 seconds, so the refresh may have started. The import log shows it as not finished until it ends; if no counts appear within 20 minutes, run it again.',
      details: [],
    });
    expect(table.rows).toHaveLength(1);
    expect((await runIrsRefreshNow()).message).toMatch(/^A refresh is already running\./);
  });

  it('starts nothing without CRON_SECRET', async () => {
    delete process.env.CRON_SECRET;
    expect(await runIrsRefreshNow()).toMatchObject({
      status: 'error',
      message: 'The refresh did not start.',
      details: ['CRON_SECRET is not set, so the background refresh cannot be started.'],
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });

  it('starts nothing for someone who is not set up as an admin', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    expect((await runIrsRefreshNow()).status).toBe('error');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tells the admin the run happens in the background', async () => {
    render(await AdminDataPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('button', { name: 'Run the IRS refresh now' })).toBeInTheDocument();
    expect(
      screen.getByText(/downloads the file in the background and takes a few minutes/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/While it runs, the import log below shows it as not finished/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Keep this page open/)).toBeNull();
  });

  it('shows a running refresh in the import log as not finished', async () => {
    runningSince(2);
    render(await AdminDataPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText('Not finished')).toBeInTheDocument();
    expect(screen.getByText(IRS_REFRESH_RUNNING_NOTE)).toBeInTheDocument();
  });
});

describe('Run the IRS refresh now in local development', () => {
  it('runs the refresh inline, reports the counts and calls no function', async () => {
    vi.mocked(runImport).mockResolvedValue({
      asOf: { month: 'October', year: 2026 },
      kept: 3855,
      counts: { new: 1, updated: 3854, dropped: 0 },
      hidden: [],
    } as unknown as Awaited<ReturnType<typeof runImport>>);
    const state = await runIrsRefreshNow();
    expect(state).toMatchObject({
      status: 'ok',
      message: 'The refresh finished: the October 2026 IRS file, 3,855 county organizations kept.',
      details: ['New: 1', 'Updated: 3,854', 'Dropped: 0', 'Profiles hidden this run: 0'],
    });
    expect(runImport).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runImport).mock.calls[0][0]).toMatchObject({ mode: 'refresh', fresh: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tells the admin to keep the page open', async () => {
    render(await AdminDataPage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByText(/can take a few minutes\. Keep this page open until it reports\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/in the background/)).toBeNull();
  });
});

describe('startIrsRefreshInBackground', () => {
  it('takes the client, the site address, the secret, fetch and the clock it is given', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    const now = new Date('2026-11-02T18:00:00.000Z');
    expect(
      await startIrsRefreshInBackground({
        admin: fake.client,
        siteUrl: 'https://deploy-preview-4--vcn.netlify.app',
        secret: 'other',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        now,
      }),
    ).toEqual({ status: 'started' });
    const [target, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(target)).toBe(
      'https://deploy-preview-4--vcn.netlify.app/.netlify/functions/irs-refresh-background',
    );
    expect(init.headers).toMatchObject({ authorization: 'Bearer other' });
    expect(table.rows[0].started_at).toBe(now.toISOString());
    expect(fetchMock).not.toHaveBeenCalled();

    expect(
      await startIrsRefreshInBackground({
        admin: fake.client,
        siteUrl: 'https://deploy-preview-4--vcn.netlify.app',
        secret: 'other',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        now: new Date(now.getTime() + MINUTE),
      }),
    ).toEqual({ status: 'running', startedAt: now.toISOString() });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
