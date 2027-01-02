import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BRAND_SLUGS, NODE_TYPES } from '@stackmap/core';
import { BRANDED_SLUGS, BrandIcon, hasBrand } from './BrandIcon';
import { BRANDS } from './brands.gen';
import { brandMarks, creditTable } from '../../scripts/brand-marks';
import { TypeIcon } from './TypeIcon';

describe('TypeIcon', () => {
  it.each(NODE_TYPES)('renders an icon for %s', (type) => {
    const { container } = render(<TypeIcon type={type} size={18} />);
    const svg = container.querySelector('svg[data-icon="type"]');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('BrandIcon', () => {
  it('renders a known brand as an accessible currentColor glyph', () => {
    const { getByRole } = render(<BrandIcon slug="postgresql" size={18} />);
    const svg = getByRole('img', { name: 'PostgreSQL' });
    expect(svg).toHaveAttribute('fill', 'currentColor');
    expect(svg).toHaveAttribute('data-icon', 'brand');
  });

  it('renders exactly the allowlist the validator checks against', () => {
    expect(BRANDED_SLUGS).toEqual([...BRAND_SLUGS]);
  });

  it('matches its sources (run `bun run icons:gen` after changing BRAND_SLUGS or upgrading simple-icons)', () => {
    expect(BRANDS).toEqual(Object.fromEntries(brandMarks().map(([slug, { title, path }]) => [slug, { title, path }])));
  });

  it('credits every mark whose licence asks for it', () => {
    expect(readFileSync('../../THIRD_PARTY_NOTICES.md', 'utf8').replaceAll('\r\n', '\n')).toContain(creditTable());
  });

  it('hasBrand rejects unknown and prototype slugs', () => {
    expect(hasBrand('redis')).toBe(true);
    expect(hasBrand('nope')).toBe(false);
    expect(hasBrand('constructor')).toBe(false);
    expect(hasBrand('__proto__')).toBe(false);
  });

  it('renders nothing for an unknown slug', () => {
    const { container } = render(<BrandIcon slug="nope" size={18} />);
    expect(container).toBeEmptyDOMElement();
  });
});
