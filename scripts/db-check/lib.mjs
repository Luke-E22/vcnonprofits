// Shared by run.mjs and rls.mjs: a fresh in-process Postgres (PGlite) with the Supabase shim, every
// migration in name order and the seed, each applied as its own exec.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = process.env.VCN_REPO ?? fileURLToPath(new URL('../..', import.meta.url));
export const MIGRATIONS_DIR = join(REPO, 'supabase', 'migrations');
export const SEED_PATH = join(REPO, 'supabase', 'seed.sql');
export const SHIM_PATH = join(HERE, 'supabase-shim.sql');

/** Line and column of a 1-based character position in sql. */
function lineCol(sql, position) {
  const upto = sql.slice(0, Math.max(0, position - 1));
  const lines = upto.split('\n');
  return { line: lines.length, col: lines[lines.length - 1].length + 1 };
}

/** The error in words: message, code, line:col with the offending line, detail, hint, where. */
export function describeError(error, sql) {
  const parts = [`${error.message}${error.code ? ` (SQLSTATE ${error.code})` : ''}`];
  const position = Number(error.position ?? error.internalPosition);
  if (Number.isFinite(position) && position > 0 && sql) {
    const { line, col } = lineCol(sql, position);
    const text = sql.split('\n')[line - 1] ?? '';
    parts.push(`at line ${line}, column ${col} (position ${position}):`);
    parts.push(`  ${text}`);
    parts.push(`  ${' '.repeat(Math.max(0, col - 1))}^`);
  }
  if (error.internalQuery) parts.push(`internal query: ${error.internalQuery}`);
  if (error.detail) parts.push(`detail: ${error.detail}`);
  if (error.hint) parts.push(`hint: ${error.hint}`);
  if (error.where) parts.push(`where: ${error.where}`);
  return parts.join('\n');
}

/**
 * Split a SQL file into statements, respecting -- and block comments, quoted strings and
 * identifiers, and dollar-quoted bodies. Each statement keeps its offset in the file.
 */
export function splitStatements(sql) {
  const out = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end + 1;
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c && sql[j + 1] === c) j += 2;
        else if (sql[j] === c) break;
        else j += 1;
      }
      i = j + 1;
    } else if (c === '$') {
      const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        i = end === -1 ? sql.length : end + tag.length;
      } else {
        i += 1;
      }
    } else if (c === ';') {
      const text = sql.slice(start, i + 1);
      if (text.replace(/--.*$/gm, '').trim() !== ';') out.push({ text, offset: start });
      i += 1;
      start = i;
    } else {
      i += 1;
    }
  }
  const tail = sql.slice(start);
  if (tail.replace(/--.*$/gm, '').trim()) out.push({ text: tail, offset: start });
  return out;
}

/**
 * Postgres reports no position for some errors (a bad column in a policy expression, say). Replay
 * the failing file one statement at a time on a fresh database that has every earlier step, and
 * name the statement that fails, with its first line in the file.
 */
async function locateFailure(steps, failingIndex) {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
  await db.waitReady;
  try {
    for (const step of steps.slice(0, failingIndex)) await db.exec(readFileSync(step.path, 'utf8'));
    const sql = readFileSync(steps[failingIndex].path, 'utf8');
    for (const statement of splitStatements(sql)) {
      try {
        await db.exec(statement.text);
      } catch {
        const leading = statement.text.match(/^\s*(?:--[^\n]*\n\s*)*/)?.[0].length ?? 0;
        const { line } = lineCol(sql, statement.offset + leading + 1);
        const first = statement.text.slice(leading).split('\n')[0];
        return `failing statement starts at line ${line}:\n  ${first}`;
      }
    }
    return null;
  } finally {
    await db.close();
  }
}

export function migrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, path: join(MIGRATIONS_DIR, name) }));
}

/**
 * Builds the database. Returns { db, failures, steps }. With stopOnError (default), the first
 * failing file stops the build; otherwise every file is attempted.
 */
export async function buildDatabase({
  log = console.log,
  stopOnError = true,
  seedTwice = false,
} = {}) {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
  await db.waitReady;
  const steps = [
    { name: 'supabase-shim.sql', path: SHIM_PATH },
    ...migrationFiles(),
    { name: 'seed.sql', path: SEED_PATH },
  ];
  if (seedTwice) steps.push({ name: 'seed.sql (second run)', path: SEED_PATH });
  const failures = [];
  for (const [index, step] of steps.entries()) {
    const sql = readFileSync(step.path, 'utf8');
    try {
      await db.exec(sql);
      log(`ok    ${step.name}`);
    } catch (error) {
      let text = describeError(error, sql);
      if (!Number.isFinite(Number(error.position)) || Number(error.position) <= 0) {
        const located = await locateFailure(steps, index).catch(() => null);
        if (located) text += `\n${located}`;
      }
      failures.push({ file: step.name, error: text });
      log(`FAIL  ${step.name}\n${text.replace(/^/gm, '      ')}`);
      if (stopOnError) break;
    }
  }
  return { db, failures, steps };
}
