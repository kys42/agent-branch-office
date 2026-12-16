import type { ImageDelivery } from '../src/shared/attachments.js';
import type { ComposerDraftView, SendResult, TerminalTarget } from '../src/shared/types.js';
import { LaunchWithdrawnError } from './launch/attention.js';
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
/**
 * The whole wake-and-send of a send from another device (the mobile page, unattended): its
 * request is given up after 60 s, so the wake and the wait end well before that (45 s).
 */
export const WAKE_SEND_UNATTENDED_MS = 45_000;
/** Between looks at whether it is ready. */
export const WAKE_SEND_POLL_MS = 1_000;
/**
 * How long a conversation counts as "being woken" after its wake started a session (#535): a
 * send meanwhile (its session not seen live yet) waits for that one, and its card keeps the
 * asleep target instead of showing nowhere to send.
 */
export const WOKEN_HOLD_MS = WAKE_SEND_READY_MS;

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
 * Why a wake-and-send stopped before typing anything (nothing typed in every case). `hidden`:
 * screen content is hidden (waking is refused then, as everywhere). `off`: the built-in terminal
 * setting is off (it cannot be resumed there). `gone`: it is no longer asleep nor being woken
 * (its row was forgotten, or another wake of it failed). `cancelled`: the send was given up (the
 * other device's request ended). `failed`: the wake was refused or failed (running or open
 * elsewhere, not verified, no saved session…; `message` is its reason). `not-ready`: woken, but
 * its agent did not take input in time. A failure of the send itself is never one of these: it
 * comes as is.
 *
 * `withdrawn`: the wake itself was called off before its session started (`stillWanted` false
 * while it waited in the launch queue or the daemon's check): nothing was started, `code` says why.
 */
export type WakeSendRefusal = 'hidden' | 'off' | 'gone' | 'cancelled' | 'failed' | 'not-ready';

export class WakeSendError extends Error {
  /** Nothing was typed: a send from another device reads it as `blocked`. */
  readonly nothingSent = true;
  constructor(
    readonly code: WakeSendRefusal,
    message?: string,
    readonly withdrawn = false,
  ) {
    super(message ?? code);
  }
}

export interface WakeSendDeps {
  /** Screen content is hidden now (`preferences.privacy`). */
  hidden(): boolean;
  /** The built-in terminal setting is on (`preferences.builtinTerminal`). */
  enabled(): boolean;
  /** The send was given up (a request from another device ended): nothing more is done. */
  cancelled?(): boolean;
  /** This record is still listed asleep (not forgotten, not woken by someone else). */
  stillAsleep(record: SleptSession): boolean;
  /**
   * Its conversation is asleep or being woken now, or was woken a moment ago
   * (`TermSleeper.coming`): a session for it is on its way.
   */
  coming(): boolean;
  /**
   * Wakes it (`TermSleeper.wake`), with `stillWanted` looked at again right before its session
   * starts (false: nothing starts, `LaunchWithdrawnError`). Throws `SleepError` `waking` when a
   * wake of it is already under way (the person pressed 깨우기, another send), `gone` when it is
   * no longer asleep (woken or forgotten just now); anything else is a refusal or failure with
   * its reason.
   */
  wake(record: SleptSession, stillWanted: () => boolean): Promise<string | null>;
  /**
   * The wake of its conversation under way now (`TermSleeper.wakingFor`), started by another
   * send or by 깨우기: this send waits on it, and ends with its failure (#536 review 6). Tracked
   * apart from the asleep record (which goes once the session started).
   */
  waking?(): Promise<unknown> | undefined;
  /**
   * The transport's own check of what goes (`cleanInput`: its length, nothing left once cleaned
   * up, images alone allowed), run before anything is woken: a send that could never go wakes
   * nothing (#536 review 7). Throws its reason; the error then carries `nothingSent`.
   */
  validate?(): void;
  /**
   * Calls `fn` after `ms` (cancelled once the wait it bounds is over). The watch that ends a
   * wait on another wake, or on readiness, at this send's deadline or once it is given up.
   * Default: a timer.
   */
  tick?(ms: number, fn: () => void): { cancel(): void };
  /** Its agent takes input now, as its adapter tells. A failed look counts as not yet. */
  ready(): Promise<boolean>;
  /**
   * The usual send, once it is ready. `guard` throws (`WakeSendError`) once this wake-and-send
   * may no longer type (past its deadline, screen content hidden, the built-in terminal off, the
   * request given up): looked at after the send's own lookups and by its transport right before
   * typing and before Enter.
   */
  deliver(guard: () => void, left: () => number): Promise<SendResult>;
  wait(ms: number): Promise<void>;
  now?(): number;
  /** How long its agent may take to take input once woken (`WAKE_SEND_READY_MS`). */
  readyMs?: number;
  /** The whole of it, wake included (unattended: `WAKE_SEND_UNATTENDED_MS`); none by default. */
  totalMs?: number;
  pollMs?: number;
}

/**
 * Wakes `record` (or, with none, waits for the wake of it already under way) and sends once its
 * agent takes input. Each step looks again: hidden, off and a given-up send stop it before
 * anything is typed, and so does the deadline, looked at before each look, after each (a look
 * can take seconds) and right before the send.
 */
export async function wakeAndSend(
  record: SleptSession | null,
  deps: WakeSendDeps,
): Promise<SendResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const cancelled = () => deps.cancelled?.() === true;
  /** Why it may not go on now, or null. */
  const stop = (): WakeSendRefusal | null =>
    deps.hidden() ? 'hidden' : !deps.enabled() ? 'off' : cancelled() ? 'cancelled' : null;
  const first = stop();
  if (first) throw new WakeSendError(first);
  try {
    deps.validate?.();
  } catch (error) {
    throw Object.assign(error as Error, { nothingSent: true });
  }
  // The whole of it (unattended): fixed before the wake, so a wake still queued past it starts
  // nothing (its request is over by then).
  const endsBy = deps.totalMs === undefined ? Infinity : started + deps.totalMs;
  let woke = false;
  const pollMs = deps.pollMs ?? WAKE_SEND_POLL_MS;
  /**
   * Waits for `work`, but only as long as this send may (#536 review 7): past `by`, or given
   * up (the request ended, screen content hidden, the built-in terminal off), the wait ends with
   * that reason. The work itself goes on (another send's wake is never called off).
   */
  const bounded = async <T>(work: Promise<T>, by: number): Promise<T> => {
    let over = false;
    let timer: { cancel(): void } | undefined;
    const watch = new Promise<never>((_ok, no) => {
      const look = () => {
        if (over) return;
        const why = stop();
        if (why) return no(new WakeSendError(why));
        if (now() >= by) return no(new WakeSendError('not-ready'));
        timer = (deps.tick ?? tickAfter)(pollMs, look);
      };
      look();
    });
    try {
      return await Promise.race([work, watch]);
    } finally {
      over = true;
      timer?.cancel();
    }
  };
  /** A wake that did not start its session, said as this send's refusal. */
  const failed = (error: unknown) =>
    error instanceof LaunchWithdrawnError
      ? new WakeSendError(stop() ?? (now() >= endsBy ? 'not-ready' : 'gone'), undefined, true)
      : new WakeSendError('failed', (error as Error)?.message || String(error));
  /** Another wake of it under way: waited for, its failure this send's too. */
  const join = async () => {
    const other = deps.waking?.();
    if (!other) return;
    try {
      await bounded(
        other.catch((error: unknown) => {
          throw failed(error);
        }),
        endsBy,
      );
    } catch (error) {
      if (error instanceof WakeSendError) throw error;
      throw failed(error);
    }
    woke = true;
  };
  /**
   * Set once this send stops waiting for its own wake (past its deadline, or given up): that
   * wake, still queued (a launch held behind a confirmation), then starts nothing (#536 review 8).
   */
  let gaveUp = false;
  if (record)
    try {
      await bounded(
        deps.wake(
          record,
          () => !gaveUp && stop() === null && now() < endsBy && deps.stillAsleep(record),
        ),
        endsBy,
      ).catch((error: unknown) => {
        if (error instanceof WakeSendError) gaveUp = true;
        throw error;
      });
      woke = true;
    } catch (error) {
      if (error instanceof WakeSendError) throw error;
      // Being woken already (that wake is shared), or awake just now (waited for below).
      if (error instanceof SleepError && error.code === 'waking') await join();
      else if (!(error instanceof SleepError && error.code === 'gone')) throw failed(error);
    }
  else await join();
  const deadline = Math.min(now() + (deps.readyMs ?? WAKE_SEND_READY_MS), endsBy);
  const check = () => {
    const why = stop();
    if (why) throw new WakeSendError(why);
    if (now() >= deadline) throw new WakeSendError('not-ready');
  };
  for (;;) {
    check();
    const ready = await bounded(
      deps.ready().catch(() => false),
      deadline,
    );
    check();
    if (ready) break;
    // Not woken by this send, and nothing is on its way any more: no use waiting it out.
    if (!woke && !deps.coming()) throw new WakeSendError('gone');
    await deps.wait(pollMs);
  }
  // The time it has left, to its transport's own waits (#536 review 10): one that cannot
  // dispatch in it refuses (guard: nothing sent); one dispatched and not answered in it is not
  // known (uncertain). Attended: no end.
  return deps.deliver(check, () => endsBy - now());
}

