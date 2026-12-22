import { cleanup, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LiveStatus } from '../live';
import { LiveToast } from './LiveToast';

const diagnostic = fc.record({
  code: fc.constantFrom('refs/unknown-node', 'schema/invalid'),
  severity: fc.constantFrom('error' as const, 'warning' as const),
  subject: fc.constantFrom('', 'edges[0].from'),
  message: fc.constantFrom('no such node', 'expected a string'),
});
const status: fc.Arbitrary<LiveStatus> = fc.record(
  { ok: fc.boolean(), diagnostics: fc.array(diagnostic, { maxLength: 9 }), build: fc.constantFrom('none', 'b1'), disconnected: fc.constantFrom('retrying' as const, 'for good' as const) },
  { requiredKeys: ['ok', 'diagnostics'] },
);

describe('LiveToast', () => {
  it('says what is wrong in one region that stays put, so each change is announced, in phrases a screen reader reads apart', () =>
    fc.assert(
      fc.property(fc.array(status, { minLength: 1, maxLength: 6 }), fc.boolean(), (statuses, hasDiagram) => {
        cleanup();
        const { container, rerender } = render(<LiveToast status={statuses[0]!} hasDiagram={hasDiagram} />);
        const region = container.querySelector('[role="status"]')!;
        for (const s of statuses) {
          rerender(<LiveToast status={s} hasDiagram={hasDiagram} />);
          expect(container.querySelector('[role="status"]')).toBe(region);
          const errors = s.diagnostics.filter((d) => d.severity === 'error').length;
          if (s.disconnected) expect(region).toHaveTextContent(s.disconnected === 'retrying' ? 'Disconnected from stackmap serve · retrying…' : /^Disconnected from stackmap serve$/);
          else if (s.ok) expect(region).toBeEmptyDOMElement();
          else {
            const showing = hasDiagram ? 'showing the last good version' : 'waiting for a valid diagram';
            expect(region).toHaveTextContent(`${errors} error${errors === 1 ? '' : 's'} in the diagram · ${showing}`);
            const named = [...region.querySelectorAll('li')].filter((li) => li.querySelector('code + code')).length;
            const more = /…and (\d+) more/.exec(region.textContent)?.[1] ?? '0';
            expect(named + Number(more)).toBe(errors);
          }
        }
      }),
    ));
});
