// Bundles the Netlify functions: every TypeScript file at the top of netlify/functions-src becomes
// netlify/functions/<name>.mjs, one self-contained ES module, which Netlify deploys as it is.
// netlify/functions is generated and gitignored; netlify.toml runs this before next build
// ("pnpm build:functions && pnpm build"). Files in subdirectories of netlify/functions-src, such
// as _shared, are bundled into the functions that import them and are never functions themselves.
//
// The bundle: esbuild, platform node, format esm, target node22, every dependency bundled, the @/
// paths from tsconfig.json, JSON imports inlined. The package server-only, which throws outside a
// React server build, becomes an empty module: the guard matters to Next.js bundles, and a function
// never reaches a browser. Any import of next or next/* fails the build, since the jobs must run
// without Next.js. Each bundle starts with a createRequire shim, for the CommonJS dependencies that
// require Node built-ins, and with the build-time values the site's own bundles get from next
// build: VCN_DEPLOY_CONTEXT, from Netlify's CONTEXT; NEXT_PUBLIC_SITE_URL, the configured address
// or else Netlify's URL on a production build and DEPLOY_PRIME_URL on a preview build; every other
// NEXT_PUBLIC_* value the build sees, NEXT_PUBLIC_SUPABASE_URL among them, which Next.js inlines and
// so may be set for the Builds scope only; and NODE_ENV production on a Netlify build, as next build
// runs the site. CONTEXT, URL and DEPLOY_PRIME_URL are Netlify build variables that a function cannot
// count on at runtime.
//
// Usage: node scripts/build-functions.mjs. An esbuild error ends the run with exit code 1.

import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as esbuild from 'esbuild';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCE_DIR = path.join(ROOT, 'netlify', 'functions-src');
export const OUT_DIR = path.join(ROOT, 'netlify', 'functions');

/**
 * The deploy context for Netlify's CONTEXT, by the rule of deployContextFrom in
 * src/lib/env/deploy.ts, which this plain Node script cannot import (scripts/build-functions.test.ts
 * checks the two agree): production is production, blank, dev or development is development, and
 * any other name (deploy-preview, branch-deploy) is a preview.
 *
 * @param {string | null | undefined} netlifyContext
 * @returns {'production' | 'preview' | 'development'}
 */
export function deployContextFor(netlifyContext) {
  const value = (netlifyContext ?? '').trim().toLowerCase();
  if (value === 'production') return 'production';
  if (value === '' || value === 'development' || value === 'dev') return 'development';
  return 'preview';
}

/** The prefix Next.js inlines into every bundle at build time. */
const PUBLIC_PREFIX = 'NEXT_PUBLIC_';

/** The build-time values whose value the build log shows. */
const LOGGED_VALUES = new Set(['VCN_DEPLOY_CONTEXT', 'NODE_ENV', 'NEXT_PUBLIC_SITE_URL']);

/**
 * The values a bundle sets in process.env when the function starts and finds them unset, from the
 * build's environment, by the rules next build applies to the site:
 * - VCN_DEPLOY_CONTEXT, as next.config.ts maps CONTEXT; none in development.
 * - NEXT_PUBLIC_SITE_URL, by siteUrlForBuild in src/lib/env/deploy.ts.
 * - Every other NEXT_PUBLIC_* value that is set, since Next.js inlines them all. The functions
 *   need NEXT_PUBLIC_SUPABASE_URL for the service role client, and a value set for the Builds
 *   scope only would otherwise reach the site and not the functions.
 * - NODE_ENV production on a Netlify build (production or preview), the mode next build runs the
 *   site in, so a function takes the same branches as the site; none in development.
 *
 * @param {Readonly<Record<string, string | undefined>>} [env]
 * @returns {Record<string, string>}
 */
export function buildTimeEnv(env = process.env) {
  const context = deployContextFor(env.CONTEXT);
  /** @type {Record<string, string>} */
  const values = {};
  if (context !== 'development') {
    values.VCN_DEPLOY_CONTEXT = context;
    values.NODE_ENV = 'production';
  }
  for (const key of Object.keys(env).sort()) {
    if (!key.startsWith(PUBLIC_PREFIX) || key === 'NEXT_PUBLIC_SITE_URL') continue;
    const value = env[key]?.trim();
    if (value) values[key] = value;
  }
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim();
  const netlifyUrl =
    context === 'production' ? env.URL : context === 'preview' ? env.DEPLOY_PRIME_URL : undefined;
  const siteUrl = configured || netlifyUrl?.trim();
  if (siteUrl) values.NEXT_PUBLIC_SITE_URL = siteUrl;
  return values;
}

/**
 * The text every bundle starts with.
 *
 * @param {Readonly<Record<string, string>>} values
 * @returns {string}
 */
