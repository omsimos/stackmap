import type { DiagramDraft } from '../types';
import { shopTables } from './gallery';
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

/** Pairs of an earlier and a later version. */
export const COMPARISONS = {
  'platform-change': [groupedPlatform, platformAfter],
  'shop-tables-change': [shopBefore, shopTables],
} as const satisfies Record<string, readonly [DiagramDraft, DiagramDraft]>;
