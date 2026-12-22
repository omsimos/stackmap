import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Metadata } from 'next';
import { DIAGRAM_KINDS } from '@stackmap/core';
import BrandsPage, { metadata as brands } from '../app/docs/brands/page';
import CliPage, { metadata as cli } from '../app/docs/cli/page';
import QuickStartPage, { metadata as quickStart } from '../app/docs/page';
import SchemaPage, { metadata as schema } from '../app/docs/schema/page';
import ViewerPage, { metadata as viewer } from '../app/docs/viewer/page';
import KindPage, { generateMetadata as kindMetadata } from '../app/docs/[kind]/page';
import ExamplePage, { generateMetadata as exampleMetadata } from '../app/examples/[key]/page';
import ExamplesPage, { metadata as examples } from '../app/examples/page';
import Home, { metadata as home } from '../app/page';
import { DocsFooter, Footer } from '../components/site/Footer';
import { Nav } from '../components/site/Nav';
import { EXAMPLES } from '../lib/catalog';
import { stillOf } from '../lib/diagrams';
import { DOC_PAGES } from '../lib/docs-nav';
import { searchIndex } from '../lib/search-index';
import { OPEN_GRAPH, sitemapFor, siteUrl } from '../lib/seo';
import { matches, rules, tags, textOf, textRuns, type Tag } from './built-site';

vi.mock('@/lib/site-data', async () => (await import('./built-site')).siteData());
vi.mock('@/lib/diagrams', async () => (await import('./built-site')).diagramData());

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({
  usePathname: () => at.path,
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('not found');
  },
}));

interface Page {
  path: string;
  meta: Metadata;
  html: string;
  tags: Tag[];
}

const params = <T,>(value: T) => ({ params: Promise.resolve(value), searchParams: Promise.resolve({}) });

const ROUTES: { path: string; page: () => ReactElement | Promise<ReactElement>; meta: Metadata | (() => Promise<Metadata>) }[] = [
  { path: '/', page: Home, meta: home },
  { path: '/docs', page: QuickStartPage, meta: quickStart },
  { path: '/docs/viewer', page: ViewerPage, meta: viewer },
  { path: '/docs/cli', page: CliPage, meta: cli },
  { path: '/docs/schema', page: SchemaPage, meta: schema },
  { path: '/docs/brands', page: BrandsPage, meta: brands },
  { path: '/examples', page: ExamplesPage, meta: examples },
  ...DIAGRAM_KINDS.map((kind) => ({ path: `/docs/${kind}`, page: () => KindPage(params({ kind })), meta: () => kindMetadata(params({ kind })) })),
  ...EXAMPLES.map(({ key }) => ({ path: `/examples/${key}`, page: () => ExamplePage(params({ key })), meta: () => exampleMetadata(params({ key })) })),
];

const pages = new Map<string, Page>();

beforeAll(async () => {
  for (const { path, page, meta } of ROUTES) {
    at.path = path;
    const footer = path.startsWith('/docs') ? DocsFooter : Footer;
    const html = renderToStaticMarkup(createElement('div', null, createElement(Nav), await page(), createElement(footer)));
    pages.set(path, { path, html, tags: tags(html), meta: typeof meta === 'function' ? await meta() : meta });
  }
}, 60_000);

const idsOf = (p: Page) => p.tags.flatMap((t) => (t.attrs.id ? [t.attrs.id] : []));
const every = (check: (p: Page) => unknown[]) => Object.fromEntries([...pages.values()].map((p) => [p.path, check(p)] as const).filter(([, found]) => found.length > 0));

