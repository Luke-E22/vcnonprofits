import type { NextConfig } from 'next';

/**
 * Files the server functions must never carry. .cache holds the IRS download and preview quiz
 * answers; data/reference is Luke's cross-check spreadsheet. data/fixtures (the 5.8 MB preview
 * data) is left out of production deployments only: production refuses preview mode, so those
 * functions never read it, while Vercel preview deployments run on it and keep it.
 */
export function tracingExcludes(vercelEnv = process.env.VERCEL_ENV): string[] {
  return [
    './.cache/**/*',
    './data/reference/**/*',
    ...(vercelEnv === 'production' ? ['./data/fixtures/**/*'] : []),
  ];
}

const nextConfig: NextConfig = {
  // Cache Components (and the Suspense boundary it requires around every dynamic read) is left off
  // for v1: pages render per request. Revisit in Phase 9 if Lighthouse needs it.
  // agentRules is off because next dev would otherwise rewrite an AGENTS.md on every run.
  agentRules: false,
  outputFileTracingExcludes: { '/**/*': tracingExcludes() },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
