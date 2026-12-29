// The fixed order of the terminal list's projects (#572), shared by the terminal manager and
// Settings › 내장 터미널. A project keeps the place it first took: activity, calls, sleeping and
// ending never move it, so a session is found where it was (its ⌘ number is its own besides,
// term-numbers.ts). Only the person moves one (`moveProject`, #573). The order is a plain list of
// project keys.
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
 * its own sessions had: by the project they were listed under before (`was`), else (the window
 * was closed meanwhile) by the one they would be under without a custom zone (`origin`) or by
 * their folder, and those only if no session is left there: still listed, it is another project.
 * It stands right above that place when nothing is left in it, right below when other sessions
 * still are. The old key keeps its place either way, for when its sessions come back.
 */
export function placeProjects(
  order: readonly string[],
  groups: readonly Pick<TermGroup, 'key' | 'rows'>[],
  was: ReadonlyMap<string, string> = new Map(),
): string[] {
  const next = [...order];
  const listed = new Set(groups.map((g) => g.key));
  for (const { key, rows } of groups) {
    // '' is the unnamed group (screen content hidden, no folder known): it has no place.
    if (!key || next.includes(key)) continue;
    const had = rows.map((r) => was.get(r.id));
    const beside = next.findIndex((k) => had.includes(k));
    const empty = (keys: readonly (string | undefined)[]) =>
      next.findIndex((k) => keys.includes(k) && !listed.has(k));
    const left = (
      beside >= 0 ? [had] : [rows.map((r) => r.project?.origin), rows.map((r) => r.cwd)]
    )
      .map(empty)
      .find((i) => i >= 0);
    if (left !== undefined) next.splice(left, 0, key);
    else if (beside >= 0) next.splice(beside + 1, 0, key);
    else next.push(key);
  }
  // Bounded: never a project listed now, else its place would be lost at once.
  for (let i = 0; next.length > TERM_ORDER_MAX && i < next.length;)
    if (listed.has(next[i])) i++;
    else next.splice(i, 1);
  return next;
}

/**
 * `order` with the projects of `known` it lacks, each right below the one it stood below there.
 * Two windows extend one stored order: the later write may not have seen the other's project.
 */
export function joinOrders(order: readonly string[], known: readonly string[]): string[] {
  const next = [...order];
  known.forEach((key, i) => {
    if (next.includes(key)) return;
    const above = known.slice(0, i).findLast((k) => next.includes(k));
    next.splice(above === undefined ? 0 : next.indexOf(above) + 1, 0, key);
  });
  return next;
}

/**
 * The order with one project a step up or down among those listed now (`listed`, as drawn): it
 * changes places with that neighbour, and the ones between them, not listed now, stay where they
 * are. Null: it is at that end already, or has no place (the unnamed group).
 */
export function moveProject(
  order: readonly string[],
  key: string,
  step: 1 | -1,
  listed: readonly string[],
): string[] | null {
  const drawn = listed.filter((k) => order.includes(k));
  const at = drawn.indexOf(key);
  const other = at < 0 ? undefined : drawn[at + step];
  if (other === undefined) return null;
  return order.map((k) => (k === key ? other : k === other ? key : k));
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
