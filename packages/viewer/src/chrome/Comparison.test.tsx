import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LaidOutDiagram } from '@stackmap/core';
import { toScene } from '../canvas/scene';
import { emphasis } from '../explore/emphasis';
import { buildGraph } from '../explore/graph';
import { INITIAL } from '../explore/state';
import { flowOf } from '../motion/flowOf';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { comparisonLayouts } from '../samples/comparisons.layout';
import { ViewerShell } from './ViewerShell';

const show = (diagram: LaidOutDiagram) => render(<ViewerShell diagram={diagram} theme="light" onToggleTheme={() => {}} />).container;
const platform = comparisonLayouts['platform-change']!;
const trace = comparisonLayouts['checkout-trace-change']!;
const tables = comparisonLayouts['shop-tables-change']!;
const cardOf = (root: Element, id: string) => root.querySelector<HTMLElement>(`[data-card-id="${id}"]`)!;
const edgeOf = (root: Element, id: string) => root.querySelector(`path[data-edge-id="${id}"]`)!;
const emphasised = (root: Element) => [...root.querySelectorAll('.sm-card:not([data-emphasis="dim"])')].map((c) => c.getAttribute('data-card-id'));

describe('a comparison', () => {
  beforeEach(() => {
    innerWidth = 1440;
    location.hash = '';
  });

  it('marks cards in words, not only colour', () => {
    const root = show(platform);
    expect(cardOf(root, 'search')).toHaveAccessibleName('search, Database, added');
    expect(cardOf(root, 'blobs')).toHaveAccessibleName('assets, Storage, removed');
    expect(cardOf(root, 'blobs')).toHaveTextContent('Removed');
    expect(cardOf(root, 'db')).not.toHaveAttribute('data-change');
    expect(root.querySelector('[data-edge-label="e5"]')).toHaveTextContent('~ publish');
    expect(root.querySelector('[data-edge-label="e10"]')).toHaveTextContent('−');
    expect(root.querySelector('[data-edge-label="e2"]')).toBeNull();
  });

  it('tells of a span when it ran, and what it was of its own version once removed', () => {
    const root = show(trace);
    expect(cardOf(root, 'cart')).toHaveAccessibleName(/^GET cart, .+, 9 ms from \d+ ms$/);
    expect(screen.getByRole('list', { name: 'Bars' })).toHaveTextContent('When it ran before');
    fireEvent.click(cardOf(root, 'products'));
    const timing = screen.getByRole('heading', { name: 'Timing' }).parentElement!;
    expect(timing).toHaveTextContent('Duration420 ms');
    expect(timing).toHaveTextContent('Share of the whole30%');
  });

  it('counts the diagram as it is now, and the changes beside it', () => {
    show(platform);
    expect(screen.getByText('10 nodes · 10 connections')).toBeInTheDocument();
  });

  it('lights only what a hovered count stands for', () => {
    const root = show(platform);
    const row = within(screen.getByRole('list', { name: 'Changes' })).getByText('Removed').closest('li')!;
    fireEvent.mouseEnter(row);
    expect(emphasised(root)).toEqual(['blobs']);
    expect(edgeOf(root, 'e10')).not.toHaveAttribute('data-dim');
    expect(edgeOf(root, 'e11')).toHaveAttribute('data-dim');
    fireEvent.mouseLeave(row);
    expect(emphasised(root)).toHaveLength(platform.draft.nodes.length);
  });

  it('opens a listed change, with its old and new values', () => {
    show(platform);
    fireEvent.click(within(screen.getByRole('list', { name: 'Changed nodes' })).getByRole('button', { name: /events/ }));
    const fields = screen.getByRole('list', { name: 'What changed' });
    expect(fields).toHaveTextContent('Subtitle');
    expect(within(fields).getByText('RabbitMQ').tagName).toBe('DEL');
    expect(within(fields).getByText('Kafka').tagName).toBe('INS');
    const connections = screen.getByRole('list', { name: 'Connections' });
    expect(within(connections).getByRole('button', { name: /assets.*removed/ })).toBeInTheDocument();
  });

  it('keeps the neighbours of a removed card lit, but traces nothing through it', () => {
    const root = show(platform);
    fireEvent.click(cardOf(root, 'blobs'));
    expect(emphasised(root).sort()).toEqual(['blobs', 'jobs']);
    fireEvent.click(cardOf(root, 'web'));
    fireEvent.click(screen.getByRole('button', { name: /trace/i }));
    expect(emphasised(root)).not.toContain('blobs');
    expect(emphasised(root)).toContain('search');
  });

  it('marks the columns of a changed table', () => {
    const root = show(tables);
    const column = (name: string) => cardOf(root, 'orders').querySelector(`[data-column="${name}"]`)!.getAttribute('data-change');
    expect(['coupon_id', 'discount', 'placed_at', 'id'].map(column)).toEqual(['added', 'removed', 'changed', null]);
  });

  it('says when nothing differs', () => {
    show({ ...commerceApiLayout, changes: { nodes: {}, edges: {}, diagram: [] } });
    expect(screen.getByText('Nothing differs from the earlier version.')).toBeInTheDocument();
  });

  it('links the evidence of what was removed to the earlier source', () => {
    const node = { ...platform.draft.nodes.find((n) => n.id === 'blobs')!, evidence: [{ file: 'infra/s3.tf' }] };
    const draft = { ...platform.draft, source: { url: 'https://x.dev/new' }, nodes: platform.draft.nodes.map((n) => (n.id === 'blobs' ? node : n)) };
    const root = show({ ...platform, draft, changes: { ...platform.changes!, source: { url: 'https://x.dev/old' } } });
    fireEvent.click(cardOf(root, 'blobs'));
    expect(screen.getByRole('link', { name: 'infra/s3.tf' })).toHaveAttribute('href', 'https://x.dev/old/infra/s3.tf');
  });

  it('counts types as the header does, and names changed connections by their label', () => {
    show(platform);
    expect(within(screen.getByRole('list', { name: 'Legend' })).getByText('Storage').closest('li')).toHaveTextContent('0');
    expect(within(screen.getByRole('list', { name: 'Changed connections' })).getByRole('button', { name: /orders → events.*publish/ })).toBeInTheDocument();
  });

  it('plays nothing along a removed connection, whatever is under the pointer', () => {
    const { draft, changes } = platform;
    const graph = buildGraph(draft.nodes.map((n) => n.id), draft.edges);
    for (const peek of [null, 'queue', 'storage', 'removed'] as const) {
      const em = emphasis(draft, graph, { ...INITIAL, peek }, changes);
      expect(flowOf(toScene(platform), graph, INITIAL, em).pulses.map((p) => p.id)).not.toContain('e10');
    }
  });

  it('draws an end state as one once its only way out is removed', () => {
    const draft = { ...platform.draft, nodes: platform.draft.nodes.map((n) => (n.id === 'jobs' ? { ...n, type: 'success' as const } : n)) };
    const edges = Object.fromEntries(draft.edges.filter((e) => e.from === 'jobs').map((e) => [e.id, { status: 'removed' as const }]));
    expect(toScene({ ...platform, draft, changes: { nodes: {}, edges, diagram: [] } }).cards.find((c) => c.node.id === 'jobs')!.final).toBe(true);
  });

  it('leaves a plain diagram unmarked', () => {
    const root = show(commerceApiLayout);
    expect(root.querySelector('[data-change], [data-change-mark]')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Changes' })).toBeNull();
  });
});
