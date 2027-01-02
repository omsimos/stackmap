import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // vi.mock can't stand in for a file that isn't there, and a clean checkout has no generated/.
      { find: '@/generated/schema.json', replacement: here('tests/generated-schema.ts') },
      { find: '@/generated/brand-titles.json', replacement: here('tests/generated-brand-titles.ts') },
      { find: '@', replacement: here('.') },
    ],
  },
  test: { environment: 'node', include: ['lib/**/*.test.ts', 'content/**/*.test.ts', 'tests/**/*.test.ts'], setupFiles: ['../scripts/fast-check-seed.ts'] },
});
