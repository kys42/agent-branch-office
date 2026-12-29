// Finding a session in the terminal manager's list (#573): what is searched in a row, which row is
// marked first, and the key. The matching itself is every search's (./search-match).
import { composing, type KeyLike } from './term-keys';
import {
  NAME_COLUMNS,
  searchedReveals,
  searchedTier,
  searchNorm,
  type Searched,
} from './search-match';
import type { BuiltinSessionRow } from './term-list';

/** A row as it is searched, with the words it shows already (its title, project, branch…). */
export interface FoundRow {
  row: BuiltinSessionRow;
  /** The name drawn (`termRowTitle`). */
  title: string;
}

/**
 * What is searched in a row: every name its conversations have, its project, branches and folder
 * (whole, and as it is written here: `~/…`), then what was said last and its program. What
 * terminals printed is not searched.
 */
export function searchedRow(
  { row, title }: FoundRow,
  short: (path: string) => string = (p) => p,
): Searched {
  const some = (...texts: (string | undefined)[]) => [
    ...new Set(texts.filter((x): x is string => !!x)),
  ];
  return {
    names: some(title, ...row.agents.flatMap((a) => [a.alias, a.title, a.name])),
    places: some(
      row.project?.name,
      ...row.agents.map((a) => a.branch),
      row.cwd && short(row.cwd),
      row.cwd,
    ),
    rest: some(...row.agents.map((a) => a.said), row.program),
  };
}

/**
 * The rows a query matches, in the order given: the list stands still while it is searched too.
 * `best`: the one marked first (the first of the best matches). Nothing typed: every row, none
 * marked. While screen content is hidden nothing is searched, so nothing is told by a match.
 * `keep`: the row marked now, listed even if the list has changed and it matches no more (its
 * last message went on): it must not go from under Enter.
 */
export function findRows(
  rows: readonly FoundRow[],
  query: string,
  hidden: boolean,
  { short, keep }: { short?: (path: string) => string; keep?: string | null } = {},
): { ids: string[]; best: string | null } {
  const q = searchNorm(query);
  if (!q || hidden) return { ids: rows.map((r) => r.row.id), best: null };
  const found = rows.flatMap((r) => {
    const tier = searchedTier(searchedRow(r, short), q);
    return tier === null && r.row.id !== keep ? [] : [{ id: r.row.id, tier: tier ?? Infinity }];
  });
  const best = Math.min(...found.map((f) => f.tier));
  return {
    ids: found.map((f) => f.id),
    best: found.find((f) => f.tier === best)?.id ?? null,
  };
}

/** Why a row is listed, when what it shows (`shown`) does not say it: a path, a message's part. */
export function rowReveals(
  found: FoundRow,
  query: string,
  shown: readonly string[],
  short?: (path: string) => string,
): string[] {
  const { names, places, rest } = searchedRow(found, short);
  return searchedReveals([...names, ...places, ...rest], query, NAME_COLUMNS.list, shown);
}

/**
 * Opens the search: ⌘P on a Mac. Elsewhere plain Ctrl+P is the shell's (the command before), so
 * Ctrl+Shift+P.
 */
export function findKey(e: KeyLike, mac: boolean): boolean {
  if ((e.type !== undefined && e.type !== 'keydown') || composing(e) || e.altKey) return false;
  if (e.code ? e.code !== 'KeyP' : e.key.toLowerCase() !== 'p') return false;
  return mac ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && e.shiftKey && !e.metaKey;
}
export const findKeyLabel = (mac: boolean) => (mac ? '⌘P' : 'Ctrl+Shift+P');
