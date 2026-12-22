import { defineConfig } from 'vitest/config';

// ELK's first layout in a cold worker can take seconds under a parallel build.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], setupFiles: ['../../scripts/fast-check-seed.ts'], testTimeout: 20_000 } });
