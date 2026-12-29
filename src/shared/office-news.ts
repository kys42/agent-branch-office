// Who waits for the person, per conversation, exactly as the office counts it (#572): a list that
// is not the office (the built-in terminal's sessions) marks its rows from here, so the two never
// tell a different story. Every rule (off-work time, hidden colleagues, retired helpers, …) is
// `buildOfficeModel`'s own; this only says whose terminal a counted desk belongs to.
import type { Session } from './types';
import { countedDesks, type OfficeModel, type ResidentView } from './office-model';
import { isAttentionNotice } from './notices';
import { memberIds } from './triage';
import { isHelper, needsAttention } from './residents';
import { parentSession } from './office';

/** It waits for the person (응답 필요), or its latest result is unread (새 결과). */
export type OfficeNews = 'calling' | 'result';

const NEWS: Partial<Record<ResidentView['group'], OfficeNews>> = {
  attention: 'calling',
  results: 'result',
};

/**
 * The news of the listed conversations (`listed`: session ids). Each desk the office counts as
 * waiting, or with a result to look at, is told once: at the conversation that says so when it is
 * listed, else (a helper with no terminal of its own) at the listed one it works for. A colleague
 * in the lounge or the archive, or hidden by the person, is not counted there, so not told here.
 */
export function officeNews(
  model: OfficeModel,
  sessions: readonly Session[],
  listed: ReadonlySet<string>,
): Map<string, OfficeNews> {
  const all = [...sessions];
  const byId = new Map(all.map((s) => [s.id, s]));
  const news = new Map<string, OfficeNews>();
  for (const desk of countedDesks(model.seats)) {
    const told = NEWS[desk.group];
    if (!told) continue;
    // A colleague of several runs: the run that says so, not whichever is listed.
    const says = (id: string) =>
      told === 'calling'
        ? needsAttention(byId.get(id) ?? desk.session) ||
          desk.unread.some((n) => n.sessionId === id && isAttentionNotice(n))
        : desk.unread.some((n) => n.sessionId === id);
    const runs = memberIds(desk.session).filter(says);
    const at = runs.find((id) => listed.has(id)) ?? hostOf(runs[0], byId, all, listed);
    // Its colleague may say something itself: a call is the stronger.
    if (at && news.get(at) !== 'calling') news.set(at, told);
  }
  return news;
}

/**
 * The listed conversation a helper works for, up its chain of parents. Not by the desk it is
 * attached to: a helper's question keeps a desk of its own while its colleague is in the lounge.
 */
function hostOf(
  id: string | undefined,
  byId: ReadonlyMap<string, Session>,
  all: Session[],
  listed: ReadonlySet<string>,
): string | undefined {
  const seen = new Set<string>();
  let s = id === undefined ? undefined : byId.get(id);
  while (s && isHelper(s) && !seen.has(s.id)) {
    seen.add(s.id);
    s = parentSession(s, all);
    if (s && listed.has(s.id)) return s.id;
  }
  return undefined;
}
