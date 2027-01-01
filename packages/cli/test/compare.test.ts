import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareDiagrams, DIAGRAM_KINDS, type DiagramDraft, type LaidOutDiagram } from '@stackmap/core';
import { COMPARISONS } from '@stackmap/core/comparisons';
import { layoutComparison } from '@stackmap/layout';
import { sound } from '../../schema/test/sound';
import { deliverCommand } from '../src/commands';
import { EMPTY_DATA_BLOCK } from '../src/embed';
import { run } from '../src/run';
import { serve, type ServeHandle } from '../src/serve';

const TEMPLATE = `<!doctype html><html><head><title>stackmap</title></head><body><div id="root"></div>${EMPTY_DATA_BLOCK}</body></html>`;
const [before, after] = COMPARISONS['platform-change'];
let dir: string;
let server: ServeHandle | undefined;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'stackmap-compare-'))));
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});
const file = (name: string, content: unknown) => {
  const path = join(dir, name);
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
};
const embedded = (html: string) => JSON.parse(/id="stackmap-data"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!) as LaidOutDiagram;
const deliver = (later: unknown, earlier: unknown) => deliverCommand(file('after.json', later), { template: TEMPLATE, compare: file('before.json', earlier) });

describe('deliver --compare', () => {
  it('writes both versions and sums up what changed', async () => {
    const { code, stdout } = await deliver(after, before);
    expect(code).toBe(0);
    expect(stdout.split('\n')[1]).toMatch(/^compared with .*before\.json · 2 added, 2 removed, 2 changed$/);
    const { draft, changes } = embedded(readFileSync(join(dir, 'after.html'), 'utf8'));
    expect(changes!.nodes).toMatchObject({ blobs: { status: 'removed' }, search: { status: 'added' }, jobs: { status: 'changed' } });
    expect(draft.nodes.map((n) => n.id)).toContain('blobs');
  });

  it('leaves a plain delivery as it was', async () => {
    const { stdout } = await deliverCommand(file('after.json', after), { template: TEMPLATE });
    expect(stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(embedded(readFileSync(join(dir, 'after.html'), 'utf8'))).not.toHaveProperty('changes');
  });

  it('says so when nothing changed', async () => {
    expect((await deliver(after, after)).stdout).toMatch(/· no changes\n$/);
    expect((await deliver({ ...after, title: 'Renamed' }, after)).stdout).toMatch(/· same nodes and connections\n$/);
  });

  it('names the earlier file when that is the one at fault', async () => {
    const wrong = { ...before, edges: [...before.edges, { id: 'dangling', from: 'web', to: 'nowhere' }] };
    await expect(deliver(after, wrong)).resolves.toMatchObject({ code: 2, stderr: expect.stringMatching(/can't compare with .*before\.json: it has an error, the first refs\/unknown-node at \/edges\/10\/to/) });
    await expect(deliver(after, '{')).resolves.toMatchObject({ code: 2, stderr: expect.stringContaining('schema/invalid-json') });
  });

  it('refuses two kinds, and to overwrite the earlier version', async () => {
    await expect(deliver(after, COMPARISONS['shop-tables-change'][0])).resolves.toMatchObject({ code: 2, stderr: expect.stringContaining('the two are not of one kind (database, then architecture)') });
    const earlier = file('before.json', before);
    await expect(deliverCommand(file('after.json', after), { template: TEMPLATE, compare: earlier, out: earlier })).resolves.toMatchObject({ code: 2 });
    expect(JSON.parse(readFileSync(earlier, 'utf8'))).toEqual(before);
  });

  it('refuses versions that hold too much together', async () => {
    const many = (prefix: string): DiagramDraft => ({ kind: 'architecture', title: 'Big', nodes: Array.from({ length: 300 }, (_, i) => ({ id: `${prefix}${i}`, type: 'service', card: { title: 'n' } })), edges: [] });
    await expect(deliver(many('a'), many('b'))).resolves.toMatchObject({ code: 2, stderr: expect.stringContaining('too little in common') });
  });

  it('is not for validate', async () => {
    expect((await run(['validate', 'a.json', '--compare', 'b.json'], '0.0.0')).stderr).toContain('--compare applies to deliver and serve');
  });
});

it('serve --compare shows the changes from the earlier version as it was at the start', async () => {
  server = await serve(file('after.json', after), { template: TEMPLATE, port: 0, compare: file('before.json', before) });
  file('before.json', after);
  expect(embedded(await (await fetch(server.url)).text()).changes!.nodes).toHaveProperty('search');
});

it('serve --compare blames the comparison, not the file, when the two are of different kinds', async () => {
  const logs: string[] = [];
  server = await serve(file('after.json', after), { template: TEMPLATE, port: 0, compare: file('before.json', COMPARISONS['shop-tables-change'][0]), log: (line) => logs.push(line) });
  const reader = (await fetch(`${server.url}/events`)).body!.getReader();
  let seen = '';
  while (!seen.includes('data: ')) seen += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  expect(seen).toContain('compare/mismatch');
  expect(seen).not.toContain('restore');
});

describe.each(DIAGRAM_KINDS)('two %s diagrams', (kind) => {
  it('always lay out as one, the same every time', async () => {
    await fc.assert(
      fc.asyncProperty(fc.tuple(sound(kind), sound(kind)), async ([a, b]) => {
        const laid = await layoutComparison(compareDiagrams(a, b));
        for (const e of laid.draft.edges) expect(laid.edges[e.id]!.length).toBeGreaterThan(1);
        for (const n of laid.draft.nodes) expect(laid.nodes[n.id]).toBeDefined();
        // A waterfall marks the rows, not the lines between their icons.
        const marked = kind === 'waterfall' ? [] : Object.keys(laid.changes!.edges);
        for (const id of marked) expect(laid.labels, `a place for the mark on ${id}`).toHaveProperty([id]);
        expect(await layoutComparison(compareDiagrams(a, b))).toEqual(laid);
      }),
      { numRuns: 40 },
    );
  });
});
