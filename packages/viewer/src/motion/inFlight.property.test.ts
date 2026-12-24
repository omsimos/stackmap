import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { createInFlight } from './inFlight';

const ids = fc.uniqueArray(fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,3}$/), { maxLength: 4 });

it('the store holds exactly the edges last published, and speaks up only when they change', () =>
  fc.assert(
    fc.property(fc.array(ids, { maxLength: 12 }), fc.nat(12), (published, leaveAt) => {
      const store = createInFlight();
      const heard = { stays: 0, leaves: 0 };
      store.subscribe(() => heard.stays++);
      const leave = store.subscribe(() => heard.leaves++);
      let before: string[] = [];
      let changes = 0;
      let changesBeforeLeaving = 0;
      published.forEach((next, i) => {
        if (i === leaveAt) leave();
        const snapshot = store.get();
        store.set(next);
        const changed = next.join() !== before.join();
        if (changed) changes++;
        if (changed && i < leaveAt) changesBeforeLeaving++;
        expect([...store.get()]).toEqual(next);
        // useSyncExternalStore re-renders forever if an unchanged store hands out a new snapshot.
        if (!changed) expect(store.get()).toBe(snapshot);
        before = next;
      });
      expect(heard).toEqual({ stays: changes, leaves: changesBeforeLeaving });
    }),
  ));

it('two diagrams on a page never see each other’s edges', () =>
  fc.assert(
    fc.property(fc.array(fc.tuple(fc.boolean(), ids), { maxLength: 12 }), (published) => {
      const stores = [createInFlight(), createInFlight()] as const;
      const last: [string[], string[]] = [[], []];
      for (const [second, next] of published) {
        const i = second ? 1 : 0;
        stores[i].set(next);
        last[i] = next;
        expect(stores.map((s) => [...s.get()])).toEqual(last);
      }
    }),
  ));
