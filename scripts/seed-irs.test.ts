import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HiddenOrganization } from '@/lib/irs/run-import';
import {
  applyDotEnv,
  createNotifier,
  DEFAULT_CACHE_DIR,
  loadEnvLocal,
  missingDatabaseEnv,
  parseCliFlags,
  parseDotEnv,
  parseSeedIrsArgs,
  USAGE,
  type EnvRecord,
  type NoticeTransport,
} from './seed-irs';

describe('parseSeedIrsArgs', () => {
  it('defaults to a seed run against the cached file', () => {
    expect(parseSeedIrsArgs([])).toEqual({
      mode: 'seed',
      dryRun: false,
      fresh: false,
      cacheDir: DEFAULT_CACHE_DIR,
      help: false,
    });
  });

  it('reads every flag', () => {
    expect(
      parseSeedIrsArgs(['--dry-run', '--refresh', '--fresh', '--cache-dir', 'tmp/irs'], '/work'),
    ).toEqual({
      mode: 'refresh',
      dryRun: true,
      fresh: true,
      cacheDir: path.resolve('/work', 'tmp/irs'),
      help: false,
    });
    expect(parseSeedIrsArgs(['--help']).help).toBe(true);
  });

  it('rejects an argument it does not know', () => {
    expect(() => parseSeedIrsArgs(['--force'])).toThrow(/Unknown argument: --force/);
    expect(() => parseSeedIrsArgs(['extra'])).toThrow(/Unknown argument: extra/);
    expect(() => parseSeedIrsArgs(['--cache-dir'])).toThrow(/--cache-dir needs a value/);
  });

  it('describes the flags in the usage text without an em dash', () => {
    for (const flag of ['--dry-run', '--refresh', '--fresh', '--cache-dir']) {
      expect(USAGE).toContain(flag);
    }
    expect(USAGE).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('parseCliFlags', () => {
  it('separates flags, values and the rest', () => {
    const parsed = parseCliFlags(
      ['--dry-run', '--cache-dir', '/tmp/x', '--limit=5', 'extra', '--refresh'],
      ['cache-dir', 'limit'],
    );
    expect([...parsed.flags]).toEqual(['dry-run', 'refresh']);
    expect([...parsed.values]).toEqual([
      ['cache-dir', '/tmp/x'],
      ['limit', '5'],
    ]);
    expect(parsed.rest).toEqual(['extra']);
  });

  it('rejects a value flag without a value and a bare flag with one', () => {
    expect(() => parseCliFlags(['--cache-dir'], ['cache-dir'])).toThrow(
      /--cache-dir needs a value/,
    );
    expect(() => parseCliFlags(['--cache-dir', '--fresh'], ['cache-dir'])).toThrow(
      /--cache-dir needs a value/,
    );
    expect(() => parseCliFlags(['--fresh=yes'], [])).toThrow(/--fresh does not take a value/);
  });
});

describe('parseDotEnv', () => {
  it('reads KEY=value lines with quotes, comments and export prefixes', () => {
    const parsed = parseDotEnv(
      [
        '# comment',
        '',
        'NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co',
        'export SUPABASE_SERVICE_ROLE_KEY="service role"',
        "EMAIL_FROM='Ventura County Nonprofits <hello@vcnonprofits.com>'",
        'CRON_SECRET=abc # trailing comment',
        'EMPTY=',
        'not a pair',
      ].join('\n'),
    );
    expect(parsed).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service role',
      EMAIL_FROM: 'Ventura County Nonprofits <hello@vcnonprofits.com>',
      CRON_SECRET: 'abc',
      EMPTY: '',
    });
  });

  it('applies values the environment does not already have', () => {
    const env: EnvRecord = { KEEP: 'already', BLANK: '' };
    const applied = applyDotEnv({ KEEP: 'file', BLANK: 'filled', NEW: 'value' }, env);
    expect(applied).toEqual(['BLANK', 'NEW']);
    expect(env).toEqual({ KEEP: 'already', BLANK: 'filled', NEW: 'value' });
  });
});

describe('loadEnvLocal', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-seed-env-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('fills the environment from the file without overriding what is set', async () => {
    const file = path.join(dir, '.env.local');
    await writeFile(
      file,
      'NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co\nSUPABASE_SERVICE_ROLE_KEY="from-file"\n',
    );
    const env: Record<string, string | undefined> = { SUPABASE_SERVICE_ROLE_KEY: 'from-shell' };
    expect(loadEnvLocal(file, env)).toEqual(['NEXT_PUBLIC_SUPABASE_URL']);
    expect(env).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'from-shell',
    });
  });

  it('is a no-op when the file does not exist', () => {
    const env: Record<string, string | undefined> = {};
    expect(loadEnvLocal(path.join(dir, 'missing'), env)).toEqual([]);
    expect(env).toEqual({});
  });
});

