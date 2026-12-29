// Who waits for the person, per listed conversation (#572): how a list that is not the office (the
// built-in terminal's sessions) marks its rows. Whether a colleague waits at all is the office
// model's own `waitsForPerson`; this only says at which row, since a mark means "answer here".
import type { Session } from './types';
import { waitsForPerson, type OfficeModel, type ResidentView } from './office-model';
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
 * The news of the listed conversations (`listed`: session ids). Everyone who waits is told once:
 * at the conversation that says so when it is listed, else (a helper with no terminal of its own)
 * at the listed one it works for. So a colleague that waits only through a helper listed itself
 * gets no mark: its own terminal shows no question. The to-do groups and the pet's numbers count
 * the office alone; this counts those gone home to the lounge too.
 */
export function officeNews(
  model: OfficeModel,
  sessions: readonly Session[],
  listed: ReadonlySet<string>,
): Map<string, OfficeNews> {
  const all = [...sessions];
  const byId = new Map(all.map((s) => [s.id, s]));
  const news = new Map<string, OfficeNews>();
  for (const resident of model.residents) {
    const v = model.view(resident.id);
    // Helpers are residents too: a question of theirs is told by their own turn here.
    const told = v && waitsForPerson(v) ? NEWS[v.group] : undefined;
    if (!v || !told) continue;
    // A colleague of several runs: the run that says so, not whichever is listed.
    const says = (id: string) =>
      told === 'calling'
        ? needsAttention(byId.get(id) ?? v.session) ||
          v.unread.some((n) => n.sessionId === id && isAttentionNotice(n))
        : v.unread.some((n) => n.sessionId === id);
    const runs = memberIds(v.session).filter(says);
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
