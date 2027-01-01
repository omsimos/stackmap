import { ArrowDownLeft, ArrowUpRight, Copy, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CHANGE_LABELS, CHANGE_STATUSES, changeOf, columnBadges, countByType, countChanges, exactTime, isRemoved, NULLABLE_MARK, relationOf, spanEnd, spanPart, spanTimes, timeUnit, TYPE_LABELS, type Cardinality, type Change, type DiagramChanges, type DiagramDraft, type DiagramEdge, type DiagramNode, type Evidence, type FieldChange, type RelationEnd, type TableColumn } from '@stackmap/core';
import { ChangePill, ChangeSign } from '../card/ChangeMark';
import { RELATION_ENDS, RelationGlyph } from '../canvas/RelationEnd';
import { focusCard } from '../canvas/SceneLayers';
import { routeBetween } from '../explore/graph';
import { useExplore } from '../explore/ExploreContext';
import { isRouting, routeOf } from '../explore/state';
import { useViewerRoot } from '../explore/scope';
import { useInFlight } from '../motion/inFlight';
import { swapIn } from '../motion/motion';
import { isShortcut } from './Toolbar';
import { IconButton, PANEL_STYLE } from './ui';

const eyebrow = 'text-[12.5px] font-medium text-fg-muted';

// The panel's title level; its sections sit one below and their notes two below. A page that embeds the viewer
// under its own headings moves the whole set down.
const Level = createContext<2 | 3>(2);
type Tag = 'h2' | 'h3' | 'h4' | 'h5';
function useHeading(below: 0 | 1 | 2): Tag {
  return `h${useContext(Level) + below}` as Tag;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const H = useHeading(1);
  return (
    <section className="mt-7">
      <H className="text-[13px] font-semibold text-fg">{title}</H>
      <div className="mt-3">{children}</div>
    </section>
  );
}

// Connection styles in legend order; each is listed only when the diagram uses it.
const LINE_STYLES: { key: string; label: string; test: (e: DiagramEdge) => boolean; stroke: string; width: number; dash?: string }[] = [
  { key: 'main', label: 'Main path', test: (e) => e.tone === 'main', stroke: 'var(--sm-text)', width: 1.75 },
  { key: 'security', label: 'Security', test: (e) => e.tone === 'security', stroke: 'var(--sm-security-accent)', width: 1.5 },
  { key: 'error', label: 'Failure path', test: (e) => e.tone === 'error', stroke: 'var(--sm-failure-accent)', width: 1.5 },
  { key: 'async', label: 'Async', test: (e) => e.kind === 'async', stroke: 'var(--sm-edge)', width: 1.25, dash: '5 4' },
  { key: 'return', label: 'Reply or return', test: (e) => e.kind === 'return', stroke: 'var(--sm-edge)', width: 1.25, dash: '1 4' },
];

const END_LABELS: Record<RelationEnd, string> = { one: 'One', 'zero-or-one': 'Zero or one', 'zero-or-many': 'Zero or many' };
const MARK_LABELS: Record<string, string> = { PK: 'Primary key', FK: 'Foreign key', UQ: 'Unique', [NULLABLE_MARK]: 'Can be null' };
const marksOf = (c: TableColumn) => [...columnBadges(c), ...(c.nullable ? [NULLABLE_MARK] : [])];

const describeMarks = (c: TableColumn) => marksOf(c).map((mark, i) => (i ? MARK_LABELS[mark]!.toLowerCase() : MARK_LABELS[mark])).join(', ');

