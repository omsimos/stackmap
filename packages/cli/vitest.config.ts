import { defineConfig } from 'vitest/config';

// CI runs every package's suite at once on a shared runner, where a test can take ten times as long as alone.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], setupFiles: ['../../scripts/fast-check-seed.ts'], testTimeout: 60_000 } });