describe('missingDatabaseEnv', () => {
  it('names what a database run still needs', () => {
    expect(missingDatabaseEnv({})).toEqual([
      'NEXT_PUBLIC_SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
    ]);
    expect(
      missingDatabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: '' }),
    ).toEqual(['SUPABASE_SERVICE_ROLE_KEY']);
    expect(
      missingDatabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' }),
    ).toEqual([]);
  });
});

describe('createNotifier', () => {
  const organization: HiddenOrganization = {
    ein: '100000001',
    name: 'Oxnard Learning Center',
    email: 'director@example.org',
    reason: 'revoked',
  };
  const FROM = 'Ventura County Nonprofits <hello@vcnonprofits.com>';

  function fakeTransport(error: string | null = null) {
    const sent: Parameters<NoticeTransport['send']>[0][] = [];
    const transport: NoticeTransport = {
      async send(email) {
        sent.push(email);
        return { error };
      },
    };
    return { sent, transport };
  }

  it('skips without a key or a sender address and never prints the member address', async () => {
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    expect(await createNotifier({}, log)(organization)).toBe(false);
    expect(lines.at(-1)).toMatch(/RESEND_API_KEY is not set, notice skipped/);
    expect(await createNotifier({ RESEND_API_KEY: 'k' }, log)(organization)).toBe(false);
    expect(lines.at(-1)).toMatch(/EMAIL_FROM is not set, notice skipped/);
    const { sent, transport } = fakeTransport();
    expect(
      await createNotifier({ EMAIL_FROM: FROM }, log, transport)({ ...organization, email: null }),
    ).toBe(false);
    expect(lines.at(-1)).toMatch(/no email on file, notice skipped/);
    expect(sent).toEqual([]);
    expect(lines.join('\n')).not.toContain('director@example.org');
    expect(lines.join('\n')).toContain('100000001 Oxnard Learning Center (revoked)');
  });

  it('sends the hidden-profile notice through the transport', async () => {
    const lines: string[] = [];
    const { sent, transport } = fakeTransport();
    const notify = createNotifier({ EMAIL_FROM: FROM }, (line) => lines.push(line), transport);
    expect(await notify(organization)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: FROM,
      to: 'director@example.org',
      subject: 'Your profile for Oxnard Learning Center is hidden for now',
    });
    expect(sent[0].text).toContain('no longer lists Oxnard Learning Center as active');
    expect(sent[0].html).toContain('Nothing was deleted');
    expect(lines.at(-1)).toMatch(/member notified$/);
    expect(lines.join('\n')).not.toContain('director@example.org');
  });

  it('reports a transport error as not sent', async () => {
    const lines: string[] = [];
    const { transport } = fakeTransport('validation_error: bad address');
    const notify = createNotifier({ EMAIL_FROM: FROM }, (line) => lines.push(line), transport);
    expect(await notify(organization)).toBe(false);
    expect(lines.at(-1)).toMatch(/notice failed, validation_error: bad address/);
  });
});
