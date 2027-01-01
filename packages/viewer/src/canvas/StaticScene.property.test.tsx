import { render } from '@testing-library/react';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isLaneKind, relationOf, type LaidOutDiagram } from '@stackmap/core';
import { laidOut } from './diagram.arbitrary';
import { relationMarkerId } from './RelationEnd';
import { StaticScene } from './StaticScene';

const runs = { numRuns: 60 };
const drawn = (body: (root: HTMLElement, d: LaidOutDiagram) => void) =>
  fc.assert(
    fc.property(laidOut(), (d) => {
      const { container, unmount } = render(<StaticScene diagram={d} />);
      body(container, d);
      unmount();
    }),
    runs,
  );
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const refersTo = (el: Element, name: string) => el.getAttribute(name)?.match(/^url\(#(.+)\)$/)?.[1];

describe('the drawn scene', () => {
  it('is painted lanes and frames first, then edges, then cards, then dots and labels', () =>
    drawn((root) => {
      const all = (sel: string) => [...root.querySelectorAll(sel)];
      const layers = [all('.sm-lane, .sm-phase'), all('.sm-frame'), all('svg.sm-edges'), all('.sm-card'), all('.sm-handle'), all('.sm-edge-label')].filter((l) => l.length);
      layers.slice(1).forEach((layer, i) => expect(before(layers[i]!.at(-1)!, layer[0]!)).toBe(true));
    }));

  it('ends every edge in an arrowhead that exists, its tip clear of the dot on the card', () =>
    drawn((root, d) => {
      const paths = [...root.querySelectorAll('path[data-edge-id]')];
      expect(paths).toHaveLength(d.draft.edges.length);
      if (d.draft.kind === 'database') return;
      for (const el of [...paths, ...root.querySelectorAll('[data-start-mark] line')]) {
        const id = refersTo(el, 'marker-end');
        const marker = root.querySelector(`marker[id="${id}"]`);
        expect(marker).not.toBeNull();
        const tip = Math.max(...marker!.querySelector('path')!.getAttribute('d')!.match(/-?[\d.]+(?=,)/g)!.map(Number));
        // A dot is 7px across, centred where the edge ends.
        expect(Number(marker!.getAttribute('refX')) - tip).toBeGreaterThan(3.5);
      }
    }));

  it('ends every relation in the symbols of its cardinality, which exist and reach both tables', () =>
    drawn((root, d) => {
      if (d.draft.kind !== 'database') return;
      for (const edge of d.draft.edges) {
        const path = root.querySelector(`path[data-edge-id="${edge.id}"]`)!;
        const ends = relationOf(d.draft, edge);
        for (const [attribute, end] of [['marker-start', ends.from], ['marker-end', ends.to]] as const) {
          const marker = root.querySelector(`marker[id="${refersTo(path, attribute)}"]`)!;
          expect(marker.id.startsWith(relationMarkerId('', end, null))).toBe(true);
          const [x, , width] = marker.getAttribute('viewBox')!.split(' ').map(Number);
          expect(Number(marker.getAttribute('refX'))).toBeLessThan(x! + width!);
        }
      }
    }));

  it('cuts a crossed line with a mask that exists and covers the whole line', () =>
    drawn((root, d) => {
      for (const el of root.querySelectorAll('path[data-edge-id][mask]')) {
        const mask = root.querySelector(`mask[id="${refersTo(el, 'mask')}"]`)!;
        const n = (name: string) => Number(mask.getAttribute(name));
        for (const p of d.edges[el.getAttribute('data-edge-id')!]!) {
          expect(p.x > n('x') && p.x < n('x') + n('width') && p.y > n('y') && p.y < n('y') + n('height')).toBe(true);
        }
      }
    }));

  it('fills a group everywhere but on a lane, and keeps a lane’s name inside its rail', () =>
    drawn((root, d) => {
      const lanes = root.querySelectorAll<HTMLElement>('.sm-lane');
      expect(lanes).toHaveLength(d.draft.lanes?.length ?? 0);
      for (const f of root.querySelectorAll<HTMLElement>('.sm-frame')) expect(f.style.background === 'transparent').toBe(lanes.length > 0);
      for (const l of lanes) expect(l.firstElementChild).toHaveClass('w-[128px]');
    }));

  it('gives anything it may cut short its full text on hover', () =>
    drawn((root, d) => {
      const cut = [...root.querySelectorAll('.truncate')];
      expect(cut.length).toBeGreaterThanOrEqual(d.draft.nodes.length);
      for (const el of cut) expect(el.getAttribute('title')).toBe(el.textContent);
      if (d.draft.phases?.length && !isLaneKind(d.draft.kind) && d.draft.kind !== 'sequence') {
        expect(root.querySelectorAll('.sm-phase .truncate[title]')).toHaveLength(d.draft.phases.length);
      }
    }));

  it('marks each start state of a lifecycle, and nothing else', () =>
    drawn((root, d) => {
      const starts = d.draft.kind === 'lifecycle' ? d.draft.nodes.filter((n) => n.type === 'start').map((n) => n.id) : [];
      expect([...root.querySelectorAll('[data-start-mark]')].map((el) => el.getAttribute('data-start-mark'))).toEqual(starts);
    }));
});