/** A timer that never keeps the app running by itself. */
function tickAfter(ms: number, fn: () => void) {
  const handle = setTimeout(fn, ms);
  handle.unref?.();
  return { cancel: () => clearTimeout(handle) };
}

/**
 * The last word before anything is typed, and again before Enter (a send's `beforeSend`): the
 * other device's authority still holds (`authorized`), and its request is still open (`signal`:
 * a page that gave up, or a link that dropped, gets nothing typed after it). Refused before
 * typing, nothing was sent: the error carries `nothingSent` (the receipt says `blocked`).
 */
export function sendGate(
  authorized: (() => Promise<void>) | undefined,
  signal: AbortSignal | undefined,
  refusal: () => Error,
): () => Promise<void> {
  return async () => {
    await authorized?.();
    if (signal?.aborted) throw Object.assign(refusal(), { nothingSent: true });
  };
}

/**
 * A transport's last word when it has a slow look of its own (Codex: is sending on at all): that
 * look first, then `lastWord` (the request, the wake's guard), so nothing that changed while it
 * looked gets through (#536 review 4).
 */
export function afterLooking(
  look: () => Promise<boolean>,
  refused: () => Error,
  lastWord: () => Promise<void>,
): () => Promise<void> {
  return async () => {
    if (!(await look())) throw refused();
    await lastWord();
  };
}

