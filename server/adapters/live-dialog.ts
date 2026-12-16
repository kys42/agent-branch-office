import type { Session } from '../../src/shared/types.js';
import { summarizeActivity } from '../../src/shared/activity.js';
import { deriveState, runtimeObservation } from '../../src/shared/runtime.js';
import { CANONICAL, canonical } from '../../src/shared/canonical.js';
import { isResultOf } from '../../src/shared/notices.js';
import { hash, PLAN_APPROVAL_TOOL, REQUEST_INPUT_TOOL } from './normalize.js';

/**
 * An open dialog the desktop confirmed for a session (#537): the session's own signals said
 * which call it is for, and its screen shows that very call's dialog (desktop/live-dialogs.ts).
 * Provider-free: whichever agent or terminal told it, the office only learns which call asks.
 */
export interface ConfirmedDialog {
  /** The call whose dialog is open (`OfficeEvent.callId`). */
  callId: string;
  /** Its tool's name, as the signals told it. */
  tool: string;
  /** When it was confirmed open first (ms). */
  at: number;
}

/** What a confirmed dialog changes in a session, so a pass can tell whether it moved. */
export const confirmedSignature = (c: ConfirmedDialog | undefined) =>
  c ? `${c.callId}:${c.at}` : '';

/**
 * The session as calling about `events[target]`: that call a request for input (the attention
 * notice and the request card), the session's state `call` with `reason`. `key` makes the
 * revision change with the wait.
 */
export function callingAbout(
  s: Session,
  target: number,
  reason: string,
  since: number,
  key: string,
  now = Date.now(),
): Session {
  const pending = target >= 0 ? s.events[target] : undefined;
  const events =
    pending && pending.intent !== 'request-input'
      ? s.events.map((e, i) => (i === target ? { ...e, intent: 'request-input' as const } : e))
      : s.events;
  const state = deriveState('call', s.updatedAt, now, false, undefined, undefined, CANONICAL);
  const activity = summarizeActivity(events, 'call', s.updatedAt, CANONICAL);
  return {
    ...s,
    events,
    status: state.status,
    observedStatus: 'call',
    runtime: runtimeObservation('call', Math.max(s.updatedAt, since), reason),
    statusEvidence: state.reason ? 'derived' : 'observed',
    statusReason: state.reason ?? reason,
    activity,
    action: activity.text,
    revision: hash(`${s.revision}:${key}:${since}:${reason}:${pending?.id ?? ''}`),
  };
}

/**
 * A session with a confirmed open dialog is calling about that call, whatever its process
 * record says (busy while a teammate runs): a permission, a question or a plan alike. Null when
 * the transcript has no such call yet, or already has its result (answered: stale).
 */
export function applyConfirmedDialog(
  s: Session,
  c: ConfirmedDialog,
  now = Date.now(),
): Session | null {
  const target = s.events.findLastIndex((e) => e.kind === 'tool' && e.callId === c.callId);
  if (target < 0) return null;
  const call = s.events[target];
  if (s.events.some((e) => isResultOf(e, call))) return null;
  const tool = call.tool ?? c.tool;
  const t = canonical().server.reason;
  const reason = PLAN_APPROVAL_TOOL.test(tool)
    ? t.planApproval
    : REQUEST_INPUT_TOOL.test(tool)
      ? t.liveWaiting
      : t.permissionPrompt;
  return {
    ...callingAbout(s, target, reason, c.at, `confirmed-dialog:${c.callId}`, now),
    openCall: c.callId,
  };
}