export function bundleBanner(values) {
  const lines = [
    '// Generated by scripts/build-functions.mjs from netlify/functions-src. Do not edit.',
    '/* eslint-disable */',
    "import { createRequire as __vcnCreateRequire } from 'node:module';",
    'const require = __vcnCreateRequire(import.meta.url);',
  ];
  if (Object.keys(values).length > 0) {
    lines.push(
      `for (const [key, value] of Object.entries(${JSON.stringify(values)})) {`,
      '  if (!process.env[key]) process.env[key] = value;',
      '}',
    );
  }
  return lines.join('\n');
}

/**
 * The function sources: .ts files at the top of the directory, tests and declarations left out.
 * Only .ts: the bundle of <name>.ts is <name>.mjs, so a .mts source would have nowhere distinct to
 * go and is not a function.
 *
 * @param {string} [sourceDir]
 * @returns {Promise<string[]>}
 */
export async function functionEntries(sourceDir = SOURCE_DIR) {
  const entries = await readdir(sourceDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .filter((entry) => !/\.(test|spec)\.ts$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
    .map((entry) => entry.name.slice(0, -'.ts'.length))
    .sort();
}

/** server-only resolves to an empty module. */
const serverOnlyIsEmpty = {
  name: 'server-only-is-empty',
  setup(build) {
    build.onResolve({ filter: /^server-only$/ }, () => ({
      path: 'server-only',
      namespace: 'vcn-empty-module',
    }));
    build.onLoad({ filter: /.*/, namespace: 'vcn-empty-module' }, () => ({
      contents: '',
      loader: 'js',
    }));
  },
};

/** next and next/* are refused, naming the file that imports them. */
function refuseNext(root) {
  return {
    name: 'refuse-next',
    setup(build) {
      build.onResolve({ filter: /^next(\/|$)/ }, (args) => ({
        errors: [
          {
            text: `${args.path} is imported by ${path.relative(root, args.importer)}. Netlify functions run without Next.js, so nothing they import may use next.`,
          },
        ],
      }));
    },
  };
}

/** @param {number} bytes */
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Bundle every function into outDir and return each output with its size. Old .mjs files in
 * outDir are removed first, so a deleted source never deploys. Throws on any esbuild error.
 *
 * @param {{
 *   root?: string,
 *   sourceDir?: string,
 *   outDir?: string,
 *   env?: Readonly<Record<string, string | undefined>>,
 *   log?: (line: string) => void,
 *   logLevel?: import('esbuild').LogLevel,
 * }} [options]
 * @returns {Promise<Array<{ name: string, file: string, bytes: number }>>}
 */
export async function buildFunctions(options = {}) {
  const root = options.root ?? ROOT;
  const sourceDir = options.sourceDir ?? SOURCE_DIR;
  const outDir = options.outDir ?? OUT_DIR;
  const env = options.env ?? process.env;
  const log = options.log ?? ((line) => console.log(line));

  const names = await functionEntries(sourceDir);
  if (names.length === 0) throw new Error(`No function sources in ${sourceDir}.`);

  await mkdir(outDir, { recursive: true });
  for (const entry of await readdir(outDir)) {
    if (entry.endsWith('.mjs') || entry.endsWith('.mjs.map')) await rm(path.join(outDir, entry));
  }

  const values = buildTimeEnv(env);
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: names.map((name) => ({ in: path.join(sourceDir, `${name}.ts`), out: name })),
    outdir: outDir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    tsconfig: path.join(root, 'tsconfig.json'),
    loader: { '.json': 'json' },
    banner: { js: bundleBanner(values) },
    plugins: [serverOnlyIsEmpty, refuseNext(root)],
    legalComments: 'none',
    charset: 'utf8',
    logLevel: options.logLevel ?? 'warning',
  });

  const outputs = [];
  for (const name of names) {
    const file = path.join(outDir, `${name}.mjs`);
    const { size } = await stat(file);
    outputs.push({ name, file, bytes: size });
    log(`${path.relative(root, file)}  ${formatSize(size)}`);
  }
  for (const [key, value] of Object.entries(values)) {
    // The address, the context and the mode are shown; other public values are named only.
    log(LOGGED_VALUES.has(key) ? `${key} set at build time: ${value}` : `${key} set at build time`);
  }
  return outputs;
}

/**
 * True when Node runs this file itself. Node resolves symlinks in import.meta.url, so the path
 * Node was given is resolved too: run through a symlink, the script still builds.
 *
 * @param {string | undefined} argvPath
 * @param {string} moduleUrl
 */
export function isInvokedDirectly(argvPath, moduleUrl) {
  if (argvPath === undefined) return false;
  let resolved;
  try {
    resolved = realpathSync(argvPath);
  } catch {
    resolved = path.resolve(argvPath);
  }
  return pathToFileURL(resolved).href === moduleUrl;
}

if (isInvokedDirectly(process.argv[1], import.meta.url)) {
  try {
    const outputs = await buildFunctions();
    console.log(`Built ${outputs.length} Netlify functions.`);
  } catch (error) {
    console.error(
      `The Netlify functions did not build: ${error instanceof Error ? error.message : error}`,
    );
    process.exit(1);
  }
}
