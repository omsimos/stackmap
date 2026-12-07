import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  entry: ['src/cli.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  clean: true,
  minify: true,
  // Workspace packages, zod and tui are bundled; elkjs (EPL-2.0) stays a runtime dependency, never vendored.
  noExternal: [/^@stackmap\//, 'zod', 'tui'],
  external: ['elkjs'],
  banner: { js: '#!/usr/bin/env node' },
  define: { __STACKMAP_VERSION__: JSON.stringify(version) },
});