describe('every page', () => {
  it('is in the sitemap, and the sitemap holds nothing else, each address once', () => {
    const urls = sitemapFor().map((e) => e.url);
    expect(urls.length).toBe(new Set(urls).size);
    expect(urls.sort()).toEqual(ROUTES.map((r) => new URL(r.path, siteUrl()).href).sort());
  });

  it('starts at h1, has one, and never skips a heading level on the way down', () => {
    const bad = every((p) => {
      const levels = p.tags.flatMap((t) => (/^h[1-6]$/.test(t.name) ? [Number(t.name[1])] : []));
      const skips = levels.filter((l, i) => l > (levels[i - 1] ?? 0) + 1);
      return skips.length || levels.filter((l) => l === 1).length !== 1 ? [levels.join('')] : [];
    });
    expect(bad).toEqual({});
  });

  it('titles its footer on its own, not as part of the last section above it', () => {
    const footerHeadings = (p: Page) => tags(p.tags.find((t) => t.name === 'footer')?.inner ?? '').filter((t) => /^h[1-6]$/.test(t.name));
    expect(every((p) => footerHeadings(p).slice(0, 1).filter((t) => t.name !== 'h2').map((t) => t.name))).toEqual({});
    expect([...pages.values()].some((p) => footerHeadings(p).length > 0)).toBe(true);
  });

  it('gives an id to one element only, besides the arrowheads every drawing defines for itself', () => {
    expect(every((p) => idsOf({ ...p, tags: p.tags.filter((t) => t.name !== 'marker') }).filter((id, i, all) => all.indexOf(id) !== i))).toEqual({});
  });

  it('links only to pages and sections the site has', () => {
    const resolves = (from: string, href: string) => {
      const url = new URL(href, new URL(from, siteUrl()));
      if (url.origin !== siteUrl().origin) return url.protocol === 'https:';
      const target = pages.get(url.pathname);
      const kind = url.searchParams.get('kind');
      return !!target && (!url.hash || idsOf(target).includes(url.hash.slice(1))) && (kind === null || (DIAGRAM_KINDS as readonly string[]).includes(kind));
    };
    expect(every((p) => p.tags.flatMap((t) => (t.name === 'a' && !resolves(p.path, t.attrs.href ?? '') ? [t.attrs.href] : [])))).toEqual({});
  });

  it('opens other sites without handing them this one', () => {
    expect(every((p) => p.tags.filter((t) => t.attrs.target === '_blank' && !/\bno(referrer|opener)\b/.test(t.attrs.rel ?? '')).map((t) => t.attrs.href))).toEqual({});
  });

  it('points aria references at elements it has', () => {
    const refs = ['aria-labelledby', 'aria-controls', 'aria-describedby', 'for'];
    expect(every((p) => p.tags.flatMap((t) => refs.flatMap((r) => (t.attrs[r] ?? '').split(' ').filter((id) => id && !idsOf(p).includes(id)))))).toEqual({});
  });

  it('lets the keyboard scroll every code block and table, and reach nothing a screen reader cannot', () => {
    const scrolls = (t: Tag) => t.name === 'pre' || /\bd-tw\b/.test(t.attrs.class ?? '');
    expect(every((p) => p.tags.filter((t) => scrolls(t) && (t.attrs.tabindex === '0') === t.hidden).map((t) => t.attrs.class))).toEqual({});
  });

  it('names every button and link, with its visible text in the name', () => {
    const misnamed = every((p) =>
      p.tags.flatMap((t) => {
        if ((t.name !== 'a' && t.name !== 'button') || t.hidden) return [];
        const label = t.attrs['aria-label'];
        const text = textRuns(t.inner);
        if (!label) return text.length ? [] : [t.attrs.class];
        return text.every((run) => label.toLowerCase().includes(run.toLowerCase())) ? [] : [`${label}: ${text.join(' ')}`];
      }),
    );
    expect(misnamed).toEqual({});
  });

  it('prints no stray backtick: copy marks code in pairs', () => {
    expect(every((p) => (textOf(p.html.replace(/<pre\b.*?<\/pre>/gs, '')).includes('`') ? ['`'] : []))).toEqual({});
  });

  it('takes the article its kind needs', () => {
    expect(every((p) => [...`${textOf(p.html)} ${p.meta.description}`.matchAll(/\b(a architecture|an (?:dataflow|data flow|workflow|lifecycle|sequence))\b/gi)].map((m) => m[0]))).toEqual({});
  });
});

describe('every page’s metadata', () => {
  it('names the page’s own address as its canonical and Open Graph URL', () => {
    expect([...pages.values()].map((p) => [p.meta.alternates?.canonical, p.meta.openGraph?.url])).toEqual([...pages.keys()].map((path) => [path, path]));
  });

  it('names the share image Next serves, which a page’s own openGraph would drop', () => {
    const app = new URL('../app/', import.meta.url);
    const png = readFileSync(new URL('opengraph-image.png', app));
    const alt = readFileSync(new URL('opengraph-image.alt.txt', app), 'utf8').trim();
    const image = { url: '/opengraph-image.png', width: png.readUInt32BE(16), height: png.readUInt32BE(20), alt };
    for (const p of pages.values()) expect(p.meta.openGraph, p.path).toMatchObject({ ...OPEN_GRAPH, images: [image] });
  });

  it('has a title and description no other page has', () => {
    const rest = [...pages.values()].filter((p) => p.path !== '/');
    for (const read of [(p: Page) => p.meta.title, (p: Page) => p.meta.description]) {
      const all = rest.map(read);
      expect(all.filter((x, i) => !x || all.indexOf(x) !== i)).toEqual([]);
    }
  });
});

describe('every docs page', () => {
  it('has the sections the sidebar lists, in its order, and no others', () => {
    for (const { href, sections } of DOC_PAGES) {
      const found = pages.get(href)!.tags.flatMap((t) => ('data-sec' in t.attrs ? [t.attrs.id] : []));
      expect(found, href).toEqual(sections.map((s) => s.id));
    }
  });
});

describe('every search result', () => {
  it('leads to a page and section the site has', () => {
    const dead = searchIndex().filter((e) => {
      const [path, id] = e.href.split('#');
      const page = pages.get(path!);
      return !page || (id !== undefined && !idsOf(page).includes(id));
    });
    expect(dead).toEqual([]);
  });

  it('differs from the others in what it matches or where it leads', () => {
    const rows = searchIndex().map((e) => JSON.stringify([e.title, e.context, e.href, e.words]));
    expect(rows.filter((r, i) => rows.indexOf(r) !== i)).toEqual([]);
  });
});

