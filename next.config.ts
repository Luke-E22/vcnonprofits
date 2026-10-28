import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Cache Components (and the Suspense boundary it requires around every dynamic read) is left off
  // for v1: pages render per request. Revisit in Phase 9 if Lighthouse needs it.
  // agentRules is off because next dev would otherwise rewrite an AGENTS.md on every run.
  agentRules: false,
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
