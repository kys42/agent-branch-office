import type { OfficeNotice, Session } from './types';
import { sessionActivity } from './activity';
import { isFinalNotice } from './notices';
import { isBackground, isHelper, needsAttention } from './residents';

/** The next conversation a hidden colleague comes back for. Progress chatter is not one. */
const isConversation = (n: OfficeNotice) =>
  n.kind === 'request' || isFinalNotice(n) || n.kind === 'attention' || n.kind === 'error';

/** When the person hid these sessions (the latest stamp), or 0 when they never did. */
export const hiddenSince = (members: Pick<Session, 'hiddenAt'>[]) =>
  Math.max(0, ...members.map((m) => m.hiddenAt ?? 0));

/**
 * When a waiting session's wait began, as far as anyone saw: its record, or the live
 * observation (a permission prompt seen in the running process, `applyLiveWait`) when later.
 * 0 when nothing says.
 */
export const waitingSince = (m: Pick<Session, 'updatedAt' | 'runtime' | 'remote'>) =>
  Math.max(
    Number.isFinite(m.updatedAt) ? m.updatedAt : 0,
    Number.isFinite(m.runtime?.at) ? m.runtime!.at : 0,
    // A remote colleague: the peer's own live observation, or when this viewer saw it start.
    Number.isFinite(m.remote?.waitingSince) ? m.remote!.waitingSince! : 0,
  );

/**
 * Someone here started waiting for the person after `since`: a question or error recorded
 * later, or a waiting state seen later (record or live observation). A question already
 * pending when the person hid them does not count: hiding a stale dialog keeps it hidden. A
 * wait whose start nobody knows counts as new — a hidden new question is worse than a stale
 * one shown. Scheduled runs count too: a question needs the person whoever asks it.
 */
export function callsSince(members: Session[], notices: OfficeNotice[], since: number): boolean {
  const ids = new Set(members.map((m) => m.id));
  return (
    notices.some(
      (n) => ids.has(n.sessionId) && n.at > since && (n.kind === 'attention' || n.kind === 'error'),
    ) ||
    members.some((m) => {
      if (!needsAttention(m)) return false;
      const at = waitingSince(m);
      return !at || at > since;
    })
  );
}

/**
 * A colleague the person hid stays out of the scenes until their next conversation: a new
 * request, a final answer or a question/error after the hiding time. Scheduled or background
 * runs and helpers sharing a persona do not count (a helper at its own desk speaks for itself),
 * except a new question or error: that needs the person. Bringing them back to the office does.
 * A question that was already waiting when they were hidden does not bring them back.
 * Nothing is cleared: a newer conversation keeps them shown for good.
 */
export function isVeiled(members: Session[], notices: OfficeNotice[]): boolean {
  const hiddenAt = hiddenSince(members);
  if (!hiddenAt) return false;
  if (members.some((m) => (m.returnedAt ?? 0) > hiddenAt)) return false;
  if (callsSince(members, notices, hiddenAt)) return false;
  // A helper at its own desk speaks for itself, though the store files its news as background.
  const alone = members.length === 1 && isHelper(members[0]);
  const talking = members.filter((m) => !isBackground(m) && (alone || !isHelper(m)));
  const ids = new Set(talking.map((m) => m.id));
  if (
    notices.some(
      (n) =>
        ids.has(n.sessionId) && n.at > hiddenAt && (alone || !n.background) && isConversation(n),
    )
  )
    return false;
  return !talking.some((m) => {
    const a = sessionActivity(m);
    return (a.kind === 'request' || a.kind === 'reply') && a.at > hiddenAt;
  });
}