/**
 * A send that goes through another process (the federation's `remote-send`): its last word
 * (`lastWord`, e.g. `sendGate`) is called by that process right before it dispatches. A refusal
 * there comes back as that process's own error, its `nothingSent` lost on the way: the refusal
 * itself is what this answers with, so a request given up still reads as nothing sent
 * (#536 review 9).
 */
export async function throughLastWord<T>(
  lastWord: () => Promise<void>,
  dispatch: (lastWord: () => Promise<void>) => Promise<T>,
): Promise<T> {
  let refused: unknown = null;
  try {
    return await dispatch(async () => {
      try {
        await lastWord();
      } catch (error) {
        refused = error;
        throw error;
      }
    });
  } catch (error) {
    throw refused ?? error;
  }
}

/**
 * Where a send goes, in order (#535): where it runs now (its terminal or its agent's queue),
 * else, with nowhere live, its asleep built-in session (woken first), or one being woken a moment
 * ago (waited for). A live one just woken (`settling`) is waited for too: its process shows
 * before its input box is ready (#536 review 9); the wait never starts another session.
 * `asleep` and `coming` are asked only when nothing is live.
 */
export type SendRoute = 'live' | 'wake' | 'wait' | 'none';

export function sendRoute(look: {
  live: boolean;
  /** Waking is possible now (the built-in terminal on, screen content shown). */
  canWake: boolean;
  asleep: () => boolean;
  coming: () => boolean;
  /**
   * Live, but woken a moment ago or being woken (`coming`, while waking is possible): its agent
   * may not take input yet. Asked only when live, and only for a send that may wake.
   */
  settling?: () => boolean;
}): SendRoute {
  if (look.live) return look.canWake && look.settling?.() ? 'wait' : 'live';
  if (!look.canWake) return 'none';
  if (look.asleep()) return 'wake';
  return look.coming() ? 'wait' : 'none';
}

/**
 * The card's target with no terminal of its own found (#535), in order: its Orca tab (a place to
 * jump to, `Orca로 이동`), else nowhere at all and asleep (or being woken) in the built-in terminal
 * while waking is possible: the asleep target. Null: nowhere.
 */
export function fallbackTarget<T>(look: {
  tab: T | null;
  canWake: boolean;
  asleep: () => boolean;
  asleepTarget: () => TerminalTarget;
}): T | TerminalTarget | null {
  if (look.tab) return look.tab;
  return look.canWake && look.asleep() ? look.asleepTarget() : null;
}
