import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

// The workspace packages ship TypeScript source, and Turbopack only reads files under its root.
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@stackmap/core', '@stackmap/viewer'],
  turbopack: {
    root: repoRoot,
    rules: { '**/icons/brands.gen.ts': { loaders: [fileURLToPath(new URL('scripts/used-brands-loader.cjs', import.meta.url))], as: '*.js' } },
  },
  outputFileTracingRoot: repoRoot,
  // The kind pages moved into the docs; old links keep working.
  redirects: async () => [{ source: '/kinds/:kind', destination: '/docs/:kind', permanent: true }],
};

export default config;
