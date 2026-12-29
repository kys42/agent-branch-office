import type { Preferences, Session, Snapshot } from './types';
import { takesReplies } from './bubble-share';
import { notifyPreferences, type NotifyItem } from './notify-plan';
import { buildOfficeModel } from './office-model';
import { openRequest } from './requests';

/**
 * Replying from an OS notification (#575): which notifications get a reply field, and what stops
 * a reply once typed. Pure; desktop/notify-reply.ts looks at the terminal and sends.
 */

/**
 * Where a notification's reply field works with what the app already sets up. macOS only:
 * Windows also needs a Start menu shortcut carrying the app's toast activator for replies to come
 * back, which the portable build does not register; Linux has no such field.
 */
export const notifyReplySupported = (platform: string) => platform === 'darwin';

/** How long a notification waits to learn whether it gets a reply field; then it shows without. */
export const NOTIFY_REPLY_LOOK_MS = 800;

/**
 * Why nothing goes out for a reply now, whatever its terminal says. `locked`: anyone at the
 * Mac's lock screen can type in a notification. `gone`: the conversation is not in the office now
 * (its project left out, its agent turned off, removed, or no office read yet), though its
 * terminal may still be found. `asking`: a dialog waits on the colleague, and a typed message is
 * never its answer.
 */
export type ReplyStop = 'locked' | 'off' | 'privacy' | 'gone' | 'asking';
export function replyStop(
  session: Pick<Session, 'events' | 'openCall' | 'status'> | undefined,
  prefs: Pick<Preferences, 'notifications' | 'privacy'> | undefined,
  locked: boolean,
): ReplyStop | null {
  if (locked) return 'locked';
  if (!notifyPreferences(prefs).reply) return 'off';
  if (prefs?.privacy) return 'privacy';
  if (!session) return 'gone';
  if (session.status === 'call' || openRequest(session)) return 'asking';
  return null;
}

/**
 * Whose card a click on this conversation's notification opens: its chat box keeps the words.
 * Null while the office does not have the colleague: no card, so no box to put them in.
 */
export const replyCard = (snapshot: Snapshot | null, sessionId: string, now?: number) =>
  replyCards(snapshot, now)(sessionId);

/** `replyCard` for several conversations of one office: its model is built once, if at all. */
export function replyCards(
  snapshot: Snapshot | null,
  now = Date.now(),
): (sessionId: string) => string | null {
  let model: ReturnType<typeof buildOfficeModel> | undefined;
  return (sessionId) => {
    // Looked for first: asked on every change of the office while a reply waits.
    const here = snapshot?.sessions.some(
      (s) => s.id === sessionId || s.resident?.sessionIds?.includes(sessionId),
    );
    if (!here) return null;
    model ??= buildOfficeModel(snapshot, now);
    return model.view(sessionId)?.session.id ?? sessionId;
  };
}

/** A colleague's card on screen in a window: its chat box may be being typed in. */
export interface OpenCard {
  window: number;
  card: string;
  focused: boolean;
}

/**
 * Whether `window` is the one to put a kept reply in this card's chat box: the window showing
 * the card, the focused one first, else any. Drafts are saved whole, so two windows writing one
 * box at the same moment would each lose what the other wrote; the one being typed in never
 * meets another's writing.
 */
export function takesKept(open: readonly OpenCard[], window: number, card: string): boolean {
  const showing = open.filter((o) => o.card === card);
  const one = showing.find((o) => o.focused) ?? showing[0];
  return !one || one.window === window;
}

/**
 * Whether this notification may have a reply field at all; its terminal is looked at after this
 * (the card's own check). Final replies only: every call the office raises is a dialog in the
 * agent's own screen (a permission, a plan, a question), which a typed message never answers.
 * And only the conversation its colleague's card shows: that is where the card sends too.
 */
export function mayReply(item: NotifyItem, snapshot: Snapshot, now = Date.now()): boolean {
  if (item.kind !== 'final' || !item.sessionId) return false;
  const s = buildOfficeModel(snapshot, now).view(item.sessionId)?.session;
  return (
    !!s &&
    s.id === item.sessionId &&
    !s.remote &&
    takesReplies(s, false) &&
    replyStop(s, snapshot.preferences, false) === null
  );
}
