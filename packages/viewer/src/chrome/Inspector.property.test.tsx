import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as fc from 'fast-check';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { CardData, DiagramDraft, DiagramNode } from '@stackmap/core';
import { GALLERY } from '@stackmap/core/gallery';
import { sessions } from '../explore/draft.arbitrary';
import { ExploreProvider, useExplore, type Explore } from '../explore/ExploreContext';
import type { ExploreAction } from '../explore/state';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { Inspector } from './Inspector';

function open(draft: DiagramDraft) {
  cleanup();
  let latest!: Explore;
  function Panel() {
    const [collapsed, setCollapsed] = useState(false);
    latest = useExplore();
    return <Inspector collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />;
  }
  render(
    <ExploreProvider draft={draft} syncHash={false}>
      <Panel />
    </ExploreProvider>,
  );
  return (a: ExploreAction) => act(() => latest.dispatch(a));
}

const { draft: sample } = commerceApiLayout;
function inspect(change: Partial<DiagramNode>, source?: DiagramDraft['source']) {
  const [first, ...rest] = sample.nodes;
  open({ ...sample, source, nodes: [{ ...first!, ...change }, ...rest] })({ type: 'select', id: first!.id });
  return [...document.querySelectorAll('a')];
}

describe('the inspector', () => {
  const text = fc.constantFrom('A', 'Some words');
  const facts = fc.array(fc.record({ label: text, value: text }), { maxLength: 2 });
  const parts = {
    subtitle: text,
    tag: text,
    rows: facts,
    stats: facts,
    statsNote: text,
    footer: fc.record({ left: fc.record({ text }), right: fc.record({ text }) }, { requiredKeys: [] }),
  };
  const cta = fc.record({ label: text, href: fc.webUrl() }, { requiredKeys: ['label'] });
  // Any set of parts as often as any other, so a card with a link and nothing to list turns up too.
  const cards: fc.Arbitrary<CardData> = fc
    .subarray(Object.keys(parts) as (keyof typeof parts)[])
    .chain((shown) => fc.record({ title: text, cta: fc.option(cta, { nil: undefined }), ...Object.fromEntries(shown.map((part) => [part, parts[part]])) }));

  it('shows a card’s link whenever it has one, whatever else the card holds', () =>
    fc.assert(
      fc.property(cards, (card) => {
        const links = inspect({ card, evidence: undefined });
        expect(links.map((a) => [a.getAttribute('href'), a.textContent])).toEqual(card.cta?.href ? [[card.cta.href, card.cta.label]] : []);
      }),
    ));

  it('links evidence to that very file and line, whatever characters its path has', () => {
    const awkward = fc.constantFrom('a b.ts', '#1.md', '100%.ts', 'what?.ts', '%2F', 'é.ts', '[id]', '&=+;,.ts', '\ud800.ts');
    // Whole characters, no "\" and no "." or ".." segment: the schema's repo paths, less the "." a URL drops.
    const segment = fc.oneof(awkward, fc.string({ unit: 'grapheme', minLength: 1, maxLength: 6 }).filter((s) => !/[/\\]|^\.{1,2}$/.test(s)));
    // Half a surrogate pair has no place in a URL: like the browser, the link shows U+FFFD for it.
    const inUrl = (s: string) => new TextDecoder().decode(new TextEncoder().encode(s));
    const file = fc.array(segment, { minLength: 1, maxLength: 4 }).map((s) => s.join('/')).filter((f) => !f.includes('://'));
    return fc.assert(
      fc.property(fc.webUrl(), file, fc.option(fc.integer({ min: 1 }), { nil: undefined }), (url, path, line) => {
        const [link] = inspect({ evidence: [{ file: path, line }], card: { title: 'A' } }, { url });
        const { origin, pathname, search, hash } = new URL(link!.href);
        const folder = new URL(url.replace(/\/*$/, '/'));
        expect(origin).toBe(folder.origin);
        expect(pathname.startsWith(folder.pathname)).toBe(true);
        expect(pathname.slice(folder.pathname.length).split('/').map(decodeURIComponent)).toEqual(inUrl(path).split('/'));
        expect({ search, hash }).toEqual({ search: '', hash: line ? `#L${line}` : '' });
      }),
    );
  });

  it('keeps focus on its toggle, and the toggle in reach, however often it is pressed and whatever is shown', () =>
    fc.assert(
      fc.property(
        sessions.chain((s) => fc.record({ draft: fc.constant(s.draft), script: fc.array(fc.oneof(fc.constant('toggle' as const), ...s.actions.map((a) => fc.constant(a))), { maxLength: 12 }) })),
        ({ draft, script }) => {
          const send = open(draft);
          let shown = true;
          for (const step of script) {
            if (step !== 'toggle') send(step);
            const toggle = document.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
            expect(toggle).toHaveAttribute('aria-expanded', String(shown));
            if (step !== 'toggle') continue;
            toggle.focus();
            fireEvent.click(toggle);
            shown = !shown;
            expect(document.activeElement).toBe(document.querySelector('button[aria-expanded]'));
            expect(document.activeElement).toHaveAttribute('aria-expanded', String(shown));
          }
        },
      ),
    ));
});

it('the inspector of a waterfall tells when a span runs, and what of it is its own', () => {
  const send = open(GALLERY['checkout-trace']);
  const timing = () => [...screen.getByRole('heading', { name: 'Timing' }).parentElement!.querySelectorAll('dl > div')].map((row) => [...row.children].map((c) => c.textContent).join(' '));
  send({ type: 'select', id: 'prices' });
  expect(timing()).toEqual(['Start 98 ms', 'End 534 ms', 'Duration 436 ms', 'Share of the whole 31%', 'Own time 16 ms']);
  send({ type: 'select', id: 'products' });
  expect(timing()).toEqual(['Start 106 ms', 'End 526 ms', 'Duration 420 ms', 'Share of the whole 30%']);
});

describe('the inspector of a database diagram', () => {
  const items = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('listitem').map((li) => li.textContent);

  it('explains the line ends and column marks the diagram uses, and no others', () => {
    open(GALLERY['shop-tables']);
    expect(items('Relation ends')).toEqual(['One', 'Zero or one', 'Zero or many']);
    expect(items('Column marks')).toEqual(['PKPrimary key', 'FKForeign key', 'UQUnique', '?Can be null']);

    open({
      ...GALLERY['shop-tables'],
      nodes: ['a', 'b'].map((id) => ({ id, type: 'table', card: { title: id, columns: [{ name: 'id', pk: true }] } })),
      edges: [{ id: 'e', from: 'a', to: 'b', cardinality: 'many-to-many' }],
      groups: [],
      views: [],
    });
    expect(items('Relation ends')).toEqual(['Zero or many']);
    expect(items('Column marks')).toEqual(['PKPrimary key']);
  });

  it('spells out a table’s columns and reads each relation from its side', () => {
    const send = open(GALLERY['shop-tables']);
    send({ type: 'select', id: 'orders' });
    const coupon = screen.getByText('coupon_id', { selector: 'dt' }).parentElement!;
    expect(coupon).toHaveTextContent('coupon_iduuidForeign key, can be null');
    expect(screen.getByRole('button', { name: /customers/ })).toHaveTextContent('customer_id = idmany to one');
    expect(screen.getByRole('button', { name: /order_items/ })).toHaveTextContent('id = order_idone to many');

    send({ type: 'select', id: 'customers' });
    expect(screen.getByRole('button', { name: /orders/ })).toHaveTextContent('id = customer_idone to many');
  });
});
