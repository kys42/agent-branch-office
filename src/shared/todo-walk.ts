import type { OfficeNotice, Session } from './types';
import { waitsForPerson, type OfficeModel } from './office-model';
import { colleagueKey, isTodoGroup, memberIds, triage, type TriageGroup } from './triage';

/**
 * Walking from one colleague to the next by what needs the person: the big office's J/K, and the
 * global 'next to-do' shortcut (#574), which goes only through those that need them. One order
 * and one rule for a burst of presses, shared by both.
 */

/** Presses this close together are one burst: its order stays as it was, whatever gets read. */
export const WALK_BURST_MS = 90_000;

/** The big office list's sort: by last activity, or by how often each was opened. */
export type WalkSort = 'recent' | 'frequent';
/** A sort as it was saved or sent, checked. */
export const readSort = (value: unknown): WalkSort =>
  value === 'frequent' ? 'frequent' : 'recent';

export interface WalkEntry {
  group: TriageGroup;
  session: Session;
}

/** J/K's order: by what needs the person first, then the list's own (pinned, the chosen sort). */
export function walkQueue(
  sessions: readonly Session[],
  notices: OfficeNotice[],
  sort: WalkSort,
  now = Date.now(),
): WalkEntry[] {
  const ordered = [...sessions].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (sort === 'frequent' ? (b.openCount || 0) - (a.openCount || 0) : 0) ||
      b.updatedAt - a.updatedAt,
  );
  return triage(ordered, notices, now).flatMap(({ group, sessions }) =>
    sessions.map((session) => ({ group, session })),
  );
}

/**
 * The order of a burst: as it was, without those gone meanwhile, the new ones at the end — so
 * reading a colleague never reshuffles the ones still ahead.
 */
export function burstOrder(held: readonly string[], live: readonly string[]) {
  const now = new Set(live);
  const before = new Set(held);
  return [...held.filter((id) => now.has(id)), ...live.filter((id) => !before.has(id))];
}

/** One in the next to-do's line. `lounge`: gone home since, the question or result still unread. */
export interface TodoEntry extends WalkEntry {
  lounge: boolean;
}
/** The line's order: the office before the lounge, in each 응답 필요 before 새 결과. */
const step = ({ lounge, group }: TodoEntry) => (lounge ? 2 : 0) + (group === 'attention' ? 0 : 1);

/**
 * Who waits for the person now (`waitsForPerson`) in the line's order, those of one step in J/K's:
 * everyone the dock counts so (helpers too, every computer's), whichever office the big office was
 * left on, then those in the lounge — a days-old question there never holds up what came just now.
 * A helper's question is in line itself, not its colleague for it.
 */
export function todoQueue(model: OfficeModel, sort: WalkSort = 'recent'): TodoEntry[] {
  const waiting = model.residents.filter((s) => {
    const v = model.view(s.id);
    return !!v && waitsForPerson(v);
  });
  return walkQueue(waiting, model.notices, sort, model.now)
    .filter(({ group }) => isTodoGroup(group))
    .map((w) => ({ ...w, lounge: model.view(w.session.id)!.zone === 'waiting' }))
    .sort((a, b) => step(a) - step(b));
}

/** A burst of the shortcut: its order, whom it opened in this round (the last one last), when. */
export interface TodoBurst {
  order: string[];
  visited: string[];
  at: number;
}
export const NO_BURST: TodoBurst = { order: [], visited: [], at: 0 };

/**
 * Whom the shortcut opens now, and the burst to go on from. The first press takes the first in
 * line, the next ones those not visited yet: one that came in since goes by its `step` too.
 * Whoever was opened stays visited for the round, though read by now and asking something new:
 * only when nobody else is left does a new round begin, never straight back to the last one.
 * `here`: the session whose card has the keys already — going there would look like nothing
 * happened, so it too waits for the others. Null: nobody needs the person.
 */
export function nextTodo(
  burst: TodoBurst,
  waiting: readonly TodoEntry[],
  now = Date.now(),
  here: string | null = null,
): { next: Session | null; burst: TodoBurst } {
  const held = now - burst.at < WALK_BURST_MS ? burst : NO_BURST;
  const byKey = new Map(waiting.map((w) => [colleagueKey(w.session), w]));
  const order = burstOrder(held.order, [...byKey.keys()]).sort(
    (a, b) => step(byKey.get(a)!) - step(byKey.get(b)!),
  );
  const visited = new Set(held.visited);
  const ahead = order.filter((key) => !visited.has(key));
  const again = order.filter((key) => visited.has(key));
  const last = held.visited.at(-1);
  const at = here === null ? undefined : waiting.find((w) => memberIds(w.session).includes(here));
  const mine = at && colleagueKey(at.session);
  const key =
    ahead.find((k) => k !== mine) ??
    again.find((k) => k !== last && k !== mine) ??
    again.find((k) => k !== mine) ??
    order[0];
  if (key === undefined) return { next: null, burst: NO_BURST };
  return {
    next: byKey.get(key)!.session,
    burst: { order, visited: visited.has(key) ? [key] : [...held.visited, key], at: now },
  };
}
