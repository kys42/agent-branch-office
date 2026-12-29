import { useEffect, useMemo, useRef, useState } from 'react';
import { paletteStep } from '../shared/palette';
import { searchNorm } from '../shared/search-match';
import { findRows, type FoundRow } from '../shared/term-find';
import { shortPath } from './format';

/**
 * The search in the terminal manager's list (#573): what is typed, the rows it finds and the one
 * marked. The marked row is the session the person sees marked when they press Enter: it stays
 * marked, and listed, while the list goes on changing under it, and when its session is gone
 * nothing is marked, never the next one. While screen content is hidden nothing is searched.
 */
export function useTermFind(rows: readonly FoundRow[], hidden: boolean) {
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState('');
  /** The session marked since the query was typed or the arrows moved. */
  const [mark, setMark] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Something is searched: the list shows what is found. */
  const searching = open && !hidden && !!searchNorm(query);
  const { ids, best } = useMemo(
    () => findRows(rows, searching ? query : '', hidden, { short: shortPath, keep: mark }),
    [rows, searching, query, hidden, mark],
  );
  const active = !searching ? null : mark === null ? best : ids.includes(mark) ? mark : null;
  // Found only by a later list: marked from then on.
  useEffect(() => {
    if (searching && mark === null && best) setMark(best);
  }, [searching, mark, best]);

  const close = () => {
    setOpen(false);
    setQueryState('');
    setMark(null);
  };
  // Hidden from now on: what was typed goes with the names.
  useEffect(() => {
    if (hidden) close();
  }, [hidden]);

  return {
    open: open && !hidden,
    query,
    searching,
    ids,
    active,
    input,
    show: () => setOpen(true),
    close,
    setQuery: (text: string) => {
      setQueryState(text);
      setMark(findRows(rows, text, hidden, { short: shortPath }).best);
    },
    step: (delta: 1 | -1) => {
      if (!ids.length || !searching) return;
      const at = active === null ? -1 : ids.indexOf(active);
      setMark(ids[at < 0 ? (delta > 0 ? 0 : ids.length - 1) : paletteStep(at, delta, ids.length)]);
    },
    /** The keyboard is in it: a terminal that shows meanwhile does not take it. */
    typing: () => !!input.current && document.activeElement === input.current,
  };
}
