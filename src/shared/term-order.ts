// The fixed order of the terminal list's projects (#572), shared by the terminal manager and
// Settings › 내장 터미널. A project keeps the place it first took: activity, calls, sleeping and
// ending never move it, so a session is found where it was and ⌘1…9 keep their numbers. The
// order is a plain list of project keys: moving a project is one more function over that list.
import type { BuiltinSessionRow, TermGroup } from './term-list';

/**
 * How many projects are remembered. Only `placeProjects` applies it, and only to projects not
 * listed now: with more than this listed the order is as long as the list, so none of them loses
 * its place.
 */
export const TERM_ORDER_MAX = 100;

/** The order as stored (a JSON list of project keys), whole; anything else: none yet. */
export function parseProjectOrder(raw: string | null | undefined): string[] {
  try {
    const keys: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(keys)
      ? [...new Set(keys.filter((k): k is string => typeof k === 'string' && !!k))]
      : [];
  } catch {
    return [];
  }
}

/** Which project each session was listed under: what `placeProjects` compares the next list to. */
export const projectsOf = (rows: readonly Pick<BuiltinSessionRow, 'id' | 'project'>[]) =>
  new Map(rows.flatMap((r) => (r.project?.key ? [[r.id, r.project.key] as const] : [])));

/**
 * The order with these groups in it. A known project stays where it is, listed now or not; a
 * new one goes to the bottom, in the order given (with nothing remembered that is the order of
 * now, taken once).
 *
 * A project's key can change under the same sessions: a folder becomes the office's project once
 * a conversation is linked there, a custom zone is added. So a new key first looks for the place
 * its own sessions had, by the project they were listed under before (`was`): it takes that place
 * when nothing is left there, and stands right below it when other sessions still are. Only when
 * no such project is known (the window was closed meanwhile) does the one keyed by their folder
 * say it, and only if nothing is left there: a folder still listed is another project.
 */
export function placeProjects(
  order: readonly string[],
  groups: readonly Pick<TermGroup, 'key' | 'rows'>[],
  was: ReadonlyMap<string, string> = new Map(),
): string[] {
  const next = [...order];
  const listed = new Set(groups.map((g) => g.key));
  /** Keys that gave up their place in this round, and which key has it now. */
  const heir = new Map<string, string>();
  for (const { key, rows } of groups) {
    // '' is the unnamed group (screen content hidden, no folder known): it has no place.
    if (!key || next.includes(key)) continue;
    const had = new Set(rows.map((r) => was.get(r.id)).map((k) => (k && heir.get(k)) ?? k));
    const folders = new Set(rows.map((r) => r.cwd));
    const left = (keys: ReadonlySet<string | undefined>) =>
      next.findIndex((k) => keys.has(k) && !listed.has(k));
    const known = next.some((k) => had.has(k));
    const empty = known ? left(had) : left(folders);
    const beside = next.findIndex((k) => had.has(k));
    if (empty >= 0) {
      heir.set(next[empty], key);
      next[empty] = key;
    } else if (beside >= 0) next.splice(beside + 1, 0, key);
    else next.push(key);
  }
  // Bounded: never a project listed now, else its place would be lost at once.
  for (let i = 0; next.length > TERM_ORDER_MAX && i < next.length;)
    if (listed.has(next[i])) i++;
    else next.splice(i, 1);
  return next;
}

/** The groups in that order; ones without a place yet keep theirs, below (the unnamed one last). */
export function arrangeGroups<T extends Pick<TermGroup, 'key'>>(
  groups: readonly T[],
  order: readonly string[],
): T[] {
  const place = new Map(order.map((key, i) => [key, i]));
  const rank = (g: T) => (g.key ? (place.get(g.key) ?? order.length) : order.length + 1);
  return [...groups].sort((a, b) => rank(a) - rank(b));
}
