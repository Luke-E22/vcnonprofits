import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Two projects: component and page tests run in jsdom, everything else in node.
// A file can still opt in to jsdom with a `// @vitest-environment jsdom` docblock.
const alias = { '@': path.resolve(__dirname, 'src') };

export default defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    setupFiles: ['./vitest.setup.ts'],
    css: false,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          // '*.test.ts' is the repository root only: static checks on the repo-level config.
          include: [
            '*.test.ts',
            'src/**/*.test.{ts,tsx}',
            'scripts/**/*.test.ts',
            'supabase/**/*.test.ts',
          ],
          exclude: ['src/components/**', 'src/app/**', '**/node_modules/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['src/components/**/*.test.{ts,tsx}', 'src/app/**/*.test.{ts,tsx}'],
        },
      },
    ],
  },
});
