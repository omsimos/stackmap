import { render } from '@testing-library/react';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cardSize, cardTextSlots, SPAN, NODE_TYPES, type CardVariant, type DiagramNode } from '@stackmap/core';
import { cardData } from '../canvas/diagram.arbitrary';
import { hasBrand } from '../icons/BrandIcon';
import { NodeCard } from './NodeCard';
import { SpanRow } from './SpanRow';
import { StepCard } from './StepCard';
import { TableCard } from './TableCard';

const node: fc.Arbitrary<DiagramNode> = fc.record({ id: fc.constant('n'), type: fc.constantFrom(...NODE_TYPES), card: cardData });
const stacked = fc.constantFrom<CardVariant>('full', 'compact', 'table');
const variant = fc.oneof(stacked, fc.constant<CardVariant>('span'));
const Span = ({ node: n }: { node: DiagramNode }) => (
  <SpanRow node={{ ...n, start: 0, duration: 5 }} row={{ x: 0, y: 0, width: 600, height: SPAN.height }} span={{ depth: 1, bar: { x: 300, y: 11, width: 90, height: 18 }, label: 398 }} />
);
const CARDS = { full: NodeCard, compact: StepCard, table: TableCard, span: Span };
const card = (n: DiagramNode, v: CardVariant) => {
  const Card = CARDS[v];
  return render(<Card node={n} />);
};
const px = (el: HTMLElement) => Number.parseFloat(el.style.height || '0');

describe('a card', () => {
  it('shows every text it is measured for, each with its full text on hover', () =>
    fc.assert(
      fc.property(node, variant, (n, v) => {
        const { container, unmount } = card(n, v);
        const cut = [...container.querySelectorAll('.truncate')];
        for (const el of cut) expect(el.getAttribute('title')).toBe(el.textContent);
        expect(cut.map((el) => el.textContent).sort()).toEqual(cardTextSlots(n.card, v).map((s) => s.text).sort());
        unmount();
      }),
    ));

  it('is exactly as tall as the layout reserved, and its sections add up to it', () =>
    fc.assert(
      fc.property(node, stacked, (n, v) => {
        const { container, unmount } = card(n, v);
        const root = container.firstElementChild as HTMLElement;
        const { width, height } = cardSize(n.card, v);
        expect([root.style.width, root.style.height]).toEqual([`${width}px`, `${height}px`]);
        const sections = [...root.children].map((el) => {
          const s = el as HTMLElement;
          if (s.dataset.testid === 'card-rows') return 2 * Number.parseFloat(s.style.paddingBlock) + [...s.children].reduce((sum, r) => sum + px(r as HTMLElement), 0);
          if (s.style.marginBottom) return px(s.firstElementChild as HTMLElement) + Number.parseFloat(s.style.marginBottom);
          return px(s);
        });
        expect(sections.reduce((a, b) => a + b, 0)).toBe(height);
        unmount();
      }),
    ));

  it('is a link only where the author gave an address, and never a tab stop of its own', () =>
    fc.assert(
      fc.property(node, (n) => {
        const { container, unmount } = card(n, 'full');
        const links = [...container.querySelectorAll('a')];
        expect(links.map((a) => a.getAttribute('href'))).toEqual(n.card.cta?.href ? [n.card.cta.href] : []);
        expect(!!container.querySelector('[data-testid="card-cta"]')).toBe(!!n.card.cta);
        for (const el of container.querySelectorAll<HTMLElement>('a, button, [tabindex]')) expect(el.tabIndex).toBe(-1);
        unmount();
      }),
    ));

  it('wears the brand’s mark when we ship it, else its type’s: exactly one either way', () =>
    fc.assert(
      fc.property(node, variant, (n, v) => {
        const { container, unmount } = card(n, v);
        const icons = [...container.querySelectorAll('[data-icon]')].map((el) => el.getAttribute('data-icon'));
        expect(icons).toEqual([n.card.brand && hasBrand(n.card.brand) ? 'brand' : 'type']);
        unmount();
      }),
    ));
});

it('no name that is not a brand we ship is mistaken for one', () =>
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.constantFrom('constructor', '__proto__', 'toString', 'hasOwnProperty')), (slug) => {
      fc.pre(!['postgresql', 'redis'].includes(slug));
      const { container, unmount } = card({ id: 'n', type: 'service', card: { title: 'T', brand: slug } }, 'full');
      expect(container.querySelector('[data-icon="brand"] path[d]') !== null).toBe(hasBrand(slug));
      expect(container.querySelectorAll('[data-icon]')).toHaveLength(1);
      unmount();
    }),
  ));
