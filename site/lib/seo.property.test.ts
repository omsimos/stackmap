import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { robotsFor, siteUrl, sitemapFor } from './seo';

const ORIGIN = 'https://stackmap.omsimos.com';
const domain = fc.domain();
const stage = fc.constantFrom('production', 'preview', 'development', undefined);

afterEach(() => vi.unstubAllEnvs());

describe('the site’s address', () => {
  it('is the same on every deployment, whatever domains Vercel reports', async () => {
    await fc.assert(
      fc.property(domain, domain, stage, (production, preview, env) => {
        vi.stubEnv('VERCEL_ENV', env);
        vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', production);
        vi.stubEnv('VERCEL_URL', preview);
        const { rules, sitemap } = robotsFor();
        for (const url of [siteUrl().href, ...sitemapFor().map((e) => e.url), ...(sitemap ? [sitemap] : [])].flat()) expect(new URL(url).origin).toBe(ORIGIN);
        expect(rules).toEqual(env === 'production' ? { userAgent: '*', allow: '/' } : { userAgent: '*', disallow: '/' });
      }),
    );
  });
});
