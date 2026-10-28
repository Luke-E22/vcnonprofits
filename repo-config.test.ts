// Static checks on the repository-level files: what .gitignore keeps out of the repo, what
// .env.example lists, and what public/ serves. Nothing here runs git; the files are read as text.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import nextConfig, { tracingExcludes } from './next.config';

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
    for (const name of ['.gitignore', '.prettierrc', 'package.json', 'vercel.json']) {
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

describe('next.config.ts server traces', () => {
  it('never carries the IRS cache, preview quiz answers or the reference spreadsheet', () => {
    for (const env of [undefined, 'preview', 'production']) {
      const excludes = tracingExcludes(env);
      expect(excludes, String(env)).toContain('./.cache/**/*');
      expect(excludes, String(env)).toContain('./data/reference/**/*');
    }
  });

  it('leaves the preview fixtures out of production only, where preview mode is refused', () => {
    expect(tracingExcludes('production')).toContain('./data/fixtures/**/*');
    expect(tracingExcludes('preview')).not.toContain('./data/fixtures/**/*');
    expect(tracingExcludes('development')).not.toContain('./data/fixtures/**/*');
  });

  it('applies the list to every route', () => {
    expect(Object.keys(nextConfig.outputFileTracingExcludes ?? {})).toEqual(['/**/*']);
  });
});
