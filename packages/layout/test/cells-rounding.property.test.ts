import * as fc from 'fast-check';
import type { ElkNode } from 'elkjs/lib/elk-api';
import { expect, it, vi } from 'vitest';
import { layoutCells } from '../src/index';
import { nested, terminal } from './cells-arbitraries';

/** What ELK's sums are off by, added to each coordinate in turn. */
let hairs: number[] = [0];

vi.mock('../src/elk', async (original) => {
  const real = await original<typeof import('../src/elk')>();
  return {
    ...real,
    createElk: (large: boolean) => {
      const { elk, dispose } = real.createElk(large);
      const layout = async (graph: ElkNode) => {
        let next = 0;
        return JSON.parse(JSON.stringify(await elk.layout(graph)), (key, value: unknown) => (typeof value === 'number' && ['x', 'y'].includes(key) ? value + hairs[next++ % hairs.length]! : value)) as ElkNode;
      };
      return { elk: { layout }, dispose };
    },
  };
});

it('a hair’s breadth in ELK’s sums moves nothing to another cell', async () => {
  const hair = fc.integer({ min: -9, max: 9 }).map((n) => n * 1e-10);
  await fc.assert(
    fc.property(nested, fc.array(hair, { minLength: 7, maxLength: 7 }), async (d, off) => {
      hairs = [0];
      const exact = await layoutCells(d, terminal);
      hairs = off;
      expect(await layoutCells(d, terminal)).toEqual(exact);
    }),
    { numRuns: 30 },
  );
});
