import type { Session } from '../shared/types';
import { highlightParts, matchReveals, NAME_COLUMNS } from '../shared/search-match';

/** `text` with what the search matched marked. Never give it text the screen hides. */
export function Highlight({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) =>
        part.hit ? <mark key={i}>{part.text}</mark> : part.text,
      )}
    </>
  );
}

/**
 * Before a row's second line: the matching fields its name and zone do not show (a title behind
 * an alias, a remote office's tag), so the person sees why it is listed. Not while hidden.
 */
export function SearchReveal({
  session,
  query,
  width = 'list',
}: {
  session: Session;
  query: string;
  width?: keyof typeof NAME_COLUMNS;
}) {
  const fields = matchReveals(session, query, NAME_COLUMNS[width]);
  if (!fields.length) return null;
  return (
    <>
      <Highlight text={fields.join(' · ')} query={query} /> ·{' '}
    </>
  );
}
