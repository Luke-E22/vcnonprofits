// Static checks on the repository-level files: what .gitignore keeps out of the repo, what
// .env.example lists, and what public/ serves. Nothing here runs git; the files are read as text.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { SERVICE_ROLE_VARIABLES } from '@/lib/jobs/types';
import { PRICE_ENV_NAMES } from '@/lib/stripe/tiers';

import nextConfig, { buildDeployContext, buildEnv, tracingExcludes } from './next.config';

const ROOT = __dirname;
const read = (name: string) => readFileSync(join(ROOT, name), 'utf8');

const gitignoreLines = read('.gitignore').split(/\r?\n/);

/** A gitignore glob as a regular expression over one path segment: * and ? never cross a slash. */
function globToRegExp(glob: string): RegExp {
  let source = '';
  for (const char of glob) {
    if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/**
 * Whether these .gitignore lines ignore a file at the repository root, by git's rules for the
 * patterns the file uses: blank lines and # comments are skipped, a leading ! re-includes, the
 * last matching line wins, a trailing slash matches directories only, a leading slash anchors to
 * the root, and any other slash names a path below the root, which a root file never is.
 */
function rootFileIgnored(lines: string[], name: string): boolean {
  let ignored = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    let pattern = negate ? line.slice(1) : line;
    if (pattern.endsWith('/')) continue;
    if (pattern.startsWith('/')) pattern = pattern.slice(1);
    if (pattern.includes('/')) continue;
    if (globToRegExp(pattern).test(name)) ignored = !negate;
  }
  return ignored;
}

/** KEY=value lines of a dotenv file, comments and blank lines skipped, surrounding quotes kept. */
function dotenvEntries(source: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    entries.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return entries;
}

/** The variable names in SPEC section 11's env block. */
function specEnvNames(spec: string): string[] {
  const start = spec.indexOf('Env (`.env.example` committed, values never):');
  const block = spec.slice(start).split('```')[1] ?? '';
  return block.split(/\s+/).filter((word) => /^[A-Z][A-Z0-9_]+$/.test(word));
}

describe('.gitignore', () => {
  it('commits .env.example, as SPEC 11 says', () => {
    expect(existsSync(join(ROOT, '.env.example'))).toBe(true);
    expect(rootFileIgnored(gitignoreLines, '.env.example')).toBe(false);
  });

  it('re-includes .env.example through its own line, after the .env* rule', () => {
    const withoutNegation = gitignoreLines.filter((line) => line.trim() !== '!.env.example');
    expect(withoutNegation.length).toBe(gitignoreLines.length - 1);
    expect(rootFileIgnored(withoutNegation, '.env.example')).toBe(true);
  });

  it.each(['.env', '.env.local', '.env.production', '.env.development.local', '.env.test.local'])(
    'keeps %s out of the repository',
    (name) => {
      expect(rootFileIgnored(gitignoreLines, name)).toBe(true);
    },
  );

  it('keeps the tracked config files in the repository', () => {
    for (const name of ['.gitignore', '.prettierrc', 'package.json', 'netlify.toml']) {
      expect(rootFileIgnored(gitignoreLines, name)).toBe(false);
    }
  });
});

describe('.env.example', () => {
  const entries = dotenvEntries(read('.env.example'));

  it('lists every variable SPEC 11 names', () => {
    const names = specEnvNames(read('SPEC.md'));
    expect(names).toHaveLength(14);
    for (const name of names) expect(entries.has(name), name).toBe(true);
  });

  it('lists every variable a package.json script reads', () => {
    const scripts = Object.values(
      (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts,
    ).join('\n');
    const names = [...scripts.matchAll(/\$\{?([A-Z][A-Z0-9_]+)/g)].map((match) => match[1]);
    expect(names).toContain('SUPABASE_PROJECT_ID');
    for (const name of names) expect(entries.has(name), name).toBe(true);
  });

  it('carries no values except the local site address, the sender and the ProPublica agent', () => {
    const allowed = new Set(['NEXT_PUBLIC_SITE_URL', 'EMAIL_FROM', 'PROPUBLICA_USER_AGENT']);
    for (const [name, value] of entries) {
      if (!allowed.has(name)) expect(value, name).toBe('');
    }
  });
});

describe('public/', () => {
  it('serves no create-next-app placeholder files', () => {
    for (const name of ['file.svg', 'globe.svg', 'next.svg', 'vercel.svg', 'window.svg']) {
      expect(existsSync(join(ROOT, 'public', name)), name).toBe(false);
    }
  });

  it('holds only the fonts and logos SPEC 10 copies in', () => {
    const entries = readdirSync(join(ROOT, 'public')).filter((name) => name !== '.DS_Store');
    expect(entries.sort()).toEqual(['fonts', 'logos']);
  });
});

describe('.env.example on Netlify', () => {
  const source = read('.env.example');
  const entries = dotenvEntries(source);
  // The comment text as one line, so a sentence can wrap across comment lines.
  const comments = source
    .split(/\r?\n/)
    .filter((line) => line.startsWith('#'))
    .map((line) => line.replace(/^#\s?/, ''))
    .join(' ');

  it('lists the optional Plausible domain with no value', () => {
    expect(entries.get('NEXT_PUBLIC_PLAUSIBLE_DOMAIN')).toBe('');
  });

  it('leaves the variables Netlify and next.config.ts set to them', () => {
    for (const name of ['CONTEXT', 'URL', 'DEPLOY_PRIME_URL', 'VCN_DEPLOY_CONTEXT']) {
      expect(entries.has(name), name).toBe(false);
    }
    expect(comments).toMatch(/Netlify sets CONTEXT, URL and DEPLOY_PRIME_URL itself/);
  });

  it('says in its comments which secrets need the Functions scope', () => {
    expect(comments).toMatch(/need the Functions scope/);
    for (const name of [
      'CRON_SECRET',
      'SUPABASE_SERVICE_ROLE_KEY',
      'RESEND_API_KEY',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
    ]) {
      expect(comments, name).toContain(name);
    }
  });

  it('asks for All scopes on every variable Netlify needs', () => {
    expect(comments).toMatch(/leave All scopes selected \(Netlify default\) on every one/);
  });

  it('names the values the functions read at runtime beside the secrets', () => {
    // The sentence that lists what needs the Functions scope, up to the next sentence.
    const start = comments.indexOf('these need the Functions scope');
    expect(start).toBeGreaterThan(-1);
    const sentence = comments.slice(start, comments.indexOf('Without it', start));
    // The background functions build the service role client from both of these at runtime, and
    // their bundles do not inline NEXT_PUBLIC_SUPABASE_URL. EMAIL_FROM is the sender of every
    // email. The price ids are read through an object, so nothing inlines them either.
    for (const name of [...SERVICE_ROLE_VARIABLES, 'EMAIL_FROM']) {
      expect(entries.has(name), name).toBe(true);
      expect(sentence, name).toContain(name);
    }
    expect(sentence).toContain('STRIPE_PRICE_*');
    for (const name of Object.values(PRICE_ENV_NAMES)) {
      expect(name.startsWith('STRIPE_PRICE_'), name).toBe(true);
      expect(entries.has(name), name).toBe(true);
    }
  });

  it('names the local script variables Netlify does not need', () => {
    for (const name of ['SUPABASE_PROJECT_ID', 'PROPUBLICA_USER_AGENT']) {
      expect(entries.has(name), name).toBe(true);
    }
    expect(comments).toMatch(
      /SUPABASE_PROJECT_ID and PROPUBLICA_USER_AGENT are for scripts run on a laptop/,
    );
  });
});

describe('next.config.ts deploy context', () => {
  it.each([
    ['production', 'production'],
    ['deploy-preview', 'preview'],
    ['branch-deploy', 'preview'],
    ['dev', 'development'],
    [undefined, 'development'],
  ])('maps Netlify CONTEXT %s to %s', (CONTEXT, context) => {
    expect(buildDeployContext({ CONTEXT })).toBe(context);
    expect(buildEnv({ CONTEXT }).VCN_DEPLOY_CONTEXT).toBe(context);
  });

  it('inlines the configured site address in every context', () => {
    for (const CONTEXT of ['production', 'deploy-preview', 'branch-deploy', 'dev', undefined]) {
      expect(
        buildEnv({
          CONTEXT,
          NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.com',
          URL: 'https://vcnonprofits.netlify.app',
          DEPLOY_PRIME_URL: 'https://deploy-preview-7--vcnonprofits.netlify.app',
        }).NEXT_PUBLIC_SITE_URL,
        String(CONTEXT),
      ).toBe('https://vcnonprofits.com');
    }
  });

  it("falls back to Netlify's URL in production and DEPLOY_PRIME_URL on a preview", () => {
    const netlify = {
      URL: 'https://vcnonprofits.com',
      DEPLOY_PRIME_URL: 'https://deploy-preview-7--vcnonprofits.netlify.app',
    };
    expect(buildEnv({ ...netlify, CONTEXT: 'production' })).toEqual({
      VCN_DEPLOY_CONTEXT: 'production',
      NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.com',
    });
    expect(buildEnv({ ...netlify, CONTEXT: 'deploy-preview' })).toEqual({
      VCN_DEPLOY_CONTEXT: 'preview',
      NEXT_PUBLIC_SITE_URL: 'https://deploy-preview-7--vcnonprofits.netlify.app',
    });
    expect(
      buildEnv({ CONTEXT: 'branch-deploy', DEPLOY_PRIME_URL: 'https://staging--vcn.netlify.app' }),
    ).toEqual({
      VCN_DEPLOY_CONTEXT: 'preview',
      NEXT_PUBLIC_SITE_URL: 'https://staging--vcn.netlify.app',
    });
  });

  it('inlines no site address on a laptop, where src/config/site.ts uses localhost', () => {
    expect(buildEnv({})).toEqual({ VCN_DEPLOY_CONTEXT: 'development' });
    expect(buildEnv({ CONTEXT: 'dev', URL: 'https://vcnonprofits.com' })).toEqual({
      VCN_DEPLOY_CONTEXT: 'development',
    });
  });

  it('puts the deploy context, and nothing secret, in the env key of this build', () => {
    const env = nextConfig.env ?? {};
    expect(env.VCN_DEPLOY_CONTEXT).toBe(buildDeployContext());
    expect(Object.keys(env).sort()).toEqual(Object.keys(buildEnv()).sort());
    for (const name of Object.keys(env)) {
      expect(['VCN_DEPLOY_CONTEXT', 'NEXT_PUBLIC_SITE_URL'], name).toContain(name);
    }
  });

  it('keeps agentRules off and the Tailwind turbopack rule', () => {
    expect(nextConfig.agentRules).toBe(false);
    expect(nextConfig.turbopack?.rules?.['*.css']).toEqual({
      loaders: ['@tailwindcss/turbopack'],
      as: '*.css',
    });
  });
});

describe('next.config.ts server traces', () => {
  it('never carries the IRS cache, preview quiz answers or the reference spreadsheet', () => {
    for (const context of ['production', 'preview', 'development'] as const) {
      const excludes = tracingExcludes(context);
      expect(excludes, context).toContain('./.cache/**/*');
      expect(excludes, context).toContain('./data/reference/**/*');
    }
    expect(tracingExcludes()).toContain('./.cache/**/*');
  });

  it('leaves the preview fixtures out of production only, where preview mode is refused', () => {
    expect(tracingExcludes('production')).toContain('./data/fixtures/**/*');
    expect(tracingExcludes('preview')).not.toContain('./data/fixtures/**/*');
    expect(tracingExcludes('development')).not.toContain('./data/fixtures/**/*');
  });

  it("judges this build by Netlify's CONTEXT", () => {
    expect(tracingExcludes()).toEqual(tracingExcludes(buildDeployContext()));
  });

  it('applies the list to every route', () => {
    expect(Object.keys(nextConfig.outputFileTracingExcludes ?? {})).toEqual(['/**/*']);
    expect(nextConfig.outputFileTracingExcludes?.['/**/*']).toEqual(tracingExcludes());
  });
});

/** Every file under a directory, node_modules and build output left out. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '.cache') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...filesUnder(full));
    else files.push(full);
  }
  return files;
}

describe('the move from Vercel to Netlify', () => {
  // Built from parts so this file does not match its own search.
  const vercelEnv = ['VERCEL', 'ENV'].join('_');
  const vercelAnalytics = ['@vercel', 'analytics'].join('/');
  // netlify/functions holds generated bundles with their dependencies inlined, so the sources in
  // netlify/functions-src are read instead.
  const code = [
    ...['src', 'scripts', 'supabase', 'netlify/functions-src'].flatMap((dir) =>
      filesUnder(join(ROOT, dir)),
    ),
    ...readdirSync(ROOT)
      .filter((name) => /\.(?:[cm]?[jt]sx?|json|toml)$/.test(name) || name === '.env.example')
      .filter((name) => name !== 'package-lock.json' && name !== 'pnpm-lock.yaml')
      .map((name) => join(ROOT, name)),
  ].filter((file) => /\.(?:[cm]?[jt]sx?|json|toml|sql|example)$/.test(file));

  it('reads the deploy context from VCN_DEPLOY_CONTEXT, never from the Vercel variable', () => {
    expect(code.length).toBeGreaterThan(100);
    const readers = code.filter((file) => readFileSync(file, 'utf8').includes(vercelEnv));
    expect(readers.map((file) => file.slice(ROOT.length + 1))).toEqual([]);
  });

  it('imports no Vercel Analytics module, so the dependency can go', () => {
    const importers = code.filter((file) => readFileSync(file, 'utf8').includes(vercelAnalytics));
    // package.json may still list the dependency until it is removed; no source file imports it.
    const listed = read('package.json').includes(`"${vercelAnalytics}"`);
    expect(importers.map((file) => file.slice(ROOT.length + 1))).toEqual(
      listed ? ['package.json'] : [],
    );
  });
});
