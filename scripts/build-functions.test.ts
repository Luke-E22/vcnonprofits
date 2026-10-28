// The Netlify functions as Netlify deploys them: scripts/build-functions.mjs bundles
// netlify/functions-src into a temporary directory, and the tests import the built modules the way
// the platform loads them. They also read netlify.toml, which replaced vercel.json and its crons.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { deployContextFrom, siteUrlForBuild } from '@/lib/env/deploy';

import {
  buildFunctions,
  buildTimeEnv,
  bundleBanner,
  deployContextFor,
  functionEntries,
  isInvokedDirectly,
  OUT_DIR,
  ROOT,
  SOURCE_DIR,
} from './build-functions.mjs';

/** Each scheduled function, its cron expression (UTC), and the background function it starts. */
const SCHEDULED = {
  'cron-rss': { schedule: '17 * * * *', starts: 'rss-import-background' },
  'cron-reconcile': { schedule: '15 10 * * *', starts: 'reconcile-background' },
  'cron-irs-refresh': { schedule: '30 11 2 * *', starts: 'irs-refresh-background' },
  'cron-admin-digest': { schedule: '0 15 * * 1', starts: 'admin-digest-background' },
} as const;

/** Each background function and the Next route that runs the same job by hand. */
const BACKGROUND = {
  'rss-import-background': '/api/cron/rss',
  'irs-refresh-background': '/api/cron/irs-refresh',
  'reconcile-background': '/api/cron/reconcile',
  'admin-digest-background': '/api/cron/admin-digest',
} as const;

const SCHEDULED_NAMES = Object.keys(SCHEDULED) as Array<keyof typeof SCHEDULED>;
const BACKGROUND_NAMES = Object.keys(BACKGROUND) as Array<keyof typeof BACKGROUND>;

/** The text of server-only's guard; the bundles replace that package with an empty module. */
const SERVER_ONLY_GUARD = 'This module cannot be imported from a Client Component module';

interface BuiltFunction {
  default: (request: Request, context: unknown) => Promise<Response>;
  config: Record<string, unknown>;
}

let outDir: string;
let outputs: Array<{ name: string; file: string; bytes: number }>;

async function load(name: string): Promise<BuiltFunction> {
  return (await import(
    /* @vite-ignore */ pathToFileURL(path.join(outDir, `${name}.mjs`)).href
  )) as BuiltFunction;
}

beforeAll(async () => {
  outDir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-'));
  // A laptop build: no Netlify variables, so no build-time values in the banner.
  outputs = await buildFunctions({ outDir, env: {}, log: () => undefined, logLevel: 'silent' });
}, 60_000);

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

