import { describe, expect, it } from 'vitest';
import { compareDiagrams, countChanges } from '../src/compare';
import { relationOf } from '../src/relations';
import type { DiagramDraft, DiagramEdge, DiagramNode } from '../src/types';

const node = (id: string, over: Partial<DiagramNode> = {}): DiagramNode => ({ id, type: 'service', card: { title: id }, ...over });
const edge = (id: string, from: string, to: string, over: Partial<DiagramEdge> = {}): DiagramEdge => ({ id, from, to, ...over });
const draft = (nodes: DiagramNode[], edges: DiagramEdge[] = [], over: Partial<DiagramDraft> = {}): DiagramDraft => ({ kind: 'architecture', title: 'Shop', nodes, edges, ...over });
const ids = (list: { id: string }[]) => list.map((x) => x.id);

describe('compareDiagrams', () => {
  it('puts what was removed back behind what it followed', () => {
    const { draft: both, changes } = compareDiagrams(draft([node('z'), node('a'), node('x'), node('y'), node('b')]), draft([node('b'), node('a'), node('new')]));
    expect(ids(both.nodes)).toEqual(['z', 'b', 'a', 'x', 'y', 'new']);
    expect(changes.nodes).toEqual({ z: { status: 'removed' }, x: { status: 'removed' }, y: { status: 'removed' }, new: { status: 'added' } });
  });

  it('says what reads differently on a card, before and after', () => {
    const was = node('api', { card: { title: 'API', rows: [{ label: 'Runtime', value: 'Node 20' }, { label: 'Region', value: 'eu' }] } });
    const is = node('api', { type: 'gateway', card: { title: 'API', subtitle: 'public', rows: [{ label: 'Runtime', value: 'Node 22' }, { label: 'Owner', value: 'core' }] } });
    const { changes } = compareDiagrams(draft([was]), draft([is]));
    expect(changes.nodes.api).toEqual({
      status: 'changed',
      fields: [
        { field: 'Subtitle', before: undefined, after: 'public' },
        { field: 'Type', before: 'Service', after: 'Gateway' },
        { field: 'Runtime', before: 'Node 20', after: 'Node 22' },
        { field: 'Region', before: 'eu', after: undefined },
        { field: 'Owner', before: undefined, after: 'core' },
      ],
    });
  });

  it('leaves out evidence: a moved line is not a change to the system', () => {
    const at = (line: number) => draft([node('api', { evidence: [{ file: 'src/api.ts', line }] })]);
    expect(compareDiagrams(at(3), at(90)).changes).toEqual({ nodes: {}, edges: {}, diagram: [] });
  });

  it('follows a connection that was only given a new id', () => {
    const nodes = [node('a'), node('b')];
    const { changes } = compareDiagrams(draft(nodes, [edge('e1', 'a', 'b', { label: 'reads' })]), draft(nodes, [edge('a-b', 'a', 'b', { label: 'writes' })]));
    expect(changes.edges).toEqual({ 'a-b': { status: 'changed', fields: [{ field: 'Label', before: 'reads', after: 'writes' }] } });
  });

  it('takes a connection that now joins other nodes for two', () => {
    const nodes = [node('a'), node('b'), node('c')];
    const { draft: both, changes } = compareDiagrams(draft(nodes, [edge('e', 'a', 'b')]), draft(nodes, [edge('e', 'a', 'c')]));
    expect(both.edges).toEqual([edge('e-before', 'a', 'b'), edge('e', 'a', 'c')]);
    expect(changes.edges).toEqual({ e: { status: 'added' }, 'e-before': { status: 'removed' } });
  });

  it('keeps a removed group only around what it held', () => {
    const before = draft([node('a', { group: 'inner' }), node('b', { group: 'other' })], [], { groups: [{ id: 'outer', label: 'Outer' }, { id: 'inner', label: 'Inner', parent: 'outer' }, { id: 'other', label: 'Other' }] });
    const { draft: both, changes } = compareDiagrams(before, draft([node('b')]));
    expect(ids(both.groups!)).toEqual(['outer', 'inner']);
    expect(changes.diagram).toEqual(['Outer', 'Inner', 'Other'].map((label) => ({ field: 'Group', before: label, after: undefined })));
    expect(changes.nodes.b).toBeUndefined();
  });

  it('reports a group drawn around nodes, or dissolved, once; a node that joins, leaves or changes groups itself', () => {
    const groups = [{ id: 'g', label: 'Core' }, { id: 'h', label: 'Edge' }];
    const loose = draft([node('a'), node('b')], []);
    const grouped = draft([node('a', { group: 'g' }), node('b', { group: 'g' })], [], { groups: [groups[0]!] });
    const of = (x: typeof loose, y: typeof loose) => compareDiagrams(x, y).changes;
    expect(of(loose, grouped)).toEqual({ nodes: {}, edges: {}, diagram: [{ field: 'Group', before: undefined, after: 'Core' }] });
    expect(of(grouped, loose)).toEqual({ nodes: {}, edges: {}, diagram: [{ field: 'Group', before: 'Core', after: undefined }] });
    const left = draft([node('a', { group: 'g' }), node('b')], [], { groups: [groups[0]!] });
    expect(of(grouped, left).nodes).toEqual({ b: { status: 'changed', fields: [{ field: 'Group', before: 'Core', after: undefined }] } });
    const changed = draft([node('a', { group: 'g' }), node('b', { group: 'h' })], [], { groups });
    expect(of(grouped, changed).nodes).toEqual({ b: { status: 'changed', fields: [{ field: 'Group', before: 'Core', after: 'Edge' }] } });
  });

  it('reports a renamed group once, not on each of its nodes', () => {
    const of = (label: string) => draft([node('a', { group: 'g' })], [], { groups: [{ id: 'g', label }] });
    expect(compareDiagrams(of('Core'), of('Platform')).changes).toEqual({ nodes: {}, edges: {}, diagram: [{ field: 'Group', before: 'Core', after: 'Platform' }] });
  });

  it('shows the columns a table dropped, gained and changed in their place', () => {
    const table = (columns: DiagramNode['card']['columns']) => draft([node('users', { type: 'table', card: { title: 'users', columns } })], [], { kind: 'database' });
    const { draft: both, changes } = compareDiagrams(table([{ name: 'id', pk: true }, { name: 'name', type: 'text' }, { name: 'email', type: 'text' }]), table([{ name: 'id', pk: true }, { name: 'email', type: 'citext' }, { name: 'phone', type: 'text', nullable: true }]));
    expect(both.nodes[0]!.card.columns!.map((c) => c.name)).toEqual(['id', 'name', 'email', 'phone']);
    expect(changes.nodes.users!.columns).toEqual([{ name: 'name', status: 'removed' }, { name: 'email', status: 'changed' }, { name: 'phone', status: 'added' }]);
  });

  it('does not take columns a version left unsaid for dropped ones', () => {
    const table = (columns?: DiagramNode['card']['columns']) => draft([node('users', { type: 'table', card: { title: 'users', ...(columns && { columns }) } })], [], { kind: 'database' });
    const { draft: both, changes } = compareDiagrams(table([{ name: 'id' }, { name: 'email' }]), table());
    expect(both.nodes[0]!.card.columns).toBeUndefined();
    expect(changes.nodes.users).toEqual({ status: 'changed', fields: [{ field: 'Columns', before: '2 listed', after: undefined }] });
  });

  it('marks the fewest messages that explain a new order', () => {
    const nodes = [node('a'), node('b')];
    const order = (...labels: string[]) => draft(nodes, labels.map((l) => edge(l, 'a', 'b', { label: l })), { kind: 'sequence' });
    const { changes } = compareDiagrams(order('one', 'two', 'three', 'four'), order('four', 'one', 'two', 'three'));
    expect(changes.edges).toEqual({ four: { status: 'changed', fields: [{ field: 'Position', before: '4', after: '1' }] } });
  });

  it('is not misled by message ids that were numbered again', () => {
    const nodes = [node('a'), node('b')];
    const messages = (...labels: string[]) => draft(nodes, labels.map((label, i) => edge(`m${i + 1}`, 'a', 'b', { label })), { kind: 'sequence' });
    const { changes } = compareDiagrams(messages('login', 'fetch', 'save'), messages('hello', 'login', 'fetch', 'save'));
    expect(changes.edges).toEqual({ m1: { status: 'added' } });
  });

  it('takes a group, lane, phase or view with a new id and the same label for the same one', () => {
    const grouped = (id: string, over: string[] = []) =>
      draft([node('a', { group: id }), ...over.map((x) => node(x, { group: id }))], [], { groups: [{ id, label: 'Core' }], phases: [{ id: `p-${id}`, label: 'First', nodes: ['a'] }], views: [{ id: `v-${id}`, label: 'Main', nodes: ['a'] }] });
    const { draft: both, changes } = compareDiagrams(grouped('old', ['gone']), grouped('new'));
    expect(changes).toEqual({ nodes: { gone: { status: 'removed' } }, edges: {}, diagram: [] });
    expect(both.nodes.map((n) => n.group)).toEqual(['new', 'new']);
  });

  it('reports what the diagram itself says and holds', () => {
    const of = (over: Partial<DiagramDraft>) => draft([node('a'), node('b')], [], over);
    const diagram = (x: Partial<DiagramDraft>, y: Partial<DiagramDraft>) => compareDiagrams(of(x), of(y)).changes.diagram;
    const core = { id: 'g', label: 'Core' };
    const note = (item: string) => ({ notes: [{ title: 'Risks', items: [item] }] });
    expect(diagram(note('none'), note('one host'))).toEqual([{ field: 'Note: Risks', before: 'none', after: 'one host' }]);
    expect(diagram({ groups: [{ ...core, tone: 'security' }] }, { groups: [core] })).toEqual([{ field: 'Group', before: 'Core, a trust boundary', after: 'Core, no trust boundary' }]);
    const edgeGroup = { id: 'h', label: 'Edge' };
    expect(diagram({ groups: [edgeGroup, core] }, { groups: [edgeGroup, { ...core, parent: 'h' }] })).toEqual([{ field: 'Group', before: 'Core, on its own', after: 'Core, in Edge' }]);
    expect(diagram({ phases: [{ id: 'x', label: 'X', nodes: ['a'] }, { id: 'y', label: 'Y', nodes: ['b'] }] }, { phases: [{ id: 'y', label: 'Y', nodes: ['b'] }, { id: 'x', label: 'X', nodes: ['a'] }] })).toEqual([{ field: 'Phase order', before: 'X, Y', after: 'Y, X' }]);
    const view = { id: 'v', label: 'Main', nodes: ['a'] };
    expect(diagram({ views: [view] }, {})).toEqual([{ field: 'View', before: 'Main', after: undefined }]);
    expect(diagram({ views: [view] }, { views: [{ ...view, caption: 'Start here', nodes: ['b'] }] })).toEqual([
      { field: 'Caption of Main', before: undefined, after: 'Start here' },
      { field: 'Shown in Main', before: 'a', after: 'b' },
    ]);
  });

  it('reports made-up figures replaced by measured ones', () => {
    const of = (illustrative?: boolean) => draft([node('a')], [], { illustrative });
    expect(compareDiagrams(of(true), of()).changes.diagram).toEqual([{ field: 'Figures', before: 'illustrative', after: undefined }]);
    expect(compareDiagrams(of(), of(true)).changes.diagram).toEqual([{ field: 'Figures', before: undefined, after: 'illustrative' }]);
    expect(compareDiagrams(of(false), of()).changes.diagram).toEqual(compareDiagrams(of(), of()).changes.diagram);
  });

  it('reports lanes that changed places or purpose', () => {
    const [main, retry] = [{ id: 'm', label: 'Main' }, { id: 'r', label: 'Retry' }];
    const of = (lanes: DiagramDraft['lanes']) => draft([node('a', { lane: 'm' })], [], { kind: 'workflow', lanes });
    expect(compareDiagrams(of([main, retry]), of([{ ...retry, tone: 'exception' }, main])).changes.diagram).toEqual([
      { field: 'Lane', before: 'Retry, not for failures', after: 'Retry, for failures' },
      { field: 'Lane order', before: 'Main, Retry', after: 'Retry, Main' },
    ]);
  });

  it('reports columns in another order', () => {
    const of = (...names: string[]) => draft([node('t', { type: 'table', card: { title: 't', columns: names.map((name) => ({ name })) } })], [], { kind: 'database' });
    expect(compareDiagrams(of('a', 'b', 'x'), of('b', 'a')).changes.nodes.t!.fields).toContainEqual({ field: 'Column order', before: 'a, b', after: 'b, a' });
  });

  it('reads each relation from the columns of its own version', () => {
    const users = node('users', { type: 'table', card: { title: 'users', columns: [{ name: 'id', pk: true }] } });
    const profiles = (columns: DiagramNode['card']['columns']) => node('profiles', { type: 'table', card: { title: 'profiles', columns } });
    const owner = edge('owner', 'profiles', 'users', { fromColumn: 'user_id', toColumn: 'id' });
    const byId = draft([users, profiles([{ name: 'id', pk: true }, { name: 'user_id', fk: true }])], [owner], { kind: 'database' });
    const shared = draft([users, profiles([{ name: 'user_id', pk: true, fk: true }])], [owner], { kind: 'database' });
    const { draft: both, changes } = compareDiagrams(byId, shared);
    expect(relationOf(both, both.edges[0]!, changes.relations)).toEqual({ cardinality: 'one-to-one', from: 'zero-or-one', to: 'one' });
    const without = compareDiagrams(shared, { ...byId, edges: [] });
    expect(relationOf(without.draft, without.draft.edges[0]!, without.changes.relations).cardinality).toBe('one-to-one');
  });

  it('counts nodes and connections together', () => {
    const { changes } = compareDiagrams(draft([node('a'), node('b')], [edge('e', 'a', 'b')]), draft([node('a', { card: { title: 'A' } }), node('c')], [edge('f', 'a', 'c')]));
    expect(countChanges(changes)).toEqual({ added: 2, removed: 2, changed: 1 });
  });

  describe('of waterfalls', () => {
    const span = (id: string, start: number, duration: number, title = id) => node(id, { start, duration, card: { title } });
    const trace = (nodes: DiagramNode[], edges: DiagramEdge[] = []) => draft(nodes, edges, { kind: 'waterfall' });

    it('tells on the row when nothing waits for a span any more', () => {
      const nodes = [span('a', 0, 10), span('b', 2, 3)];
      const { changes } = compareDiagrams(trace(nodes, [edge('e', 'a', 'b')]), trace(nodes, [edge('e', 'a', 'b', { kind: 'async', tone: 'main' })]));
      expect(changes.nodes).toEqual({ b: { status: 'changed', fields: [{ field: 'Waited for', before: 'yes', after: 'no' }, { field: 'Line tone', before: undefined, after: 'main' }] } });
    });

    it('tells apart two parents of one title', () => {
      const nodes = [span('first', 0, 10, 'Retry'), span('second', 0, 10, 'Retry'), span('b', 2, 3)];
      const { changes } = compareDiagrams(trace(nodes, [edge('e', 'first', 'b')]), trace(nodes, [edge('e', 'second', 'b')]));
      expect(changes.nodes.b!.fields).toEqual([{ field: 'Started by', before: 'Retry (first)', after: 'Retry (second)' }]);
    });

    it('measures a removed span against the version it ran in', () => {
      const before = trace([span('r', 0, 1000), span('p', 0, 900), span('q', 100, 300), span('z', 500, 100)], [edge('1', 'r', 'p'), edge('2', 'p', 'q'), edge('3', 'p', 'z')]);
      const { changes } = compareDiagrams(before, trace([span('r', 0, 100), span('z', 50, 10)], [edge('3', 'r', 'z')]));
      expect(changes.nodes.p).toEqual({ status: 'removed', part: { share: 0.9, own: 500 } });
      expect(changes.nodes.q).toEqual({ status: 'removed', part: { share: 0.3 } });
    });
  });

  it('refuses two kinds', () => {
    expect(() => compareDiagrams(draft([node('a')]), draft([node('a')], [], { kind: 'workflow' }))).toThrow(/architecture diagram can't be compared with a workflow/);
  });
});
