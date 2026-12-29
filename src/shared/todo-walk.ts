import type { OfficeNotice, Session } from './types';
import type { OfficeModel } from './office-model';
import { colleagueKey, memberIds, triage, type TriageGroup } from './triage';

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

/** A colleague in one of these groups needs the person: the rest go on by themselves. */
export const needsPerson = (group: TriageGroup) => group === 'attention' || group === 'results';

/**
 * Who needs the person now, 응답 필요 before 새 결과, each in J/K's order. Everyone the dock
 * counts so (helpers too, every computer's), whichever office the big office was left on, and the
 * lounge: a question left overnight still waits there. Not those the person hid, nor the archive.
 */
export function todoQueue(model: OfficeModel, sort: WalkSort = 'recent'): WalkEntry[] {
  const there = model.residents.filter((s) => {
    const v = model.view(s.id);
    return !!v && !v.veiled && v.zone !== 'archive';
  });
  return walkQueue(there, model.notices, sort, model.now).filter(({ group }) => needsPerson(group));
}

/** A burst of the shortcut: its order, the colleague opened last, and when. */
export interface TodoBurst {
  order: string[];
  last: string | null;
  at: number;
}
export const NO_BURST: TodoBurst = { order: [], last: null, at: 0 };

/**
 * Whom the shortcut opens now, and the burst to go on from. The first press takes the first in
 * line; the next ones go on from there, round at the end, over those still waiting. The one just
 * opened (read by now, or still waiting for its answer) comes again only when nobody else is
 * left. Among those not visited yet a call goes before the results, one that came in since too.
 * `here`: the session whose card has the keys already — going there would look like nothing
 * happened, so it too waits for the others. Null: nobody needs the person.
 */
export function nextTodo(
  burst: TodoBurst,
  waiting: readonly WalkEntry[],
  now = Date.now(),
  here: string | null = null,
): { next: Session | null; burst: TodoBurst } {
  const held = now - burst.at < WALK_BURST_MS ? burst : NO_BURST;
  const byKey = new Map(waiting.map((w) => [colleagueKey(w.session), w]));
  // The one just opened keeps its place while it is no longer waiting: the walk goes on from it.
  const mark = held.last !== null && !byKey.has(held.last) ? [held.last] : [];
  const line = burstOrder(held.order, [...byKey.keys(), ...mark]);
  const from = held.last === null ? 0 : line.indexOf(held.last) + 1;
  const ahead = line.slice(from);
  const calls = (key: string) => byKey.get(key)?.group === 'attention';
  const order = [
    ...line.slice(0, from),
    ...ahead.filter(calls),
    ...ahead.filter((key) => !calls(key)),
  ];
  const round = [...order.slice(from), ...order.slice(0, from)].filter((key) => byKey.has(key));
  const at = here === null ? undefined : waiting.find((w) => memberIds(w.session).includes(here));
  const mine = at && colleagueKey(at.session);
  const key =
    round.find((k) => k !== held.last && k !== mine) ?? round.find((k) => k !== mine) ?? round[0];
  if (key === undefined) return { next: null, burst: NO_BURST };
  return { next: byKey.get(key)!.session, burst: { order, last: key, at: now } };
}
