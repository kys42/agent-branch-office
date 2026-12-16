import type { ImageDelivery } from '../src/shared/attachments.js';
import type { ComposerDraftView, SendResult, TerminalTarget } from '../src/shared/types.js';
import { SleepError, type SleptSession } from './term-sleep.js';

/**
 * Sending to an asleep built-in session (#535, docs/development/TERM-HOST.md): a follow-up from
 * a card (or a quick reply) to a conversation whose built-in session sleeps wakes it the usual
 * way (`TermSleeper.wake` → `resumeAsleep`: same folder, same conversation, the launch queue and
 * duplicate check, its own permission flag), waits until its agent takes input (the agent's own
 * adapter says so), then sends through the usual send (its composer checks and confirmation).
 *
 * The flow is pure: every look and action is a dependency, so each branch is tested without a
 * daemon, an agent or a terminal. Nothing is sent blind: when the agent does not get ready in
 * time, nothing is typed and the reason comes back (the card keeps the text).
 */

/** How long a woken agent may take to show its input box (a long conversation loads slowly). */
export const WAKE_SEND_READY_MS = 60_000;
/** Between looks at whether it is ready. */
export const WAKE_SEND_POLL_MS = 1_000;

/**
 * The asleep record of an office conversation (`officeId`), the newest when there are several:
 * what a send to that conversation would wake. Restored ones (#494) count like any other.
 */
export function asleepFor(
  records: readonly SleptSession[],
  officeId: string,
): SleptSession | undefined {
  let found: SleptSession | undefined;
  for (const r of records) if (r.officeId === officeId && (!found || r.at > found.at)) found = r;
  return found;
}

/**
 * Where a card sends to a conversation asleep in the built-in terminal: nowhere live, so the
 * send wakes it first. Taken as sendable (the card's box and quick replies stay open); never a
 * place to jump to, and no screen to preview. `images`: how its agent takes them once awake.
 */
export function asleepTarget(images?: ImageDelivery): TerminalTarget {
  return {
    kind: 'builtin',
    label: '',
    status: 'asleep',
    canSend: true,
    canFocus: false,
    asleep: true,
    ...(images && { images }),
  };
}

/**
 * The agent's box is up and can be typed into (or holds text the send will ask about): the
 * adapter's read of it (`previewTerminalDraft`). Anything it could not read — no verified
 * terminal yet, not taking input, a dialog or menu over it, a pane too short, a send typing —
 * is not ready.
 */
export function composerReady(view: ComposerDraftView): boolean {
  return view.kind === 'empty' || view.kind === 'suggestion' || view.kind === 'draft';
}

/**
 * Why a wake-and-send stopped before typing anything. `hidden`: screen content is hidden (waking
 * is refused then, as everywhere). `off`: the built-in terminal setting is off (it cannot be
 * resumed there). `failed`: the wake was refused or failed (running or open elsewhere, not
 * verified, no saved session…; `message` is its reason). `not-ready`: woken, but its agent did
 * not take input in time. A failure of the send itself is never one of these: it comes as is.
 */
export type WakeSendRefusal = 'hidden' | 'off' | 'failed' | 'not-ready';

export class WakeSendError extends Error {
  constructor(
    readonly code: WakeSendRefusal,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface WakeSendDeps {
  /** Screen content is hidden now (`preferences.privacy`). */
  hidden(): boolean;
  /** The built-in terminal setting is on (`preferences.builtinTerminal`). */
  enabled(): boolean;
  /**
   * Wakes it (`TermSleeper.wake`). Throws `SleepError` `waking` when a wake of it is already
   * under way (the person pressed 깨우기, another send), `gone` when it is no longer asleep (woken
   * or forgotten just now); anything else is a refusal or failure with its reason.
   */
  wake(record: SleptSession): Promise<string | null>;
  /** Its agent takes input now, as its adapter tells. A failed look counts as not yet. */
  ready(): Promise<boolean>;
  /** The usual send, once it is ready. */
  deliver(): Promise<SendResult>;
  wait(ms: number): Promise<void>;
  now?(): number;
  readyMs?: number;
  pollMs?: number;
}

/** What happened, for the message and the tests: `woke` the wake this send started. */
export type WakeSendResult = SendResult & { woke: boolean };

export async function wakeAndSend(
  record: SleptSession,
  deps: WakeSendDeps,
): Promise<WakeSendResult> {
  if (deps.hidden()) throw new WakeSendError('hidden');
  if (!deps.enabled()) throw new WakeSendError('off');
  let woke = true;
  try {
    await deps.wake(record);
  } catch (error) {
    // Being woken already, or awake just now: that wake is waited for like this one.
    if (!(error instanceof SleepError) || (error.code !== 'waking' && error.code !== 'gone'))
      throw new WakeSendError('failed', (error as Error)?.message || String(error));
    woke = false;
  }
  const now = deps.now ?? Date.now;
  const deadline = now() + (deps.readyMs ?? WAKE_SEND_READY_MS);
  for (;;) {
    if (await deps.ready().catch(() => false)) break;
    if (now() >= deadline) throw new WakeSendError('not-ready');
    await deps.wait(deps.pollMs ?? WAKE_SEND_POLL_MS);
  }
  return { ...(await deps.deliver()), woke };
}
