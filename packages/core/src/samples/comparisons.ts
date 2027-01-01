import type { DiagramDraft } from '../types';
import { checkoutTrace, shopTables } from './gallery';
import { groupedPlatform } from './index';

const platformAfter: DiagramDraft = {
  ...groupedPlatform,
  nodes: [
    ...groupedPlatform.nodes
      .filter((n) => n.id !== 'blobs')
      .map((n) => (n.id === 'jobs' ? { ...n, card: { title: 'events', subtitle: 'Kafka' } } : n)),
    { id: 'search', type: 'database', group: 'data-tier', card: { title: 'search', subtitle: 'OpenSearch', brand: 'opensearch' } },
  ],
  edges: [
    ...groupedPlatform.edges.filter((e) => e.to !== 'blobs').map((e) => (e.id === 'e5' ? { ...e, label: 'publish' } : e)),
    { id: 'e11', from: 'jobs', to: 'search', kind: 'async', label: 'index' },
  ],
};

const shopBefore: DiagramDraft = {
  ...shopTables,
  nodes: shopTables.nodes
    .filter((n) => n.id !== 'coupons')
    .map((n) => {
      if (n.id !== 'orders') return n;
      const columns = n.card.columns!.filter((c) => c.name !== 'coupon_id').map((c) => (c.name === 'placed_at' ? { ...c, type: 'timestamp' } : c));
      return { ...n, card: { ...n.card, columns: [...columns, { name: 'discount', type: 'numeric(10,2)' }] } };
    }),
  edges: shopTables.edges.filter((e) => e.from !== 'coupons' && e.to !== 'coupons'),
};

// The query per cart line becomes one, and everything behind it moves up.
const SAVED = 380;
const checkoutAfter: DiagramDraft = {
  ...checkoutTrace,
  subtitle: 'POST /checkout, products read in one query',
  nodes: checkoutTrace.nodes
    .filter((n) => n.id !== 'products')
    .map((n) => {
      if (n.id === 'prices') return { ...n, duration: n.duration! - SAVED, card: { title: 'Price the cart', subtitle: 'catalog service' } };
      return n.start! > 500 ? { ...n, start: n.start! - SAVED } : n.duration! > 1000 ? { ...n, duration: n.duration! - SAVED } : n;
    })
    .concat({ id: 'products-batch', type: 'database', start: 108, duration: 34, card: { title: 'SELECT products', subtitle: 'WHERE id = ANY(…)', brand: 'postgresql' } }),
  edges: [...checkoutTrace.edges.filter((e) => e.to !== 'products'), { id: 'prices-batch', from: 'prices', to: 'products-batch' }],
  views: checkoutTrace.views!.map((v) => (v.id === 'pricing' ? { ...v, caption: 'One query for the whole cart', nodes: ['checkout', 'prices', 'products-batch'] } : v)),
  notes: [{ title: 'Where the time goes', items: ['Payment is 412 ms of 860 ms', 'The receipt is sent after the reply, so nobody waits for it'] }],
};

/** Pairs of an earlier and a later version. */
export const COMPARISONS = {
  'platform-change': [groupedPlatform, platformAfter],
  'shop-tables-change': [shopBefore, shopTables],
  'checkout-trace-change': [checkoutTrace, checkoutAfter],
} as const satisfies Record<string, readonly [DiagramDraft, DiagramDraft]>;
