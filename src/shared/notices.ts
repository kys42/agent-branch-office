import type { NoticeAction, NoticeKind, OfficeEvent, OfficeNotice, Session } from './types';
import { opensTurn } from './lifecycle';
import { conversationKind } from './conversation';
import { messageExcerpt, sessionActivity } from './activity';
import { getLocale, m, messagesFor, type Locale } from './i18n';
import { liveLabels } from './labels';
import { CANONICAL, canonical, localizeText } from './canonical';
import { isRemoteId } from './federation';
export const NOTICE_LABELS: Record<NoticeKind, string> = liveLabels((t) => t.shared.notice.label);
export const noticeVersion = (text: string) => {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return (n >>> 0).toString(16) + ':' + text.length;
};
/**
 * Content version of a notice. Notices are built from canonical session text and stored
 * canonical (localized on read), so versions never depend on the display language.
 */
export const noticeContentVersion = (kind: NoticeKind, text: string, at: number) =>
  noticeVersion(`${kind}:${text}:${at}`);
/**
 * Whether `e` is the result of the tool call `call`: the same native call id, or, for records
 * keyed by the call id itself (Codex), the `<call id>:result` event.
 */
export const isResultOf = (e: OfficeEvent, call: OfficeEvent) =>
  e.kind === 'result' &&
  ((!!call.callId && e.callId === call.callId) ||
    e.id === `${call.id.replace(/:tool\d+$/, '')}:result`);
/**
 * When a request for input stopped waiting: its own result (the answer, or a refusal), or a later
 * message or turn boundary. Calls and results of other tools in the same reply do not close it.
 * Undefined while the request is still open.
 */
export function requestClosedAt(events: OfficeEvent[], request: OfficeEvent): number | undefined {
  let closed: number | undefined;
  for (const e of events)
    if (
      e !== request &&
      (isResultOf(e, request) ||
        (e.at > request.at && (opensTurn(e) || e.kind === 'assistant' || !!e.lifecycle)))
    )
      closed = Math.min(closed ?? e.at, e.at);
  return closed;
}
/**
 * A request for input that nobody has answered yet: the only kind that calls for attention. The
 * call whose dialog is open for sure (`openCall`, #537) waits until its own result, whatever
 * follows it (an explanation written after the call, other calls); any other request until
 * `requestClosedAt` (its result, or a later message or turn boundary).
 */
export function isOpenRequest(s: Pick<Session, 'events' | 'openCall'>, e: OfficeEvent): boolean {
  if (e.kind !== 'tool' || e.intent !== 'request-input') return false;
  if (s.openCall && e.callId === s.openCall) return !s.events.some((r) => isResultOf(r, e));
  return requestClosedAt(s.events, e) === undefined;
}
/** The call whose dialog is open for sure (`openCall`), while it waits; undefined otherwise. */
export const confirmedRequest = (s: Pick<Session, 'events' | 'openCall'>) => {
  if (!s.openCall) return undefined;
  const call = s.events.findLast((e) => e.kind === 'tool' && e.callId === s.openCall);
  return call && isOpenRequest(s, call) ? call : undefined;
};
/**
 * Notice candidates in canonical wording; readers show them through `localizeNotice`. A request
 * for input is a candidate only while it is open: an answered one (e.g. every past plan approval
 * in a transcript) is history, never a new call.
 */
