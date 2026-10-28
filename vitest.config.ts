import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts', 'supabase/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    environmentMatchGlobs: [['src/components/**', 'jsdom'], ['src/app/**', 'jsdom']],
    css: false,
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
});
