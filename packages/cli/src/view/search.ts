import type { DiagramDraft } from '@stackmap/core';

/** Better kinds of match sort first: a title that starts with the query beats one that only contains it. */
const RANKS = [
  (n: Fields, q: string) => n.title.startsWith(q),
  (n: Fields, q: string) => n.title.includes(q),
  (n: Fields, q: string) => n.subtitle.includes(q),
  (n: Fields, q: string) => n.id.includes(q),
] as const;

interface Fields { id: string; title: string; subtitle: string }

/** Node ids whose title, subtitle or id contain the query, ignoring case: best first, then in draft order. */
export function rankMatches(draft: DiagramDraft, query: string, drawn: (id: string) => boolean): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const ranked: { id: string; rank: number }[] = [];
  for (const n of draft.nodes) {
    if (!drawn(n.id)) continue;
    const fields = { id: n.id.toLowerCase(), title: n.card.title.toLowerCase(), subtitle: (n.card.subtitle ?? '').toLowerCase() };
    const rank = RANKS.findIndex((test) => test(fields, q));
    if (rank >= 0) ranked.push({ id: n.id, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.id);
}
