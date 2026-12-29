import type { OfficeNotice, Session } from './types';
import type { OfficeModel } from './office-model';
import { ALL_ROOMS, LOCAL_ROOM, sessionRoom } from './rooms';
import { memberIds, triage, type TriageGroup } from './triage';

/**
 * Walking from one colleague to the next by what needs the person: the big office's J/K, and the
 * global 'next to-do' shortcut (#574), which goes only through those that need them. One order
 * and one rule for a burst of presses, shared by both.
 */

/** Presses this close together are one burst: its order stays as it was, whatever gets read. */
export const WALK_BURST_MS = 90_000;

/** What the big office's J/K goes by besides the office itself, told to the main process. */
export interface WalkView {
  /** The office shown there (./rooms): another computer's colleagues are walked only then. */
  room: string;
  /** The list's sort: by last activity, or by how often each was opened. */
  sort: 'recent' | 'frequent';
}
export const DEFAULT_WALK: WalkView = { room: LOCAL_ROOM, sort: 'recent' };

/** A walk view as the page sent it, checked. */
export function readWalkView(value: unknown): WalkView {
  const v = value as Partial<WalkView> | null;
  return {
    room:
      typeof v?.room === 'string' && v.room && v.room.length <= 400 ? v.room : DEFAULT_WALK.room,
    sort: v?.sort === 'frequent' ? 'frequent' : 'recent',
  };
}

export interface WalkEntry {
  group: TriageGroup;
  session: Session;
}

/** J/K's order: by what needs the person first, then the list's own (pinned, the chosen sort). */
export function walkQueue(
  sessions: readonly Session[],
  notices: OfficeNotice[],
  sort: unknown,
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

/**
 * Who needs the person now, in J/K's order: 응답 필요, then 새 결과. As J/K does, it walks what
 * the office draws (`OfficeModel.scene`): a helper at its desk counts on its own, a hidden
 * colleague or one gone to the lounge does not. Another computer's colleagues only while the big
 * office shows them (their office, or all of them); this computer's always — asked from another
 * app, where nobody sees which office was left open.
 */
export function todoQueue(model: OfficeModel, view: WalkView = DEFAULT_WALK): WalkEntry[] {
  const walked = model.scene.filter(
    (s) => !s.remote || view.room === ALL_ROOMS || sessionRoom(s) === view.room,
  );
  return walkQueue(walked, model.notices, view.sort, model.now).filter(
    ({ group }) => group === 'attention' || group === 'results',
  );
}

/** A burst of the shortcut: its order, the colleague opened last, and when. */
export interface TodoBurst {
  order: string[];
  last: string | null;
  at: number;
}
export const NO_BURST: TodoBurst = { order: [], last: null, at: 0 };

/** The colleague itself, whichever of its runs speaks for it now. */
const walkKey = (s: Session) => s.resident?.key ?? s.id;

/**
 * Whom the shortcut opens now, and the burst to go on from. The first press takes the first in
 * line; the next ones go on from there, round at the end, over those still waiting. The one just
 * opened (read by now, or still waiting for its answer) comes again only when nobody else is
 * left. `here`: the session whose card has the keys already — going there would look like nothing
 * happened, so it too waits for the others. Null: nobody needs the person.
 */
export function nextTodo(
  burst: TodoBurst,
  waiting: readonly Session[],
  now = Date.now(),
  here: string | null = null,
): { next: Session | null; burst: TodoBurst } {
  const held = now - burst.at < WALK_BURST_MS ? burst : NO_BURST;
  const byKey = new Map(waiting.map((s) => [walkKey(s), s]));
  // The one just opened keeps its place while it is no longer waiting: the walk goes on from it.
  const mark = held.last !== null && !byKey.has(held.last) ? [held.last] : [];
  const order = burstOrder(held.order, [...byKey.keys(), ...mark]);
  const from = held.last === null ? 0 : order.indexOf(held.last) + 1;
  const round = [...order.slice(from), ...order.slice(0, from)].filter((key) => byKey.has(key));
  const at = here === null ? undefined : waiting.find((s) => memberIds(s).includes(here));
  const mine = at && walkKey(at);
  const key =
    round.find((k) => k !== held.last && k !== mine) ?? round.find((k) => k !== mine) ?? round[0];
  if (key === undefined) return { next: null, burst: NO_BURST };
  return { next: byKey.get(key)!, burst: { order, last: key, at: now } };
}
