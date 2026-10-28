import type { NextConfig } from 'next';

import type { DeployContext, NetlifyBuildEnv } from './src/lib/env/deploy';
import { deployContextFrom, siteUrlForBuild } from './src/lib/env/deploy';

/**
 * The deploy context of this build, from Netlify's CONTEXT (production, deploy-preview,
 * branch-deploy or dev). Unset is development, as on a laptop. To rehearse a production build
 * locally, run it with CONTEXT=production and NEXT_PUBLIC_SITE_URL set.
 */
export function buildDeployContext(env: NetlifyBuildEnv = process.env): DeployContext {
  return deployContextFrom(env.CONTEXT);
}

/**
 * The values this build inlines into every server and browser bundle through the env key:
 * VCN_DEPLOY_CONTEXT, which src/lib/env/deploy.ts reads (Netlify's CONTEXT is not reliably present
 * inside functions at runtime), and NEXT_PUBLIC_SITE_URL as configured, or else Netlify's URL on
 * a production build and DEPLOY_PRIME_URL on a preview build. With neither, the site address is
 * left to src/config/site.ts, which falls back to localhost outside production.
 */
export function buildEnv(env: NetlifyBuildEnv = process.env): Record<string, string> {
  const siteUrl = siteUrlForBuild(env);
  return {
    VCN_DEPLOY_CONTEXT: buildDeployContext(env),
    ...(siteUrl ? { NEXT_PUBLIC_SITE_URL: siteUrl } : {}),
  };
}

/**
 * Files the server functions must never carry. .cache holds the IRS download and preview quiz
 * answers; data/reference is Luke's cross-check spreadsheet. data/fixtures (the 5.8 MB preview
 * data) is left out of production builds only: production refuses preview mode, so those
 * functions never read it, while deploy previews and branch deploys run on it and keep it.
 */
export function tracingExcludes(context: DeployContext = buildDeployContext()): string[] {
  return [
    './.cache/**/*',
    './data/reference/**/*',
    ...(context === 'production' ? ['./data/fixtures/**/*'] : []),
  ];
}

const nextConfig: NextConfig = {
  // Cache Components (and the Suspense boundary it requires around every dynamic read) is left off
  // for v1: pages render per request. Revisit in Phase 9 if Lighthouse needs it.
  // agentRules is off because next dev would otherwise rewrite an AGENTS.md on every run.
  agentRules: false,
  env: buildEnv(),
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
