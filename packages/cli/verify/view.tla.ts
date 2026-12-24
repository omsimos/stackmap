// The keys and reloads of `createViewApp` (../src/view/app.ts), which draws through tui and can't load here.
// test/view/app.property.test.ts runs these same actions on the real app and compares its snapshot after each one.
export type Id = 'a' | 'b' | 'c';
export type DraftName = 'full' | 'renumbered' | 'small';
export interface ModelDraft {
  nodes: Id[];
  views: { id: string; nodes: Id[] }[];
}
/** `renumbered` moves view `v` to second place and drops `w`; `small` loses a node and every view. */
export const DRAFTS: Record<DraftName, ModelDraft> = {
  full: { nodes: ['a', 'b', 'c'], views: [{ id: 'v', nodes: ['c', 'a'] }, { id: 'w', nodes: ['b'] }] },
  renumbered: { nodes: ['a', 'b', 'c'], views: [{ id: 'u', nodes: ['b'] }, { id: 'v', nodes: ['c', 'a'] }] },
  small: { nodes: ['b', 'c'], views: [] },
};

let draft: DraftName | null = null;
let selected: Id | null = null;
let trace = false;
let view: number | null = null;
let searching = false;
let beforeSearch: Id | null = null;

const nodes = () => (draft === null ? [] : DRAFTS[draft].nodes);
const views = () => (draft === null ? [] : DRAFTS[draft].views);

export const show = (next: DraftName) => {
  const open = view === null ? undefined : views()[view]?.id;
  draft = next;
  if (selected !== null && !nodes().includes(selected)) selected = null;
  if (beforeSearch !== null && !nodes().includes(beforeSearch)) beforeSearch = null;
  const reopened = views().findIndex((v) => v.id === open);
  view = reopened < 0 ? null : reopened;
};
export const tab = (step: 1 | -1) => {
  if (searching) return;
  const members = view === null ? nodes() : views()[view]!.nodes;
  const pool = nodes().filter((id) => members.includes(id));
  if (pool.length === 0) return;
  const at = selected === null ? -1 : pool.indexOf(selected);
  selected = pool[at < 0 ? (step > 0 ? 0 : pool.length - 1) : (at + step + pool.length) % pool.length]!;
};
export const toggleTrace = () => {
  if (!searching) trace = !trace;
};
export const openView = (digit: 0 | 1 | 2 | 3) => {
  if (searching) return;
  if (digit === 0) view = null;
  else if (views()[digit - 1]) {
    view = digit - 1;
    selected = null;
  }
};
export const click = (id: Id | null) => {
  if (id === null || nodes().includes(id)) selected = id;
};
export const search = () => {
  if (searching) return;
  searching = true;
  beforeSearch = selected;
};
export const type = (query: Id) => {
  if (searching && nodes().includes(query)) selected = query;
};
export const submit = () => {
  searching = false;
};
interface State {
  selected: Id | null;
  trace: boolean;
  view: number | null;
  searching: boolean;
}
export const state = (): State => ({ selected, trace, view, searching });

const back = (s: State): State => {
  if (s.searching) return { ...s, searching: false, selected: beforeSearch };
  if (s.trace) return { ...s, trace: false };
  if (s.selected !== null) return { ...s, selected: null };
  return { ...s, view: null };
};
export const escape = () => {
  ({ selected, trace, view, searching } = back(state()));
};

const exists = (id: Id | null) => id === null || nodes().includes(id);
export const selectionIsInTheDiagram = () => exists(selected);
export const openViewIsInTheDiagram = () => view === null || (view >= 0 && view < views().length);
export const cancellingSearchSelectsARealNode = () => !searching || exists(beforeSearch);

const depth = (s: State) => (s.searching ? 8 : 0) + (s.trace ? 4 : 0) + (s.selected === null ? 0 : 2) + (s.view === null ? 0 : 1);
/** Esc always steps nearer the plain diagram, and does nothing only there. */
export const escapeStepsBack = () => depth(back(state())) < depth(state()) || depth(state()) === 0;