const stylesheet = (path: string) => rules(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const sizeIn = (css: ReturnType<typeof stylesheet>, selector: string, property: string) => {
  const rule = css.find((r) => !r.within.length && r.selectors.includes(selector) && property in r.declarations)!;
  return rule.declarations[property]!.split(' ').map((v) => parseFloat(v));
};

describe('every linked figure', () => {
  const ATTR = { node: 'data-card-id', edge: 'data-edge-id', group: 'data-frame-id' } as const;
  const figures = () => [...pages.values()].flatMap((p) => p.tags.filter((t) => t.name === 'figure' && /\blf\b/.test(t.attrs.class ?? '')).map((f) => p.tags.filter((t) => within(t, f))));
  const within = (t: Tag, f: Tag): boolean => !!t.parent && (t.parent === f || within(t.parent, f));

  it('draws what each tagged line of its JSON belongs to, and the stylesheet marks it there when lit', () => {
    const marks = stylesheet('components/docs/docs.css').filter((r) => r.selectors.some((x) => x.includes('[data-lk]')));
    expect(figures().length).toBe(DIAGRAM_KINDS.length + 1);
    for (const figure of figures()) {
      const owners = new Set(figure.flatMap((t) => (t.attrs['data-o'] ? [t.attrs['data-o']] : [])));
      expect(owners.size).toBeGreaterThan(0);
      for (const owner of owners) {
        const [kind, id] = owner.split(':') as [keyof typeof ATTR, string];
        const drawn = figure.filter((t) => t.attrs[ATTR[kind]] === id);
        expect(drawn.length, owner).toBeGreaterThan(0);
        for (const t of drawn) {
          const lit = { ...t, attrs: { ...t.attrs, 'data-lk': '' } };
          const applied = marks.filter((r) => r.selectors.some((x) => matches(x, lit)));
          expect(applied.length, owner).toBeGreaterThan(0);
          const inline = (t.attrs.style ?? '').split(';').map((d) => d.split(':')[0]!);
          for (const [property, value] of applied.flatMap((r) => Object.entries(r.declarations))) {
            if (inline.includes(property)) expect(value, `${owner} sets its own ${property}`).toContain('!important');
          }
        }
      }
    }
  });
});

describe('the first paint', () => {
  const site = stylesheet('app/site.css');
  const wrap = () => sizeIn(site, '.wrap', 'max-width')[0]! - 2 * sizeIn(site, '.wrap', 'padding')[1]!;
  const scales = (html: string) => [...html.matchAll(/translate\(-50%, -50%\) scale\(([^)]+)\)/g)].map((m) => Number(m[1]));
  const fit = (width: number, height: number, content: { width: number; height: number }) => Math.min(1, (width - 96) / content.width, (height - 96) / content.height);

  it('draws each embedded viewer’s diagram at the size the live one takes over at', () => {
    const viewerCss = stylesheet('components/viewer/viewer.css');
    const inspector = parseFloat(viewerCss.find((r) => r.selectors.includes('.ev-body'))!.declarations['grid-template-columns']!.split(' ').at(-1)!);
    const stage = { width: wrap() - inspector - sizeIn(viewerCss, '.ev-body', 'gap')[0]!, height: sizeIn(viewerCss, '.ev-body', 'height')[0]! };
    const still = (path: string) => scales(pages.get(path)!.tags.find((t) => t.attrs.class === 'ev-still')!.inner)[0];
    expect(still('/')).toBeCloseTo(fit(stage.width, stage.height, stillOf('demo').box), 9);
    for (const e of EXAMPLES) expect(still(`/examples/${e.key}`), e.key).toBeCloseTo(fit(stage.width, stage.height, stillOf(`${e.source}/${e.key}`).box), 9);
  });

  it('draws the landing’s five kinds at the size of their stage', () => {
    const height = sizeIn(stylesheet('components/landing/landing.css'), '.k-stage', 'height')[0]!;
    const layers = pages.get('/')!.tags.filter((t) => /\bk-layer\b/.test(t.attrs.class ?? ''));
    expect(layers.flatMap((l) => scales(l.inner))).toEqual(DIAGRAM_KINDS.map((k) => expect.closeTo(fit(wrap(), height, stillOf(`checkout/${k}`).box), 9)));
  });
});

describe('scrolling', () => {
  it('glides only on a page that has settled, for readers who allow motion', () => {
    const gliding = ['app/globals.css', 'app/site.css', 'components/docs/docs.css', 'components/landing/landing.css', 'components/examples/examples.css', 'components/viewer/viewer.css'].flatMap(stylesheet).filter((r) => r.declarations['scroll-behavior'] === 'smooth');
    expect(gliding.map((r) => [r.selectors, r.within])).toEqual([[['html.settled'], ['@media (prefers-reduced-motion: no-preference)']]]);
  });
});
