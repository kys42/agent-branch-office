import type { OfficeNotice, SearchHit, Session } from './types';
import { triageGroup, TRIAGE_ORDER } from './triage';
import { quickSwitchLists } from './quick-switch';
import { ALL_ROOMS, sessionRoom } from './rooms';
import { matchTier, searchNorm, titleTier } from './search-match';

/**
 * The colleague search shared by the big office's ⌘K palette and the dock's quick switch
 * (#466): one matcher (./search-match), two orders.
 */
export const paletteNorm = searchNorm;

/**
 * `office` (⌘K in the big office): who needs the person first (triage), then the latest; before
 * typing only those worth checking, six at most. `recent` (the quick switch): by their last
 * activity, newest first, so the session just left is one ↓ away — before typing without the
 * helpers (subagents, child runs: `quickSwitchLists`), which a search still finds.
 * While something is typed the better match comes first in both (#562); these orders decide
 * between equal matches only.
 */
export type PaletteOrder = 'office' | 'recent';

export const SWITCH_LIMIT = 20;

export function paletteSessions(
  sessions: readonly Session[],
  notices: readonly OfficeNotice[],
  query: string,
  privacy: boolean,
  order: PaletteOrder = 'office',
  /** `recent`: the ids left out before typing (`quickSwitchHelpers`). */
  helpers?: ReadonlySet<string>,
  /**
   * Sessions only the record search knows whose name or title matches (`paletteTitled`). They come
   * later than the rest, so they go above a session already listed only when they match better.
   */
  recorded: readonly Session[] = [],
) {
  const q = searchNorm(query);
  const tiers = new Map<Session, number>();
  for (const s of [...sessions, ...(q ? recorded : [])]) {
    const tier = matchTier(s, q, privacy);
    if (tier !== null) tiers.set(s, tier);
  }
  const late = new Set(recorded);
  // A run found by its title stands for its colleague here: one row each.
  const runs = new Set(recorded.map((s) => s.id));
  const actors = new Set(recorded.flatMap((s) => (s.actor ? [s.actor.id] : [])));
  for (const s of sessions)
    if (
      q &&
      ((s.actor && actors.has(s.actor.id)) ||
        s.resident?.sessionIds.some((id) => id !== s.id && runs.has(id)))
    )
      tiers.delete(s);
  const found = [...tiers.keys()];
  const better = (a: Session, b: Session) =>
    tiers.get(a)! - tiers.get(b)! || Number(late.has(a)) - Number(late.has(b));
  if (order === 'recent')
    return found
      .filter((s) => quickSwitchLists(s, q, helpers))
      .sort((a, b) => better(a, b) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
      .slice(0, SWITCH_LIMIT);
  const rank = (s: Session) => TRIAGE_ORDER.indexOf(triageGroup(s, notices as OfficeNotice[]));
  return found
    .sort((a, b) => better(a, b) || rank(a) - rank(b) || b.updatedAt - a.updatedAt)
    .filter((s) => q || rank(s) < 3)
    .slice(0, q ? 8 : 6);
}

export const RECORD_LIMIT = 5;

/** The colleagues waiting for an answer at the top of the quick switch: this many at most. */
export const CALLING_LIMIT = 3;

/**
 * The quick switch before typing: who waits for the person's answer (`calling`, in the order the
 * next to-do shortcut goes through them, src/shared/todo-walk.ts), then the recent list without
 * repeating them; the ones past the limit stay in it with their mark. A calling helper is listed
 * too: it needs the person like anyone else.
 * `start`: the row chosen first — the session last active, wherever it is listed, so Enter (and ↓
 * from there) go where they always did, and a call that came in never slips under Enter.
 */
export function switchLists(
  sessions: readonly Session[],
  notices: readonly OfficeNotice[],
  calling: readonly string[],
  privacy: boolean,
  helpers?: ReadonlySet<string>,
) {
  const recentOf = (list: readonly Session[]) =>
    paletteSessions(list, notices, '', privacy, 'recent', helpers);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const top = calling.flatMap((id) => byId.get(id) ?? []).slice(0, CALLING_LIMIT);
  const above = new Set(top);
  const recent = recentOf(sessions.filter((s) => !above.has(s)));
  const last = recentOf(sessions)[0];
  return { calling: top, recent, start: Math.max(0, last ? [...top, ...recent].indexOf(last) : 0) };
}

/**
 * Sessions of the record search that the office does not list (old or archived ones) whose name
 * or title matches: they belong with the colleagues, not among the records.
 */
export function paletteTitled(
  hits: readonly SearchHit[],
  sessions: readonly Session[],
  query: string,
  /** The office shown (./rooms): the record search reads this computer's, whichever is open. */
  room = ALL_ROOMS,
): Session[] {
  const q = searchNorm(query);
  if (!q) return [];
  // A colleague stands for all its runs: another run's title brings the colleague once, and only
  // when its own name or title does not already.
  const owners = new Map(
    sessions.flatMap((s) => (s.resident?.sessionIds ?? [s.id]).map((id) => [id, s] as const)),
  );
  const listed = new Set(sessions.map((s) => s.id));
  const brought = new Set<string>();
  return hits.flatMap(({ session }) => {
    if (room !== ALL_ROOMS && sessionRoom(session) !== room) return [];
    if (listed.has(session.id) || titleTier(session, q) === null) return [];
    // Archived runs are not among the colleague's `sessionIds`: the actor tells whose they are.
    const actor = session.actor?.id;
    const owner = owners.get(session.id) ?? (actor && sessions.find((s) => s.actor?.id === actor));
    if (owner && titleTier(owner, q) !== null) return [];
    const whose = owner ? owner.id : actor;
    if (whose) {
      if (brought.has(whose)) return [];
      brought.add(whose);
    }
    return [session];
  });
}

/**
 * The record rows below the colleagues: what was said first, then other stored text. A hit that
 * would only repeat the name or title of a colleague shown above is left out.
 */
export function paletteRecords(hits: readonly SearchHit[], shown: readonly Session[]) {
  const above = new Set(shown.map((s) => s.id));
  const said = hits.filter((h) => h.eventId !== null);
  const other = hits.filter(
    (h) =>
      h.eventId === null &&
      !(
        above.has(h.session.id) &&
        (!h.snippet || searchNorm(h.session.title).includes(searchNorm(h.snippet)))
      ),
  );
  return [...said, ...other].slice(0, RECORD_LIMIT);
}

/** ↑/↓ in a list of `length`: stops at either end (as the palette always has). */
export function paletteStep(active: number, delta: number, length: number) {
  if (length <= 0) return 0;
  return Math.min(length - 1, Math.max(0, active + delta));
}

/**
 * The quick switch lists the office's colleagues (one per actor, as the dock draws them, so a
 * choice opens the card the dock would), each dated by the latest activity of any run it stands
 * for: a recent run behind a colleague shown for another of its runs still sorts it first.
 */
export function residentsByActivity(residents: readonly Session[], sessions: readonly Session[]) {
  const at = new Map(sessions.map((s) => [s.id, s.updatedAt]));
  return residents.map((r) => {
    const latest = Math.max(
      r.updatedAt,
      ...(r.resident?.sessionIds ?? []).map((id) => at.get(id) ?? 0),
    );
    return latest === r.updatedAt ? r : { ...r, updatedAt: latest };
  });
}
