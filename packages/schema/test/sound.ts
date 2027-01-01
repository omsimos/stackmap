import type { DiagramDraft, DiagramKind } from '@stackmap/core';
import { validateDiagram } from '../src/index';
import { applyFix } from './apply-fix';
import { draftOf } from './arbitraries';

export const errors = (d: DiagramDraft) => validateDiagram(d).diagnostics.filter((x) => x.severity === 'error');
/** Few drafts are sound as generated; following the offered fixes makes nearly all of them so. */
function repaired(d: DiagramDraft): DiagramDraft {
  for (let tries = 0; tries < 40; tries++) {
    const error = errors(d)[0];
    const fixed = error?.allowedFixes.flatMap((fix) => applyFix(d, error, fix) ?? [])[0];
    if (!fixed) break;
    d = fixed as DiagramDraft;
  }
  return d;
}
export const sound = (kind: DiagramKind) =>
  draftOf([kind])
    .map(repaired)
    .filter((d) => errors(d).length === 0);
