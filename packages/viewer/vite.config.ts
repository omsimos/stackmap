import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import type { ViteDevServer } from 'vite';
import { defineConfig, type Plugin } from 'vitest/config';
import { BRANDS } from './src/icons/brands.gen';
import { BRANDS_ELEMENT_ID } from './src/icons/brands.runtime';

// The built template carries the brand marks as JSON rather than code, so deliver can drop the ~170 KB a
// diagram doesn't draw. The dev server, tests and the website keep importing brands.gen directly.
const brandsAsData = (): Plugin => ({
  name: 'stackmap-brands-as-data',
  apply: 'build',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === './brands.gen' && importer?.endsWith('/icons/BrandIcon.tsx')) return fileURLToPath(new URL('./src/icons/brands.runtime.ts', import.meta.url));
  },
  transformIndexHtml: (html) =>
    html.replace('</body>', `<script type="application/json" id="${BRANDS_ELEMENT_ID}">${JSON.stringify(BRANDS).replace(/</g, '\\u003c')}</script>\n  </body>`),
});

// ELK runs in Node threads, so the dev server lays the samples out and hands the browser the result.
const samplesAsData = (): Plugin => {
  let server: ViteDevServer;
  return {
    name: 'stackmap-samples-as-data',
    apply: 'serve',
    configureServer: (s) => void (server = s),
    async load(id, { ssr } = {}) {
      if (ssr || process.env.VITEST || !id.endsWith('.layout.ts')) return;
      return Object.entries(await server.ssrLoadModule(id)).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`).join('\n');
    },
  };
};

// Laying a sample out at import counts as a side effect, which would keep them all in the built template.
const NO_DEV_PAGES = '\0no-dev-pages';
const devPagesLeftOut = (): Plugin => ({
  name: 'stackmap-dev-pages-left-out',
  apply: 'build',
  enforce: 'pre',
  resolveId: (source) => (source === './pages/DevPages' ? NO_DEV_PAGES : undefined),
  load: (id) => (id === NO_DEV_PAGES ? 'export default null' : undefined),
});

export default defineConfig({
  plugins: [brandsAsData(), samplesAsData(), devPagesLeftOut(), react(), tailwindcss(), viteSingleFile()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts', '../../scripts/fast-check-seed.ts'],
    // CI runs every package's suite at once on a shared runner, where a test can take ten times as long as alone.
    testTimeout: 60_000,
  },
});