describe('scripts/build-functions.mjs', () => {
  it('writes into netlify/functions from netlify/functions-src by default', () => {
    expect(path.relative(ROOT, SOURCE_DIR)).toBe(path.join('netlify', 'functions-src'));
    expect(path.relative(ROOT, OUT_DIR)).toBe(path.join('netlify', 'functions'));
  });

  it('bundles every function and nothing else, one .mjs each', async () => {
    const expected = [...SCHEDULED_NAMES, ...BACKGROUND_NAMES].sort();
    expect(await functionEntries()).toEqual(expected);
    expect(outputs.map((output) => output.name)).toEqual(expected);
    for (const output of outputs) {
      expect(output.file).toBe(path.join(outDir, `${output.name}.mjs`));
      expect(existsSync(output.file), output.name).toBe(true);
      expect(output.bytes).toBeGreaterThan(0);
    }
  });

  it('exports each scheduled function with its schedule and a default handler', async () => {
    for (const name of SCHEDULED_NAMES) {
      const built = await load(name);
      expect(built.config, name).toEqual({ schedule: SCHEDULED[name].schedule });
      expect(typeof built.default, name).toBe('function');
    }
  });

  it('exports each background function with background: true and a default handler', async () => {
    for (const name of BACKGROUND_NAMES) {
      const built = await load(name);
      expect(built.config, name).toEqual({ background: true });
      expect(typeof built.default, name).toBe('function');
    }
  });

  it('declares the config and the default export where Netlify reads them, at the top level', async () => {
    for (const output of outputs) {
      const text = await readFile(output.file, 'utf8');
      expect(text, output.name).toMatch(/^var config = \{/m);
      expect(text, output.name).toMatch(/^export \{\n(?:\s+\w+(?: as \w+)?,?\n)+\};\s*$/m);
      expect(text, output.name).toMatch(/\bconfig,?\n/);
      expect(text, output.name).toMatch(/ as default\b/);
    }
  });

  it("leaves server-only's guard and Next.js out of every bundle", async () => {
    for (const output of outputs) {
      const text = await readFile(output.file, 'utf8');
      expect(text, output.name).not.toContain(SERVER_ONLY_GUARD);
      expect(text, output.name).not.toMatch(/from "next(\/[^"]*)?"/);
      expect(text, output.name).not.toContain('node_modules/next/');
    }
  });

  it('keeps the scheduled functions free of anything from src', async () => {
    for (const name of SCHEDULED_NAMES) {
      const text = await readFile(path.join(outDir, `${name}.mjs`), 'utf8');
      expect(text, name).not.toMatch(/\/\/ src\//);
      expect(text, name).not.toContain('node_modules');
      const source = await readFile(path.join(SOURCE_DIR, `${name}.ts`), 'utf8');
      expect(source, name).not.toMatch(/from '@\//);
    }
  });

  it('starts every bundle with the createRequire shim and no build-time values on a laptop', async () => {
    for (const output of outputs) {
      const text = await readFile(output.file, 'utf8');
      expect(text.startsWith(bundleBanner({})), output.name).toBe(true);
      expect(text, output.name).not.toContain('VCN_DEPLOY_CONTEXT":');
    }
  });

  it('fails loudly on an esbuild error and on an import of next', async () => {
    const sourceDir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-src-'));
    const failOut = path.join(sourceDir, 'out');
    try {
      await writeFile(path.join(sourceDir, 'broken.ts'), 'export default async function (\n');
      await expect(
        buildFunctions({
          sourceDir,
          outDir: failOut,
          env: {},
          log: () => undefined,
          logLevel: 'silent',
        }),
      ).rejects.toThrow(/Build failed with 1 error/);

      await rm(path.join(sourceDir, 'broken.ts'));
      await writeFile(
        path.join(sourceDir, 'uses-next.ts'),
        "import { NextResponse } from 'next/server';\nexport default async function handler() {\n  return NextResponse.json({});\n}\n",
      );
      await expect(
        buildFunctions({
          sourceDir,
          outDir: failOut,
          env: {},
          log: () => undefined,
          logLevel: 'silent',
        }),
      ).rejects.toThrow(
        /next\/server is imported by .*uses-next\.ts\. Netlify functions run without Next\.js/,
      );
    } finally {
      await rm(sourceDir, { recursive: true, force: true });
    }
  });

  it('removes a bundle whose source is gone, and only .mjs files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-stale-'));
    try {
      await writeFile(path.join(dir, 'old-function.mjs'), 'export default 1;\n');
      await writeFile(path.join(dir, 'notes.txt'), 'kept\n');
      await buildFunctions({ outDir: dir, env: {}, log: () => undefined, logLevel: 'silent' });
      expect(existsSync(path.join(dir, 'old-function.mjs'))).toBe(false);
      expect(existsSync(path.join(dir, 'notes.txt'))).toBe(true);
      expect(existsSync(path.join(dir, 'cron-rss.mjs'))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('lists only top-level TypeScript sources, never _shared or tests', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-entries-'));
    try {
      await mkdir(path.join(dir, '_shared'));
      await writeFile(path.join(dir, '_shared', 'helper.ts'), '');
      await writeFile(path.join(dir, 'job.ts'), '');
      await writeFile(path.join(dir, 'job.test.ts'), '');
      await writeFile(path.join(dir, 'types.d.ts'), '');
      await writeFile(path.join(dir, 'README.md'), '');
      // A .mts source would bundle to the same .mjs name; only .ts sources are functions.
      await writeFile(path.join(dir, 'other.mts'), '');
      expect(await functionEntries(dir)).toEqual(['job']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('running the script', () => {
  const script = path.join(ROOT, 'scripts', 'build-functions.mjs');
  const moduleUrl = pathToFileURL(script).href;

  it('builds when Node runs it, by any path, through a symlink too', async () => {
    expect(isInvokedDirectly(script, moduleUrl)).toBe(true);
    expect(isInvokedDirectly(path.relative(process.cwd(), script), moduleUrl)).toBe(true);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-link-'));
    try {
      const link = path.join(dir, 'build-functions.mjs');
      await symlink(script, link);
      expect(isInvokedDirectly(link, pathToFileURL(await realpath(script)).href)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does nothing when another module imports it', () => {
    expect(isInvokedDirectly(undefined, moduleUrl)).toBe(false);
    expect(isInvokedDirectly(path.join(ROOT, 'node_modules/vitest/vitest.mjs'), moduleUrl)).toBe(
      false,
    );
  });
});

describe('build-time values', () => {
  const contexts = [
    'production',
    'deploy-preview',
    'branch-deploy',
    'dev',
    '',
    undefined,
    'Production',
    'some-new-context',
  ];

  it('maps Netlify CONTEXT the way src/lib/env/deploy.ts does', () => {
    for (const context of contexts) {
      expect(deployContextFor(context), String(context)).toBe(deployContextFrom(context));
    }
  });

  it('picks the site address the way src/lib/env/deploy.ts does', () => {
    const urls = {
      URL: 'https://vcnonprofits.com',
      DEPLOY_PRIME_URL: 'https://deploy-preview-12--vcnonprofits.netlify.app',
    };
    for (const context of contexts) {
      for (const configured of [undefined, '', 'https://configured.example.org']) {
        const env = { CONTEXT: context, ...urls, NEXT_PUBLIC_SITE_URL: configured };
        expect(buildTimeEnv(env).NEXT_PUBLIC_SITE_URL, `${context} ${configured}`).toBe(
          siteUrlForBuild(env),
        );
      }
    }
  });

  it('sets the deploy context, production mode and the site address on a Netlify build only', () => {
    expect(buildTimeEnv({ CONTEXT: 'production', URL: 'https://vcnonprofits.com' })).toEqual({
      VCN_DEPLOY_CONTEXT: 'production',
      NODE_ENV: 'production',
      NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.com',
    });
    expect(
      buildTimeEnv({
        CONTEXT: 'deploy-preview',
        URL: 'https://vcnonprofits.com',
        DEPLOY_PRIME_URL: 'https://deploy-preview-3--vcn.netlify.app',
      }),
    ).toEqual({
      VCN_DEPLOY_CONTEXT: 'preview',
      NODE_ENV: 'production',
      NEXT_PUBLIC_SITE_URL: 'https://deploy-preview-3--vcn.netlify.app',
    });
    expect(buildTimeEnv({})).toEqual({});
    expect(buildTimeEnv({ NEXT_PUBLIC_SITE_URL: 'http://localhost:3300' })).toEqual({
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3300',
    });
    // A laptop build leaves NODE_ENV to whoever runs the function.
    expect(buildTimeEnv({ CONTEXT: 'dev', NODE_ENV: 'development' })).toEqual({});
  });

  it('carries every NEXT_PUBLIC_* value the build sees, as next build inlines them, and no secret', () => {
    const values = buildTimeEnv({
      CONTEXT: 'production',
      URL: 'https://vcnonprofits.com',
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      NEXT_PUBLIC_PLAUSIBLE_DOMAIN: '  ',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
      CRON_SECRET: 'cron-secret',
      RESEND_API_KEY: 'resend-key',
      STRIPE_SECRET_KEY: 'stripe-key',
    });
    expect(values).toEqual({
      VCN_DEPLOY_CONTEXT: 'production',
      NODE_ENV: 'production',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.com',
    });
    expect(bundleBanner(values)).not.toMatch(/service-role-key|cron-secret|resend-key|stripe-key/);
  });

  it('names the public values in the build log without printing them', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-log-'));
    const lines: string[] = [];
    try {
      await buildFunctions({
        outDir: dir,
        env: {
          CONTEXT: 'production',
          URL: 'https://vcnonprofits.com',
          NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
        },
        log: (line) => lines.push(line),
        logLevel: 'silent',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect(lines.filter((line) => line.includes('set at build time'))).toEqual([
      'VCN_DEPLOY_CONTEXT set at build time: production',
      'NODE_ENV set at build time: production',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY set at build time',
      'NEXT_PUBLIC_SITE_URL set at build time: https://vcnonprofits.com',
    ]);
  }, 60_000);

  it('fills only variables the function finds unset when it starts', () => {
    const banner = bundleBanner({ VCN_DEPLOY_CONTEXT: 'production' });
    expect(banner).toContain('Object.entries({"VCN_DEPLOY_CONTEXT":"production"})');
    expect(banner).toContain('if (!process.env[key]) process.env[key] = value;');
    expect(bundleBanner({})).not.toContain('process.env');
  });
});

describe('a bundle built on Netlify', () => {
  const run = promisify(execFile);
  const SUPABASE_URL = 'https://project.supabase.example';
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-functions-netlify-'));
    // NEXT_PUBLIC_SUPABASE_URL set for the Builds scope only: the build sees it, the functions do not.
    await buildFunctions({
      outDir: dir,
      env: {
        CONTEXT: 'production',
        URL: 'https://vcnonprofits.com',
        NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
      },
      log: () => undefined,
      logLevel: 'silent',
    });
  }, 60_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** Run a module in a fresh Node process with only the environment given, and parse its output. */
  async function inNode(code: string, env: Record<string, string>): Promise<unknown> {
    // No NODE_ENV on purpose: the bundle is to set it, as Netlify may not.
    const childEnv = { PATH: process.env.PATH ?? '', ...env } as unknown as NodeJS.ProcessEnv;
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code], {
      env: childEnv,
      timeout: 30_000,
    });
    return JSON.parse(stdout);
  }

  it('starts with the values next build gives the site and keeps the ones the function has', async () => {
    const file = pathToFileURL(path.join(dir, 'admin-digest-background.mjs')).href;
    const keys = [
      'VCN_DEPLOY_CONTEXT',
      'NODE_ENV',
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SITE_URL',
    ];
    const output = await inNode(
      `await import(${JSON.stringify(file)});
       console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(keys)}.map((key) => [key, process.env[key] ?? null]))));`,
      { NEXT_PUBLIC_SITE_URL: 'https://set-for-functions.example.org' },
    );
    expect(output).toEqual({
      VCN_DEPLOY_CONTEXT: 'production',
      NODE_ENV: 'production',
      NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: 'https://set-for-functions.example.org',
    });
  }, 30_000);

  it('reaches Supabase with the secrets alone in the function environment', async () => {
    const file = pathToFileURL(path.join(dir, 'reconcile-background.mjs')).href;
    const output = (await inNode(
      `const asked = [];
       globalThis.fetch = async (input) => {
         asked.push(String(input instanceof Request ? input.url : input));
         return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
       };
       const write = process.stdout.write.bind(process.stdout);
       console.log = console.warn = console.error = () => {};
       const { default: handler } = await import(${JSON.stringify(file)});
       const response = await handler(
         new Request('https://vcnonprofits.com/.netlify/functions/reconcile-background', {
           method: 'POST',
           headers: { authorization: 'Bearer cron-secret' },
         }),
         { deploy: { context: 'production' } },
       );
       write(JSON.stringify({ result: { status: response.status, asked } }));`,
      { CRON_SECRET: 'cron-secret', SUPABASE_SERVICE_ROLE_KEY: 'service-role-key' },
    )) as { result: { status: number; asked: string[] } };
    expect(output.result.status).not.toBe(503);
    expect(output.result.asked.length).toBeGreaterThan(0);
    for (const url of output.result.asked)
      expect(url.startsWith(`${SUPABASE_URL}/`), url).toBe(true);
  }, 30_000);
});

describe('netlify.toml', () => {
  const text = readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');

  /** The tables and string values of the small TOML subset netlify.toml uses; anything else throws. */
  function parseToml(source: string): Record<string, Record<string, string>> {
    const tables: Record<string, Record<string, string>> = {};
    let current = '';
    for (const raw of source.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) continue;
      const table = /^\[([A-Za-z0-9_.-]+)\]$/.exec(line);
      if (table) {
        current = table[1];
        tables[current] ??= {};
        continue;
      }
      const pair = /^([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"$/.exec(line);
      if (!pair) throw new Error(`netlify.toml has a line this test does not expect: ${raw}`);
      (tables[current] ??= {})[pair[1]] = pair[2];
    }
    return tables;
  }

  const config = parseToml(text);

  it('builds the functions and then the site, and publishes .next', () => {
    expect(config.build).toEqual({
      command: 'pnpm build:functions && pnpm build',
      publish: '.next',
    });
    const scripts = (
      JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    expect(scripts['build:functions']).toBe('node scripts/build-functions.mjs');
    expect(scripts.build).toBe('next build');
  });

  it('builds on Node 22, the bundles target', () => {
    expect(config['build.environment']).toEqual({ NODE_VERSION: '22' });
  });

  it('deploys the bundles from netlify/functions', () => {
    expect(config.functions).toEqual({ directory: 'netlify/functions' });
    expect(path.join(ROOT, config.functions.directory)).toBe(OUT_DIR);
  });

  it('has no Next.js plugin entry and nothing else', () => {
    expect(Object.keys(config).sort()).toEqual(['build', 'build.environment', 'functions']);
    expect(text).not.toContain('plugin-nextjs');
  });

  it('replaced vercel.json, whose crons are now the four scheduled functions', async () => {
    expect(existsSync(path.join(ROOT, 'vercel.json'))).toBe(false);
    const schedules = Object.fromEntries(
      await Promise.all(
        SCHEDULED_NAMES.map(async (name) => [name, (await load(name)).config.schedule] as const),
      ),
    );
    expect(schedules).toEqual({
      'cron-rss': '17 * * * *',
      'cron-reconcile': '15 10 * * *',
      'cron-irs-refresh': '30 11 2 * *',
      'cron-admin-digest': '0 15 * * 1',
    });
  });

  it('keeps a Next route for each background job, for manual runs and local development', () => {
    for (const name of BACKGROUND_NAMES) {
      expect(existsSync(path.join(ROOT, 'src/app', BACKGROUND[name], 'route.ts')), name).toBe(true);
    }
  });
});

describe('the built functions', () => {
  const SECRET = 'cron-secret-for-tests';
  const ENV_KEYS = [
    'CRON_SECRET',
    'URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
  ] as const;
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  let fetchMock: ReturnType<typeof vi.fn>;
  let logs: { log: string[]; warn: string[]; error: string[] };

  beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
    fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    logs = { log: [], warn: [], error: [] };
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logs[level].push(args.map(String).join(' '));
      });
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  const context = {
    site: { url: 'https://vcnonprofits.example.org' },
    deploy: { context: 'production', id: 'deploy-1', published: true },
  };

  function post(authorization?: string): Request {
    return new Request('https://vcnonprofits.example.org/.netlify/functions/job', {
      method: 'POST',
      headers: authorization ? { authorization } : {},
    });
  }

  it.each(BACKGROUND_NAMES)(
    '%s answers 401 without the secret and touches nothing',
    async (name) => {
      process.env.CRON_SECRET = SECRET;
      // A configured client would reach this address through fetch; nothing may.
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.example';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
      const built = await load(name);
      for (const request of [post(), post('Bearer wrong'), post(SECRET)]) {
        const response = await built.default(request, context);
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'Unauthorized' });
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(logs.warn).toEqual(
        Array(3).fill(`[${name}] refused a request without the cron secret`),
      );
      expect(logs.log).toEqual([]);
    },
  );

  it.each(BACKGROUND_NAMES)(
    '%s answers 401, without throwing, to a header of the right length with a non-ASCII character',
    async (name) => {
      process.env.CRON_SECRET = 'abc';
      const built = await load(name);
      // Same length in characters as "Bearer abc", longer in bytes: timingSafeEqual would throw.
      const response = await built.default(post('Bearer ab\u00e9'), context);
      expect(response.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(BACKGROUND_NAMES)(
    '%s answers 401 to everyone when no secret is configured',
    async (name) => {
      const built = await load(name);
      expect((await built.default(post('Bearer '), context)).status).toBe(401);
      expect((await built.default(post('Bearer undefined'), context)).status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(BACKGROUND_NAMES)(
    '%s runs its job with the secret and logs the answer, here 503 without Supabase',
    async (name) => {
      process.env.CRON_SECRET = SECRET;
      const built = await load(name);
      const response = await built.default(post(`Bearer ${SECRET}`), context);
      expect(response.status).toBe(503);
      const body = (await response.json()) as { ok: boolean; error: string };
      expect(body.ok).toBe(false);
      expect(body.error).toMatch(
        /^Supabase is not configured\. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before .+ can run\.$/,
      );
      expect(logs.error).toEqual([`[${name}] production deploy: 503 ${JSON.stringify(body)}`]);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(SCHEDULED_NAMES)(
    '%s POSTs to its background function on the site with the bearer secret and answers 202',
    async (name) => {
      process.env.CRON_SECRET = SECRET;
      const built = await load(name);
      const response = await built.default(
        new Request('https://vcnonprofits.example.org/', {
          method: 'POST',
          body: JSON.stringify({ next_run: '2026-11-02T11:30:00.000Z' }),
        }),
        context,
      );
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({
        ok: true,
        function: SCHEDULED[name].starts,
        status: 202,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [target, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
      expect(String(target)).toBe(
        `https://vcnonprofits.example.org/.netlify/functions/${SCHEDULED[name].starts}`,
      );
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ authorization: `Bearer ${SECRET}` });
      expect(init.redirect).toBe('manual');
      expect(logs.log).toEqual([`[${SCHEDULED[name].starts}] started (202)`]);
      // The secret is never written to the log.
      expect(JSON.stringify(logs)).not.toContain(SECRET);
    },
  );

  it('logs a background function that does not accept the run and answers 502', async () => {
    process.env.CRON_SECRET = SECRET;
    fetchMock.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 301, headers: { location: 'https://elsewhere.example' } }),
    );
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    const built = await load('cron-rss');
    const first = await built.default(post(), context);
    expect(first.status).toBe(502);
    expect(await first.json()).toEqual({
      ok: false,
      function: 'rss-import-background',
      status: 401,
    });
    expect((await built.default(post(), context)).status).toBe(502);
    const third = await built.default(post(), context);
    expect(third.status).toBe(502);
    expect(await third.json()).toEqual({
      ok: false,
      function: 'rss-import-background',
      error: 'fetch failed',
    });
    expect(logs.error).toEqual([
      '[rss-import-background] not started: the background function answered 401',
      '[rss-import-background] not started: the background function answered 301',
      '[rss-import-background] not started: fetch failed',
    ]);
  });

  it('starts nothing without the secret or the site address', async () => {
    const built = await load('cron-irs-refresh');
    const noSecret = await built.default(post(), context);
    expect(noSecret.status).toBe(500);
    expect(await noSecret.json()).toEqual({
      ok: false,
      error: 'CRON_SECRET is not set for functions.',
    });

    process.env.CRON_SECRET = SECRET;
    const noSite = await built.default(post(), { site: {} });
    expect(noSite.status).toBe(500);
    expect(await noSite.json()).toEqual({ ok: false, error: 'The site address is unknown.' });
    expect(fetchMock).not.toHaveBeenCalled();

    // Without context.site.url the URL variable names the site.
    process.env.URL = 'https://from-env.example.org';
    expect((await built.default(post(), { site: {} })).status).toBe(202);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://from-env.example.org/.netlify/functions/irs-refresh-background',
    );
  });
});
