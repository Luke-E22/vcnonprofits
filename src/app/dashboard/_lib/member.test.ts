// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

import { getDashboardOrganization } from './member';
import { ORG_ID, createFakeSupabase, dashboardOrganization } from './test-helpers';

describe('getDashboardOrganization', () => {
  beforeEach(() => {
    fake.client = null;
  });

  it("reads every column of the member's own row, so a column the database lacks cannot fail it", async () => {
    const row = dashboardOrganization();
    const supabase = createFakeSupabase({ responses: { 'organizations.select': { data: row } } });
    fake.client = supabase.client;

    expect(await getDashboardOrganization(ORG_ID)).toEqual(row);
    const read = supabase.find('organizations', 'select');
    expect(read?.columns).toBe('*');
    expect(read?.filters).toEqual([['eq', 'id', ORG_ID]]);
  });

  it('passes the source columns through when the database has them', async () => {
    const row = dashboardOrganization({
      mission_source: 'Form 990, tax year 2024',
      donate_url_source: 'https://foodshare.example.org/',
    });
    fake.client = createFakeSupabase({
      responses: { 'organizations.select': { data: row } },
    }).client;

    expect(await getDashboardOrganization(ORG_ID)).toMatchObject({
      mission_source: 'Form 990, tax year 2024',
      donate_url_source: 'https://foodshare.example.org/',
    });
  });

  it('is null when the row cannot be read or there is no Supabase project', async () => {
    fake.client = createFakeSupabase({
      responses: { 'organizations.select': { data: null, error: { message: 'denied' } } },
    }).client;
    expect(await getDashboardOrganization(ORG_ID)).toBeNull();

    fake.client = null;
    expect(await getDashboardOrganization(ORG_ID)).toBeNull();
  });
});
