// The one module every page reads data through. Pages never call Supabase directly: they import
// `data` from here and get the Supabase backend when the project is configured, or the fixture
// backend (preview mode) when it is not, chosen once per process.
//
// This module is server-only. Client components that need a formatting helper import it from
// src/lib/data/format.ts instead.

import 'server-only';

import { isProductionDeploy, type DeployEnv } from '@/lib/env/deploy';
import { isSupabaseConfigured } from '@/lib/supabase/env';

import { FixtureDataSource } from './fixtures';
import { SupabaseDataSource } from './supabase';
import type { DataSource } from './types';

export const PREVIEW_MODE_MESSAGE =
  'Preview mode: reading data/fixtures because Supabase is not configured. The stories, settings and quiz results shown are samples, not live data.';

export const PREVIEW_MODE_REFUSED_MESSAGE =
  'Supabase is not configured and preview mode (data/fixtures) is not allowed on the production site. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY for the production deploy context and build again.';

/** True when pages read data/fixtures instead of a database. */
export function isPreviewMode(): boolean {
  return !isSupabaseConfigured();
}

/** The one variable the preview mode decision reads: the deploy context next.config.ts inlines. */
export type PreviewEnv = DeployEnv;

/**
 * Preview mode is for a laptop and for deploy previews and branch deploys. The production site
 * (isProductionDeploy) never serves the sample fixtures as live content: a missing database there
 * is a failed deploy. Pass an env only in tests; with none, the inlined deploy context is read.
 */
export function isPreviewModeAllowed(env?: PreviewEnv): boolean {
  return !isProductionDeploy(env);
}

/** The backend for a configuration state. Exported so tests can check the choice without env. */
export function createDataSource(
  configured: boolean = isSupabaseConfigured(),
  env?: PreviewEnv,
): DataSource {
  if (configured) return new SupabaseDataSource();
  if (!isPreviewModeAllowed(env)) throw new Error(PREVIEW_MODE_REFUSED_MESSAGE);
  return new FixtureDataSource();
}

type ProcessState = typeof globalThis & {
  __vcnDataSource?: DataSource;
  __vcnPreviewLogged?: boolean;
};

/**
 * True for an instance of this module's own backend classes. After a hot reload in next dev the
 * classes are new, so an instance kept on globalThis from before the reload fails this check and
 * is replaced, and a change to a backend is live without restarting the server.
 */
function isCurrentBackend(source: DataSource | undefined): source is DataSource {
  return source instanceof FixtureDataSource || source instanceof SupabaseDataSource;
}

function chooseOnce(): DataSource {
  const state = globalThis as ProcessState;
  if (!isCurrentBackend(state.__vcnDataSource)) {
    const configured = isSupabaseConfigured();
    state.__vcnDataSource = createDataSource(configured);
    // Logged once per process in every environment but the test runner, so a deploy preview
    // that lost its variables says so in its logs instead of quietly serving samples.
    if (!configured && !state.__vcnPreviewLogged && process.env.NODE_ENV !== 'test') {
      state.__vcnPreviewLogged = true;
      console.warn(PREVIEW_MODE_MESSAGE);
    }
  }
  return state.__vcnDataSource;
}

/** The DataSource for this process. */
export const data: DataSource = chooseOnce();

export * from './types';
export * from './format';
export { extraStatsFrom, statsFromSettings, STATS_KEYS, STATS_SETTING_KEYS } from './stats';
export { FixtureDataSource } from './fixtures';
export { SupabaseDataSource } from './supabase';
