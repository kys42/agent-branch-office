import type { MemoryPage, MemoryQuery, SearchHit, Session } from './types';

/**
 * Both the local store and the sample office supply visible records, including archived ones.
 * Keep their newest-first order. Check the next matching record, not just the next row, before
 * telling the reader this is only part of the result.
 */
export function searchMemory(
  sessions: readonly Session[],
  { query, provider, notesOnly }: MemoryQuery,
): MemoryPage {
  const q = query.trim().slice(0, 200);
  const limit = q ? 50 : 40;
  const terms = q.toLowerCase().split(/\s+/);
  const hits: SearchHit[] = [];
  for (const s of sessions) {
    if ((provider && s.provider !== provider) || (notesOnly && !s.notes?.trim())) continue;
    if (!q) {
      if (hits.length === limit) return { hits, more: true };
      hits.push({ session: s, snippet: s.action, eventId: null });
      continue;
    }
    // Literal substring matching supports Korean partial words and punctuation.
    const base = [s.title, s.alias, s.project, s.notes, s.cwd ?? '', s.model ?? '']
      .join(' ')
      .toLowerCase();
    const combined =
      base +
      ' ' +
      s.events
        .map((e) => e.text)
        .join(' ')
        .toLowerCase();
    if (!terms.every((t) => combined.includes(t))) continue;
    if (hits.length === limit) return { hits, more: true };
    const event = s.events.find((e) => terms.some((t) => e.text.toLowerCase().includes(t)));
    const text = event?.text ?? (s.notes || s.title);
    const at = Math.max(0, text.toLowerCase().indexOf(terms[0]) - 70);
    hits.push({
      session: { ...s, events: s.events.slice(-4) },
      snippet: text.slice(at, at + 280),
      eventId: event?.id ?? null,
    });
  }
  return { hits, more: false };
}