/** What the line ends and column marks of a database diagram stand for, those it uses. */
function TableLegend({ draft }: { draft: DiagramDraft }) {
  const { changes } = useExplore();
  const ends = new Set(draft.edges.flatMap((e) => {
    const { from, to } = relationOf(draft, e, changes?.relations);
    return [from, to];
  }));
  const marks = new Set(draft.density ? [] : draft.nodes.flatMap((n) => n.card.columns ?? []).flatMap(marksOf));
  return (
    <>
      {ends.size > 0 && (
        <ul aria-label="Relation ends" className="mt-4 space-y-2.5">
          {RELATION_ENDS.filter((end) => ends.has(end)).map((end) => (
            <li key={end} className="flex items-center gap-2.5 text-[13px] text-fg">
              <RelationGlyph end={end} />
              {END_LABELS[end]}
            </li>
          ))}
        </ul>
      )}
      {marks.size > 0 && (
        <ul aria-label="Column marks" className="mt-4 space-y-2.5">
          {Object.entries(MARK_LABELS).filter(([mark]) => marks.has(mark)).map(([mark, label]) => (
            <li key={mark} className="flex items-center gap-2.5 text-[13px] text-fg">
              <span className={`w-7 text-center text-[11px] text-fg-muted ${mark === NULLABLE_MARK ? 'font-mono' : 'font-medium'}`}>{mark}</span>
              {label}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Legend({ draft }: { draft: DiagramDraft }) {
  const { changes, dispatch } = useExplore();
  const lines = LINE_STYLES.filter((l) => draft.edges.some(l.test));
  // A row that unmounts under the pointer never gets its mouseleave.
  useEffect(() => () => dispatch({ type: 'peek', at: null }), [dispatch]);
  return (
    <>
      <ul aria-label="Legend" className="space-y-0.5">
        {countByType(draft.nodes, (n) => !isRemoved(changes?.nodes, n.id)).map(([type, count]) => (
          <li
            key={type}
            onMouseEnter={() => dispatch({ type: 'peek', at: type })}
            onMouseLeave={() => dispatch({ type: 'peek', at: null })}
            className="-mx-2 flex items-center justify-between rounded-lg px-2 py-1 text-[13px] text-fg transition-colors duration-150 hover:bg-page"
          >
            <span className="flex items-center gap-2.5">
              <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: `var(--sm-${type}-accent)` }} />
              {TYPE_LABELS[type]}
            </span>
            <span className="text-fg-muted tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
      {lines.length > 0 && (
        <ul aria-label="Connection styles" className="mt-4 space-y-2.5">
          {lines.map((l) => (
            <li key={l.key} className="flex items-center gap-2.5 text-[13px] text-fg">
              <svg aria-hidden="true" width="18" height="10" className="shrink-0">
                <line x1="1" y1="5" x2="17" y2="5" style={{ stroke: l.stroke, strokeWidth: l.width, strokeDasharray: l.dash, strokeLinecap: l.key === 'return' ? 'round' : undefined }} />
              </svg>
              {l.label}
            </li>
          ))}
        </ul>
      )}
      {draft.kind === 'database' && <TableLegend draft={draft} />}
      {Object.values(changes?.nodes ?? {}).some((c) => c.was) && (
        <ul aria-label="Bars" className="mt-4">
          <li className="flex items-center gap-2.5 text-[13px] text-fg">
            <span aria-hidden="true" className="h-2.5 w-[18px] shrink-0 rounded-[3px] border border-dashed" style={{ borderColor: 'var(--sm-text-muted)' }} />
            When it ran before
          </li>
        </ul>
      )}
    </>
  );
}

function Value({ value, was }: { value?: string; was?: boolean }) {
  if (value === undefined) return null;
  return was ? <del className="text-fg-muted">{value}</del> : <ins className="text-fg no-underline">{value}</ins>;
}

/** What differs, one line each: the value there was, struck through, then the one there is. */
function Fields({ fields, label }: { fields: FieldChange[]; label: string }) {
  return (
    <ul aria-label={label} className="space-y-2 text-[13px]">
      {fields.map(({ field, before, after }, i) => (
        <li key={i}>
          <span className="block text-[12px] text-fg-muted">{field}</span>
          <span className="block break-words">
            <Value value={before} was />
            {before !== undefined && after !== undefined && <span className="text-fg-muted"> → </span>}
            <Value value={after} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A comparison: how much was added, removed and changed (a row spotlights its own), then each of those. */
function Changes({ draft, changes }: { draft: DiagramDraft; changes: DiagramChanges }) {
  const { dispatch } = useExplore();
  useEffect(() => () => dispatch({ type: 'peek', at: null }), [dispatch]);
  const counts = countChanges(changes);
  const statuses = CHANGE_STATUSES.filter((s) => counts[s] > 0);
  if (!statuses.length && !changes.diagram.length) return <p className="text-[13px] text-fg-muted">Nothing differs from the earlier version.</p>;
  const title = new Map(draft.nodes.map((n) => [n.id, n.card.title]));
  const changed = <T extends { id: string }>(items: T[], record: Record<string, Change>, nameOf: (item: T) => string, cardOf: (item: T) => string, labelOf: (item: T) => string | undefined = () => undefined) =>
    items.flatMap((item) => {
      const change = changeOf(record, item.id);
      return change ? [{ key: item.id, status: change.status, name: nameOf(item), label: labelOf(item), card: cardOf(item) }] : [];
    });
  const lists = [
    ['Changed nodes', changed(draft.nodes, changes.nodes, (n) => n.card.title, (n) => n.id)],
    ['Changed connections', changed(draft.edges, changes.edges, (e) => `${title.get(e.from)} → ${title.get(e.to)}`, (e) => e.from, (e) => e.label)],
  ] as const;
  return (
    <>
      {statuses.length > 0 && (
        <ul aria-label="Changes" className="space-y-0.5">
          {statuses.map((status) => (
            <li
              key={status}
              onMouseEnter={() => dispatch({ type: 'peek', at: status })}
              onMouseLeave={() => dispatch({ type: 'peek', at: null })}
              className="-mx-2 flex items-center justify-between rounded-lg px-2 py-1 text-[13px] text-fg transition-colors duration-150 hover:bg-page"
            >
              <span className="flex items-center gap-2">
                <ChangeSign status={status} />
                {CHANGE_LABELS[status]}
              </span>
              <span className="text-fg-muted tabular-nums">{counts[status]}</span>
            </li>
          ))}
        </ul>
      )}
      {changes.diagram.length > 0 && (
        <div className={statuses.length ? 'mt-4' : ''}>
          <Fields label="Changes to the diagram" fields={changes.diagram} />
        </div>
      )}
      {lists.map(
        ([label, items]) =>
          items.length > 0 && (
            <div key={label} className="mt-4">
              <p aria-hidden="true" className="text-[12px] text-fg-muted">
                {label === 'Changed nodes' ? 'Nodes' : 'Connections'}
              </p>
              <ul aria-label={label} className="-mx-2 mt-1 space-y-0.5">
                {items.map(({ key, status, name, label: says, card }) => (
                  <li key={key}>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'select', id: card, reveal: true })}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-fg hover:bg-page"
                    >
                      <ChangeSign status={status} />
                      <span className="min-w-0">
                        <span className="block truncate" title={name}>{name}</span>
                        {says && <span className="block truncate text-[12px] text-fg-muted" title={says}>{says}</span>}
                      </span>
                      <span className="sr-only">, {CHANGE_LABELS[status].toLowerCase()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
    </>
  );
}

function Notes({ draft }: { draft: DiagramDraft }) {
  const H = useHeading(2);
  return (
    <div className="space-y-5">
      {draft.notes!.map((n, i) => (
        <section key={i} aria-label={n.title}>
          <H className="text-[13px] font-medium text-fg">{n.title}</H>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12.5px] leading-5 text-fg-muted marker:text-divider">
            {n.items.map((item, j) => (
              <li key={j}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// With the u flag this matches only unpaired halves, which encodeURIComponent throws on.
const LONE_SURROGATE = /\p{Surrogate}/gu;
// Each path segment is encoded, so `#`, `?`, `%` or spaces in a file name can't reshape the URL.
const evidenceHref = (base: string, { file, line }: Evidence) => {
  const path = file.replace(LONE_SURROGATE, '\ufffd').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `${base.replace(/\/+$/, '')}/${path}${line ? `#L${line}` : ''}`;
};

function EvidenceItem({ item, base }: { item: Evidence; base?: string }) {
  const [copied, setCopied] = useState(false);
  const where = `${item.file}${item.line ? `:${item.line}` : ''}`;
  const copy = () => {
    void navigator.clipboard?.writeText(where).then(() => setCopied(true));
  };
  return (
    <li className="text-[13px]">
      <div className="flex items-center justify-between gap-2">
        {base ? (
          <a href={evidenceHref(base, item)} target="_blank" rel="noreferrer" className="truncate font-mono text-[12px] text-fg underline-offset-2 hover:underline" title={where}>
            {where}
          </a>
        ) : (
          <code className="truncate font-mono text-[12px] text-fg" title={where}>
            {where}
          </code>
        )}
        <button type="button" onClick={copy} aria-label={`Copy ${where}`} title={copied ? 'Copied' : 'Copy path'} className="shrink-0 rounded-md p-1 text-fg-muted hover:bg-page hover:text-fg">
          <Copy size={13} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {item.note && <p className="mt-0.5 text-[12px] text-fg-muted">{item.note}</p>}
    </li>
  );
}

const REVERSED: Record<Cardinality, Cardinality> = { 'one-to-one': 'one-to-one', 'many-to-many': 'many-to-many', 'many-to-one': 'one-to-many', 'one-to-many': 'many-to-one' };

/** A relation read from the selected table: its own column, the other table's, and how many rows go with how many. */
function Relation({ edge, dir }: { edge: DiagramEdge; dir: 'in' | 'out' }) {
  const { draft, changes } = useExplore();
  const { cardinality } = relationOf(draft, edge, changes?.relations);
  const columns = dir === 'out' ? [edge.fromColumn, edge.toColumn] : [edge.toColumn, edge.fromColumn];
  const join = columns[0] && columns[1] ? `${columns[0]} = ${columns[1]}` : (columns[0] ?? columns[1]);
  return (
    <span className="block text-[12px] leading-4 text-fg-muted">
      {join && <span className="block font-mono text-[11.5px] break-all">{join}</span>}
      <span className="block">{(dir === 'out' ? cardinality : REVERSED[cardinality]).replaceAll('-', ' ')}</span>
    </span>
  );
}

function Connections({ node }: { node: DiagramNode }) {
  const { draft, changes, dispatch } = useExplore();
  const database = draft.kind === 'database';
  const byId = new Map(draft.nodes.map((n) => [n.id, n]));
  const list = (edges: DiagramEdge[], dir: 'in' | 'out') =>
    edges.map((e) => {
      const change = changeOf(changes?.edges, e.id);
      const other = byId.get(dir === 'in' ? e.from : e.to)!;
      const Icon = dir === 'in' ? ArrowDownLeft : ArrowUpRight;
      return (
        <li key={e.id}>
          <button
            type="button"
            onClick={() => dispatch({ type: 'select', id: other.id, reveal: true })}
            className={`flex w-full gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-fg hover:bg-page ${database ? 'items-start' : 'items-center'}`}
          >
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={database ? 'mt-[3px] shrink-0' : ''} style={{ color: `var(--sm-${other.type}-accent)` }} />
            <span className="sr-only">{dir === 'in' ? 'from' : 'to'} </span>
            <span className="min-w-0">
              <span className="block truncate">{other.card.title}</span>
              {database && <Relation edge={e} dir={dir} />}
            </span>
            {e.label && <span className="ml-auto shrink-0 text-[12px] text-fg-muted">{e.label}</span>}
            {e.kind && e.kind !== 'sync' && !e.label && <span className="ml-auto shrink-0 text-[12px] text-fg-muted">{e.kind === 'async' ? 'async' : 'reply'}</span>}
            {change && (
              <>
                <ChangeSign status={change.status} />
                <span className="sr-only">, {CHANGE_LABELS[change.status].toLowerCase()}</span>
              </>
            )}
          </button>
          {change?.fields && (
            <div className="pt-0.5 pr-2 pb-2 pl-8">
              <Fields label="What changed on the connection" fields={change.fields} />
            </div>
          )}
        </li>
      );
    });
  const incoming = draft.edges.filter((e) => e.to === node.id);
  const outgoing = draft.edges.filter((e) => e.from === node.id);
  if (!incoming.length && !outgoing.length) return <p className="text-[13px] text-fg-muted">No connections.</p>;
  return (
    <ul aria-label="Connections" className="-mx-2 space-y-0.5">
      {list(incoming, 'in')}
      {list(outgoing, 'out')}
    </ul>
  );
}

/** When a span of a waterfall runs, its part of the whole, and how long it waits for none of those it started. */
function SpanTiming({ node }: { node: DiagramNode }) {
  const { draft, changes } = useExplore();
  const unit = timeUnit(draft);
  const gone = (id: string) => isRemoved(changes?.nodes, id);
  const present = { nodes: draft.nodes.filter((n) => !gone(n.id)), edges: draft.edges.filter((e) => !gone(e.from) && !gone(e.to)) };
  const { share, own } = changeOf(changes?.nodes, node.id)?.part ?? spanPart(present, node.id);
  const { start, duration } = spanTimes(node);
  const rows = [
    ['Start', exactTime(start, unit)],
    ['End', exactTime(spanEnd({ start, duration }), unit)],
    ['Duration', exactTime(duration, unit)],
    ...(share === undefined ? [] : [['Share of the whole', `${Number((100 * share).toPrecision(2))}%`]]),
    ...(own === undefined ? [] : [['Own time', exactTime(own, unit)]]),
  ];
  return (
    <Section title="Timing">
      <dl className="space-y-2 text-[13px]">
        {rows.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4">
            <dt className="text-fg-muted">{name}</dt>
            <dd className="text-fg tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function NodeDetail({ node, onClear, toggle }: { node: DiagramNode; onClear: () => void; toggle: ReactNode }) {
  const { draft, changes } = useExplore();
  const { card } = node;
  const change = changeOf(changes?.nodes, node.id);
  const columnStatus = (name: string) => change?.columns?.find((c) => c.name === name)?.status;
  const sourceUrl = (change?.status === 'removed' ? changes : undefined)?.source?.url ?? draft.source?.url;
  const lane = node.lane ? draft.lanes?.find((l) => l.id === node.lane)?.label : undefined;
  const H = useHeading(0);
  const details = !!(card.columns?.length || card.rows?.length || card.stats?.length || card.footer);
  return (
    <>
      <div className="flex items-center justify-between">
        <div className={`${eyebrow} flex items-center gap-2`}>
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: `var(--sm-${node.type}-accent)` }} />
          {TYPE_LABELS[node.type]}
          {change && <ChangePill status={change.status} />}
        </div>
        <div className="flex">
          <IconButton label="Clear selection (Esc)" onClick={onClear}>
            <X size={16} strokeWidth={1.75} />
          </IconButton>
          {toggle}
        </div>
      </div>
      <H className="mt-1 text-[18px] font-semibold tracking-tight break-words text-fg">{card.title}</H>
      {card.subtitle && <p className="mt-1 text-[13px] break-words text-fg-muted">{card.subtitle}</p>}
      {(card.tag || lane) && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-fg-muted">
          {card.tag && (
            <span className="rounded-full px-2 py-0.5 text-[12px] font-medium text-fg" style={{ background: `var(--sm-${node.type}-tile)` }}>
              {card.tag}
            </span>
          )}
          {lane && <span>{lane}</span>}
        </p>
      )}
      {change?.fields && (
        <Section title="What changed">
          <Fields label="What changed" fields={change.fields} />
        </Section>
      )}
      {draft.kind === 'waterfall' && <SpanTiming node={node} />}
      {(details || card.cta?.href) && (
        <Section title="Details">
          {details && (
            <dl className="space-y-2 text-[13px]">
              {card.columns?.map((c) => (
                <div key={`c:${c.name}`} className="flex justify-between gap-4">
                  <dt className={`break-all text-fg ${c.pk ? 'font-medium' : ''} ${columnStatus(c.name) === 'removed' ? 'line-through' : ''}`}>{c.name}</dt>
                  <dd className="shrink-0 text-right text-fg-muted">
                    {c.type && <span className="block font-mono text-[12px]">{c.type}</span>}
                    {marksOf(c).length > 0 && <span className="block text-[12px]">{describeMarks(c)}</span>}
                  </dd>
                </div>
              ))}
              {card.rows?.map((r, i) => (
                <div key={`r${i}`} className="flex justify-between gap-4">
                  <dt className="text-fg-muted">{r.label}</dt>
                  <dd className={`text-right break-all text-fg ${r.mono ? 'font-mono text-[12px]' : ''}`}>{r.value}</dd>
                </div>
              ))}
              {card.stats?.map((s, i) => (
                <div key={`s${i}`} className="flex justify-between gap-4">
                  <dt className="text-fg-muted">{s.label}</dt>
                  <dd className="text-fg tabular-nums">{s.value}</dd>
                </div>
              ))}
              {card.stats?.length && card.statsNote ? <p className="text-fg-muted">{card.statsNote}</p> : null}
              {[card.footer?.left, card.footer?.right].map((f, i) => (f ? <p key={`f${i}`} className="text-fg-muted">{f.text}</p> : null))}
            </dl>
          )}
          {card.cta?.href && (
            <a href={card.cta.href} target="_blank" rel="noreferrer" className={`${details ? 'mt-4 ' : ''}inline-flex items-center gap-1.5 text-[13px] font-medium text-fg hover:underline`}>
              {card.cta.label}
              <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </a>
          )}
        </Section>
      )}
      <Section title="Connections">
        <Connections node={node} />
      </Section>
      {!!node.evidence?.length && (
        <Section title="Evidence">
          <ul className="space-y-2.5">
            {node.evidence.map((e, i) => (
              <EvidenceItem key={i} item={e} base={sourceUrl} />
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** The route between two picked nodes: its steps along one shortest path, or why there is none. */
function RouteDetail({ onClear, toggle }: { onClear: () => void; toggle: ReactNode }) {
  const { draft, state, graph, dispatch } = useExplore();
  // While the flow plays, the step a pulse is heading for lights up as it travels.
  const inFlight = useInFlight();
  const byId = new Map(draft.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(draft.edges.map((e) => [e.id, e]));
  const title = (id: string) => byId.get(id)?.card.title ?? id;
  const H = useHeading(0);
  const header = (
    <div className="flex items-center justify-between">
      <div className={eyebrow}>Route</div>
      <div className="flex">
        <IconButton label="End the route (Esc)" onClick={onClear}>
          <X size={16} strokeWidth={1.75} />
        </IconButton>
        {toggle}
      </div>
    </div>
  );
  const { mode } = state;
  if (mode.kind !== 'route') {
    return (
      <>
        {header}
        <p className="mt-2 text-[13px] text-fg-muted">
          {mode.kind === 'pickEnd' ? `From ${title(mode.from)}: pick where the route ends.` : 'Pick the node the route starts from.'}
        </p>
      </>
    );
  }
  const route = routeBetween(graph, mode.from, mode.to);
  return (
    <>
      {header}
      <H className="mt-1 text-[18px] font-semibold tracking-tight break-words text-fg">
        {title(mode.from)} → {title(mode.to)}
      </H>
      {!route ? (
        <p className="mt-2 text-[13px] text-fg-muted">No directed connections lead from one to the other.</p>
      ) : (
        <>
          <p className="mt-1 text-[13px] text-fg-muted">
            {route.steps.length} {route.steps.length === 1 ? 'hop' : 'hops'}
            {route.reversed ? ', running the other way' : ''} · {route.nodes.size} nodes on some path
          </p>
          <Section title="Shortest path">
            <ol aria-label="Route steps" className="-mx-2 space-y-0.5">
              {[route.from, ...route.steps.map((e) => edgeById.get(e)!.to)].map((id, i) => {
                const via = i ? edgeById.get(route.steps[i - 1]!) : undefined;
                const node = byId.get(id)!;
                const flowing = !!via && inFlight.has(via.id);
                return (
                  <li key={`${id}:${i}`} data-flowing={flowing || undefined}>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'select', id, reveal: true })}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-fg transition-colors duration-150 hover:bg-page ${flowing ? 'bg-page' : ''}`}
                    >
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full transition-shadow duration-150"
                        style={{
                          background: `var(--sm-${node.type}-accent)`,
                          boxShadow: flowing ? `0 0 0 3px color-mix(in srgb, var(--sm-${node.type}-accent) 28%, transparent)` : undefined,
                        }}
                      />
                      <span className="truncate">{node.card.title}</span>
                      {via?.label && <span className="ml-auto shrink-0 text-[12px] text-fg-muted">{via.label}</span>}
                    </button>
                  </li>
                );
              })}
            </ol>
          </Section>
        </>
      )}
    </>
  );
}

// Narrow, a 300px column would leave the canvas a sliver: the inspector floats over the stage instead,
// its toggle where the stage's bottom-right panel would sit and its body as a sheet along the bottom.
const NARROW_COLLAPSED = '@max-2xl:absolute @max-2xl:right-[27px] @max-2xl:bottom-[27px] @max-2xl:z-20';
const ABOVE_ZOOM_BAR = '@max-lg:bottom-[83px]';
const NARROW_OPEN = '@max-2xl:absolute @max-2xl:inset-x-5 @max-2xl:bottom-5 @max-2xl:z-20 @max-2xl:max-h-[min(60%,480px)] @max-2xl:w-auto';

/**
 * `onToggle` adds the collapse toggle; without it the panel is always open. `placement="static"` leaves the panel
 * where its parent puts it at every width, instead of floating it over a narrow stage. `extra` follows the diagram's
 * title while nothing is selected.
 */
export function Inspector({
  collapsed = false,
  onToggle,
  placement = 'auto',
  headingLevel = 2,
  extra,
}: {
  collapsed?: boolean;
  onToggle?: () => void;
  placement?: 'auto' | 'static';
  headingLevel?: 2 | 3;
  extra?: ReactNode;
}) {
  const { draft, changes, state, dispatch } = useExplore();
  const root = useViewerRoot();
  const selected = state.selected ? draft.nodes.find((n) => n.id === state.selected) : undefined;
  // The toggle re-renders as its counterpart; keep keyboard focus on it across the switch.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  useEffect(() => {
    if (toggled.current) toggleRef.current?.focus();
    toggled.current = false;
  }, [collapsed]);
  // A new selection replaces the panel's content in place: fade it in so the swap reads as one change.
  const body = useRef<HTMLDivElement>(null);
  const shown = useRef(state.selected);
  useLayoutEffect(() => {
    if (shown.current === state.selected) return;
    shown.current = state.selected;
    const motion = swapIn([...(body.current?.children ?? [])] as HTMLElement[]);
    return () => motion.cancel();
  }, [state.selected]);
  const flip = () => {
    toggled.current = true;
    onToggle?.();
  };
  const toggle = onToggle && (
    <IconButton ref={toggleRef} label={collapsed ? 'Show inspector' : 'Hide inspector'} expanded={!collapsed} onClick={flip}>
      {collapsed ? <PanelRightOpen size={17} strokeWidth={1.75} /> : <PanelRightClose size={17} strokeWidth={1.75} />}
    </IconButton>
  );
  // What had focus in here goes with the selection or route: back to the card, where the keyboard user came from.
  const cameFrom = selected?.id ?? ('from' in state.mode ? state.mode.from : undefined);
  const clear = () => {
    dispatch({ type: 'clear' });
    if (cameFrom) focusCard(cameFrom, root());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !cameFrom || !isShortcut(e.nativeEvent)) return;
    e.preventDefault();
    clear();
  };
  const Title = `h${headingLevel}` as const;
  const narrow = placement === 'auto';
  if (collapsed && toggle) {
    // Collapsed, a selection or route would change nothing visible beyond the canvas (a phone starts collapsed):
    // the toggle names what it would show, so a tapped card visibly has details waiting.
    const name = (id: string) => draft.nodes.find((n) => n.id === id)?.card.title ?? id;
    const route = routeOf(state.mode);
    const showing = route ? `${name(route.from)} → ${name(route.to)}` : selected?.card.title;
    return (
      <aside aria-label="Inspector" onKeyDown={onKeyDown} className={`shrink-0 self-start rounded-2xl bg-panel p-1.5 ${narrow ? NARROW_COLLAPSED : ''} ${narrow && showing ? ABOVE_ZOOM_BAR : ''}`} style={PANEL_STYLE}>
        {showing ? (
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={false}
            aria-label={`Show inspector: ${showing}`}
            title="Show inspector"
            onClick={flip}
            className="sm-press flex h-9 max-w-[220px] items-center gap-2 rounded-xl px-2.5 text-[13px] text-fg hover:bg-page"
          >
            <span className="truncate">{showing}</span>
            <PanelRightOpen size={17} strokeWidth={1.75} className="shrink-0 text-fg-muted" />
          </button>
        ) : (
          toggle
        )}
      </aside>
    );
  }
  return (
    <Level.Provider value={headingLevel}>
    <aside aria-label="Inspector" onKeyDown={onKeyDown} className={`relative shrink-0 overflow-y-auto rounded-[20px] bg-panel p-5 ${narrow ? `w-[300px] ${NARROW_OPEN}` : ''}`} style={PANEL_STYLE}>
      <div ref={body}>
      {isRouting(state.mode) ? (
        <RouteDetail onClear={clear} toggle={toggle} />
      ) : selected ? (
        <NodeDetail node={selected} onClear={clear} toggle={toggle} />
      ) : (
        <>
          <div className="flex items-center justify-between">
            <div className={eyebrow}>Diagram</div>
            {toggle}
          </div>
          <Title className="mt-1 text-[18px] font-semibold tracking-tight text-fg">{draft.title}</Title>
          {draft.subtitle && <p className="mt-1 text-[13px] text-fg-muted">{draft.subtitle}</p>}
          {draft.illustrative && <p className="mt-1 text-[13px] text-fg-muted">Illustrative: the figures are examples, not measurements.</p>}
          {extra}
          {changes && (
            <Section title="Changes">
              <Changes draft={draft} changes={changes} />
            </Section>
          )}
          {!!draft.notes?.length && (
            <Section title="Notes">
              <Notes draft={draft} />
            </Section>
          )}
          <Section title="Legend">
            <Legend draft={draft} />
          </Section>
          <p className="mt-8 text-[12px] leading-5 text-fg-muted">
            Select a card to see its details and connections. Press <kbd className="font-mono">/</kbd> to search.
          </p>
        </>
      )}
      </div>
    </aside>
    </Level.Provider>
  );
}