export function noticeCandidates(s: Session, now = Date.now(), bootstrap = false): OfficeNotice[] {
  const events = [...s.events];
  const a = sessionActivity(s);
  if (a.eventId && !events.some((e) => e.id === a.eventId) && a.kind !== 'status')
    events.push({
      id: a.eventId,
      at: a.at,
      kind: a.kind === 'request' ? 'user' : 'assistant',
      text: a.text,
      phase: a.kind === 'progress' ? 'commentary' : a.kind === 'reply' ? 'final' : undefined,
      sourceRef: s.sourcePath,
    });
  const candidates: OfficeNotice[] = [];
  for (const e of events.sort((a, b) => a.at - b.at)) {
    const category = conversationKind(e);
    const kind: NoticeKind | null =
      category === 'agent'
        ? null
        : category !== 'work'
          ? category
          : isOpenRequest(s, e)
            ? 'attention'
            : null;
    if (!kind) continue;
    const text =
      kind === 'attention' ? canonical().shared.notice.attention : messageExcerpt(e.text, 800);
    if (!text) continue;
    // Some sources expose both public message and public event forms.
    if (candidates.some((n) => n.kind === kind && n.text === text && Math.abs(n.at - e.at) < 3000))
      continue;
    const id = `${s.id}::${e.id}`;
    candidates.push({
      id,
      sessionId: s.id,
      eventId: e.id,
      kind,
      phase: e.phase,
      text,
      at: e.at,
      receivedAt: now,
      version: noticeContentVersion(kind, text, e.at),
      seenAt: null,
      viewedAt: null,
      dismissedAt: null,
      resolvedAt: null,
      bootstrap,
    });
  }
  return candidates;
}
export function bubbleNotice(
  notices: OfficeNotice[],
  hours = 3,
  now = Date.now(),
): OfficeNotice | undefined {
  // One current message, never a queue. Closing/expiring it must not reveal history.
  const latest = [...notices].sort((a, b) => b.at - a.at || b.receivedAt - a.receivedAt)[0];
  if (!latest || latest.dismissedAt) return;
  if (['attention', 'error'].includes(latest.kind) && latest.resolvedAt) return;
  if (now - latest.receivedAt >= hours * 3600_000 && !isAttentionNotice(latest)) return;
  return latest;
}
export function applyNoticeReceipt(
  notices: OfficeNotice[],
  receipts: { id: string; version: string }[],
  action: NoticeAction,
  now = Date.now(),
) {
  const versions = new Map(receipts.map((r) => [r.id, r.version]));
  return notices.map((n) =>
    versions.get(n.id) !== n.version
      ? n
      : {
          ...n,
          ...(action === 'view'
            ? { viewedAt: n.viewedAt ?? now }
            : action === 'read'
              ? { seenAt: now }
              : action === 'unread'
                ? { seenAt: null }
                : { dismissedAt: now }),
        },
  );
}

/** As much of a notice as reading it needs: no text (the terminal manager's list carries these). */
export type ReadableNotice = Pick<
  OfficeNotice,
  'id' | 'sessionId' | 'version' | 'kind' | 'phase' | 'background' | 'seenAt' | 'resolvedAt'
>;
export const isFinalNotice = (n: Pick<OfficeNotice, 'kind' | 'phase'>) =>
  n.kind === 'reply' && n.phase === 'final';
export const isAttentionNotice = (n: Pick<OfficeNotice, 'kind' | 'resolvedAt'>) =>
  !n.resolvedAt && (n.kind === 'attention' || n.kind === 'error');
export const isInboxNotice = (n: ReadableNotice) =>
  isAttentionNotice(n) || (!n.background && isFinalNotice(n));
/**
 * What opening a colleague's work card reads: the unread final replies of all its runs. Calls
 * and errors stay until handled, and a remote office's notices are read-only here.
 */
export const cardReadNotices = <T extends ReadableNotice>(
  notices: readonly T[],
  memberIds: Iterable<string>,
): T[] => {
  const ids = new Set(memberIds);
  return notices.filter(
    (n) =>
      ids.has(n.sessionId) &&
      !n.seenAt &&
      isInboxNotice(n) &&
      isFinalNotice(n) &&
      !isRemoteId(n.id) &&
      !isRemoteId(n.sessionId),
  );
};
export const unreadNoticeCount = (notices: OfficeNotice[]) =>
  notices.filter((n) => !n.seenAt && isInboxNotice(n)).length;
export const noticeLabel = (n: OfficeNotice) =>
  n.kind === 'reply' && !isFinalNotice(n)
    ? m().shared.notice.unclassifiedReply
    : NOTICE_LABELS[n.kind];
export const noticeExposure = (n: OfficeNotice) => {
  const t = m().shared.notice;
  return n.seenAt ? t.read : n.viewedAt ? t.viewed : t.fresh;
};
/** A stored (canonical) notice in `locale`: its own cue text, or placeholders in an excerpt. */
export const localizeNotice = (n: OfficeNotice, locale: Locale = getLocale()): OfficeNotice =>
  n.kind === 'attention'
    ? { ...n, text: messagesFor(locale).shared.notice.attention }
    : locale === CANONICAL
      ? n
      : { ...n, text: localizeText(n.text, locale) };
