import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    '.cache/**',
    'design/**',
    'data/**',
    // Generated: the function bundles scripts/build-functions.mjs writes, and Playwright output.
    'netlify/functions/**',
    '.netlify/**',
    'test-results/**',
    'playwright-report/**',
  ]),
]);

export default eslintConfig;
