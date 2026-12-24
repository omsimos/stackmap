import { act, cleanup, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { sessions } from './draft.arbitrary';
import { ExploreProvider, useExplore, type Explore } from './ExploreContext';
import { emphasis } from './emphasis';
import { buildGraph } from './graph';
import { formatHash, type ExploreAction } from './state';

const goTo = (hash: string) => history.replaceState(null, '', location.pathname + location.search + hash);
afterEach(() => goTo(''));

function open(draft: DiagramDraft, syncHash = true) {
  cleanup();
  let latest!: Explore;
  function Probe() {
    latest = useExplore();
    return null;
  }
  render(
    <ExploreProvider draft={draft} syncHash={syncHash}>
      <Probe />
    </ExploreProvider>,
  );
  return { now: () => latest, send: (...actions: ExploreAction[]) => actions.forEach((a) => act(() => latest.dispatch(a))) };
}

const runs = { numRuns: 60 };

describe('ExploreProvider', () => {
  it('keeps the very same emphasis through playback, so a flow that plays is never rebuilt', () =>
    fc.assert(
      fc.property(sessions, fc.array(fc.constantFrom<ExploreAction>({ type: 'togglePlay' }, { type: 'cycleSpeed' }), { minLength: 1, maxLength: 5 }), ({ draft, actions }, playback) => {
        const { now, send } = open(draft, false);
        send(...actions);
        const before = now().emphasis;
        send(...playback);
        expect(now().emphasis).toBe(before);
      }),
      runs,
    ));

  it('lights what the state says, a route following time in a sequence', () =>
    fc.assert(
      fc.property(sessions, fc.nat(), fc.nat(), ({ draft, actions }, a, b) => {
        const { now, send } = open(draft, false);
        const graph = buildGraph(draft.nodes.map((n) => n.id), draft.edges, { timed: draft.kind === 'sequence' });
        const id = (i: number) => draft.nodes[i % draft.nodes.length]!.id;
        send(...actions);
        expect(now().emphasis).toEqual(emphasis(draft, graph, now().state));
        send({ type: 'peek', nodeType: null }, { type: 'clear' }, { type: 'toggleRoute' }, { type: 'select', id: id(a) }, { type: 'select', id: id(b) });
        expect(now().emphasis).toEqual(emphasis(draft, graph, now().state));
      }),
      { numRuns: 150 },
    ));

  it('keeps the address on what is shown, so a reload comes back to it', () =>
    fc.assert(
      fc.property(sessions, ({ draft, actions }) => {
        goTo('');
        const first = open(draft);
        for (const a of actions) {
          first.send(a);
          expect(location.hash).toBe(formatHash(first.now().state));
        }
        const reloaded = open(draft);
        expect(formatHash(reloaded.now().state)).toBe(formatHash(first.now().state));
      }),
      runs,
    ));

  it('moves the camera for every address someone goes to, not just the first', () =>
    fc.assert(
      fc.property(
        sessions.chain((s) => fc.record({ session: fc.constant(s), visits: fc.array(fc.constantFrom(...s.draft.nodes.map((n) => n.id)), { minLength: 1, maxLength: 4 }) })),
        ({ session, visits }) => {
          goTo('');
          const { now, send } = open(session.draft);
          send(...session.actions);
          for (const id of visits) {
            const { reveal } = now().state;
            goTo(`#node=${id}`);
            act(() => void dispatchEvent(new HashChangeEvent('hashchange')));
            expect(now().state.selected).toBe(id);
            expect(now().state.reveal).toBeGreaterThan(reveal);
          }
        },
      ),
      runs,
    ));

  it('leaves the address of a page it is only a part of alone', () =>
    fc.assert(
      fc.property(sessions, ({ draft, actions }) => {
        goTo('#pricing');
        const { now, send } = open(draft, false);
        expect(formatHash(now().state)).toBe('');
        send(...actions);
        expect(location.hash).toBe('#pricing');
      }),
      runs,
    ));
});
