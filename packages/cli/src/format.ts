import { CHANGE_STATUSES, countChanges, type DiagramChanges } from '@stackmap/core';
import type { Diagnostic } from '@stackmap/schema';
import { printable } from './printable';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function formatDiagnostic(d: Diagnostic): string {
  const lines = [`${d.severity}  ${d.code}  ${d.subject || '(root)'}`, `  ${d.message}`, ...d.allowedFixes.map((fix) => `  fix: ${fix}`)];
  return lines.map(printable).join('\n');
}

export function summary(diagnostics: Diagnostic[]): string {
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.length - errors;
  if (errors) return `✗ ${plural(errors, 'error')}${warnings ? `, ${plural(warnings, 'warning')}` : ''}`;
  return warnings ? `✓ valid with ${plural(warnings, 'warning')}` : '✓ valid: no diagnostics';
}

export function changeSummary(changes: DiagramChanges): string {
  const counts = countChanges(changes);
  const parts = CHANGE_STATUSES.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`);
  return parts.join(', ') || (changes.diagram.length ? 'same nodes and connections' : 'no changes');
}
