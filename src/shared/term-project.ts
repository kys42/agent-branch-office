// What the terminal manager does with a whole project of its list (#573): its "⋯" menu, and what
// is said after its idle sessions were put to sleep. Each session is still judged by its own rule
// in main (지금 재우기, 닫기): this only says for which it is asked.
import { rowRunning, rowSleepable, type BuiltinSessionRow, type TermGroup } from './term-list';

/** What can be asked of several sessions at once (main does it one after another). */
export const EACH_ACTIONS = ['sleep', 'dismiss'] as const;
export type EachAction = (typeof EACH_ACTIONS)[number];

/** What became of one of them: `why` it stayed as it was, in the person's language. */
export interface EachOutcome {
  session: string;
  done: boolean;
  why?: string;
}

/** Whether 지금 재우기 would find it idle, as far as the office knows it now. */
const rests = (row: BuiltinSessionRow) => rowSleepable(row) && !row.agents.some((a) => a.busy);

/**
 * The sessions of a project 쉬는 세션 모두 재우기 asks about: all that run, so that those that stay
 * are counted and the reason said. None when not one of them rests.
 */
export const sleepAsks = (rows: readonly BuiltinSessionRow[]): string[] =>
  rows.some(rests) ? rows.filter(rowRunning).map((r) => r.id) : [];

/**
 * The ended sessions of a project, of all the list has: the manager draws only the latest few,
 * and the ones behind them would come into their place.
 */
export const endedOf = (listed: readonly BuiltinSessionRow[], key: string): string[] =>
  listed.filter((r) => r.exit && (r.project?.key ?? '') === key).map((r) => r.id);

export type ProjectMenuItem = 'sleep' | 'dismiss' | 'up' | 'down';

/** Which entries of a project's menu can do something now, and what the first two act on. */
export function projectMenu(
  group: Pick<TermGroup, 'key' | 'rows'>,
  {
    listed,
    order,
    sleepOn,
  }: {
    /** Every session of the list (`listing.sessions`). */
    listed: readonly BuiltinSessionRow[];
    /** The projects drawn, in their order. */
    order: readonly string[];
    /** Sleeping idle sessions is on. */
    sleepOn: boolean;
  },
): { sleep: string[]; dismiss: string[]; up: boolean; down: boolean } {
  const named = order.filter(Boolean);
  const at = named.indexOf(group.key);
  return {
    sleep: sleepOn ? sleepAsks(group.rows) : [],
    dismiss: endedOf(listed, group.key),
    up: at > 0,
    down: at >= 0 && at < named.length - 1,
  };
}

/** How many slept, and how many stayed with each reason, the most common first. */
export function sleptSummary(outcomes: readonly EachOutcome[]) {
  const why = new Map<string, number>();
  for (const o of outcomes) if (!o.done) why.set(o.why ?? '', (why.get(o.why ?? '') ?? 0) + 1);
  return {
    slept: outcomes.filter((o) => o.done).length,
    stayed: outcomes.filter((o) => !o.done).length,
    why: [...why].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count })),
  };
}
