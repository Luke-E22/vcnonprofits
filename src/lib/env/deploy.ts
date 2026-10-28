// Which deploy the code is running in: the production site, a preview of it, or a laptop.
//
// Netlify names each build in CONTEXT (production, deploy-preview, branch-deploy or dev). That is
// a build-time variable and is not reliably present inside functions at runtime, so next.config.ts
// maps it once with deployContextFrom and inlines the result into every bundle as
// VCN_DEPLOY_CONTEXT through its env key. App code asks deployContext() or isProductionDeploy()
// and never reads CONTEXT or NODE_ENV for this decision.
//
// No server-only import: next.config.ts, src/config/site.ts (which also runs in the browser) and
// the Netlify function bundles read this module, so it holds pure functions and type-only syntax.

/**
 * Production is the live site. Preview is a deploy preview or branch deploy. Development is a
 * laptop or a test run.
 */
export type DeployContext = 'production' | 'preview' | 'development';

/** The variable the deploy context is read from at runtime. process.env fits this shape too. */
export interface DeployEnv {
  VCN_DEPLOY_CONTEXT?: string;
  [name: string]: string | undefined;
}

/** The build-time variables Netlify sets, plus the configured site address. */
export interface NetlifyBuildEnv {
  /** Netlify's deploy context name: production, deploy-preview, branch-deploy or dev. */
  CONTEXT?: string;
  /** The site's main address: the primary custom domain, or the netlify.app name without one. */
  URL?: string;
  /** The address of this deploy's branch or deploy preview. */
  DEPLOY_PRIME_URL?: string;
  NEXT_PUBLIC_SITE_URL?: string;
  [name: string]: string | undefined;
}

/**
 * The deploy context for a context name, ours (production, preview, development) or Netlify's
 * (production, deploy-preview, branch-deploy, dev) as CONTEXT and a function's
 * context.deploy.context carry it. Blank is development. Any other name is a deploy that is not
 * production, so it is a preview: never the live site by accident, and never a laptop.
 */
export function deployContextFrom(name: string | null | undefined): DeployContext {
  const value = (name ?? '').trim().toLowerCase();
  if (value === 'production') return 'production';
  if (value === '' || value === 'development' || value === 'dev') return 'development';
  return 'preview';
}

/**
 * The runtime variable, read by its full name: the bundler only replaces process.env.NAME written
 * out in full with the value next.config.ts inlined.
 */
function inlinedEnv(): DeployEnv {
  return { VCN_DEPLOY_CONTEXT: process.env.VCN_DEPLOY_CONTEXT };
}

/**
 * The deploy context this code runs in, from VCN_DEPLOY_CONTEXT. Call it with no argument in app
 * code so the inlined value is read; pass an env only in tests and scripts. Unset is development.
 */
export function deployContext(env: DeployEnv = inlinedEnv()): DeployContext {
  return deployContextFrom(env.VCN_DEPLOY_CONTEXT);
}

/** True on the live site only. Preview mode and a local site address are refused there. */
export function isProductionDeploy(env: DeployEnv = inlinedEnv()): boolean {
  return deployContext(env) === 'production';
}

/**
 * The site origin a build inlines as NEXT_PUBLIC_SITE_URL: the configured value when it is set,
 * otherwise Netlify's URL on a production build and DEPLOY_PRIME_URL on a preview build. Undefined
 * on a laptop without the variable, where src/config/site.ts falls back to localhost.
 */
export function siteUrlForBuild(env: NetlifyBuildEnv): string | undefined {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured;
  const context = deployContextFrom(env.CONTEXT);
  const fromNetlify =
    context === 'production' ? env.URL : context === 'preview' ? env.DEPLOY_PRIME_URL : undefined;
  return fromNetlify?.trim() || undefined;
}
