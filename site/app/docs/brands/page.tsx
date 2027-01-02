import { Check } from 'lucide-react';
import { BRAND_SLUGS } from '@stackmap/core';
import { BrandGrid } from '@/components/docs/BrandGrid';
import { DocsShell } from '@/components/docs/DocsShell';
import { C, DocHead, P } from '@/components/docs/prose';
import brandTitles from '@/generated/brand-titles.json';
import { pageMeta } from '@/lib/seo';

const TITLES: Record<string, string> = brandTitles;

export const metadata = pageMeta('/docs/brands', {
  title: 'Brand slugs',
  description: 'Every logo a stackmap card can show: the slugs nodes[].card.brand accepts.',
});

export default function BrandsPage() {
  return (
    <DocsShell href="/docs/brands">
      <DocHead
        crumb="Reference"
        title="Brand slugs"
        lede={
          <>
            The values <C>nodes[].card.brand</C> accepts, all {BRAND_SLUGS.length} of them. The logos come from Simple Icons and LogoForge. Anything else is a warning, and the card shows its type icon
            instead.
          </>
        }
      />
      <P muted>The logo only sits in the icon tile; the node’s type still sets the colour. Click a slug to copy it.</P>
      <BrandGrid total={BRAND_SLUGS.length}>
        {BRAND_SLUGS.map((slug) => {
          const title = TITLES[slug]!;
          return (
            <li key={slug} id={slug} className="br" data-slug={slug} data-hay={`${slug} ${title.toLowerCase()}`}>
              <button type="button" className="br-b" aria-label={`Copy ${slug} (${title})`}>
                <svg width="18" height="18" fill="currentColor" aria-hidden="true">
                  <use href={`/brands.svg#${slug}`} />
                </svg>
                <span className="col">
                  <span className="mono">{slug}</span>
                  <span className="br-n2">{title}</span>
                </span>
                <span className="br-ok" aria-hidden="true">
                  <Check size={12} strokeWidth={2.5} />
                </span>
              </button>
            </li>
          );
        })}
      </BrandGrid>
    </DocsShell>
  );
}
