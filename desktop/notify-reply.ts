import { randomUUID } from 'node:crypto';
import { REPLY_MAX } from '../src/shared/bubble-share.js';
import { intlLocale, m } from '../src/shared/i18n/index.js';
import {
  colleagueResolver,
  notifyPreferences,
  type NotifyItem,
} from '../src/shared/notify-plan.js';
import { replyCard, replyStop, type ReplyStop } from '../src/shared/notify-reply.js';
import type { SendResult, Snapshot, TerminalTarget } from '../src/shared/types.js';
import type { ReplyShelf } from './reply-shelf.js';
import { TerminalInputError } from './terminals.js';

/**
 * Notifications with a reply field are named (Electron's `id`) so one left over from a run that
 * crashed can be told apart and taken down: nothing would hear a reply typed in it.
 */
const NAMED = 'reply:';
export const replyNotificationId = (sessionId: string) => `${NAMED}${randomUUID()}:${sessionId}`;
export const isReplyNotification = (id: string) => id.startsWith(NAMED);

/**
 * The reply that started the app: typed in a notification a crashed run left (macOS opens the
 * app for it, and hands it over only in the `ready` event's launch info).
 */
export function replyAtLaunch(info: unknown): { sessionId: string; text: string } | null {
  const { identifier, userText } = (info ?? {}) as { identifier?: unknown; userText?: unknown };
  if (typeof identifier !== 'string' || typeof userText !== 'string') return null;
  const sessionId = /^reply:[0-9a-f-]{36}:(.+)$/s.exec(identifier)?.[1];
  return sessionId ? { sessionId, text: userText } : null;
}

export interface NotifyReplyDeps {
  snapshot(): Snapshot | null;
  /** The Mac's screen is locked now. */
  locked(): boolean;
  /** 'Send to terminal' is on. */
  sendEnabled(): Promise<boolean>;
  /** Where a send would go, as the card asks (`sendTargets`). */
  target(sessionId: string): Promise<TerminalTarget | null>;
  /**
   * The card's own send. `authorized` is looked at again right before typing and before Enter;
   * with it nothing is asked on screen (an asleep session is woken unattended).
   */
  send(sessionId: string, text: string, authorized: () => Promise<void>): Promise<SendResult>;
  /** Marks the conversation's results read, as a card's send does. */
  read(sessionId: string): Promise<unknown>;
  shelf: ReplyShelf;
  /** A reply waits on the shelf for its card's chat box. */
  kept(): void;
  /** Shows a notification of its own, whatever kinds of news are on: the person just replied. */
  say(item: NotifyItem): void;
}

/** What a reply is stopped for before anything is typed, in words. */
const stopWords = (why: ReplyStop): string =>
  why === 'asking' ? m().desktop.terminal.notReady : m().desktop.notify.replyStop[why];

/** Replies typed in notifications (#575): sent as the card sends, or kept in the card's box. */
export class NotifyReplies {
  constructor(private readonly deps: NotifyReplyDeps) {}

  /** Whether a typed follow-up reaches this colleague now: what the card's send goes by. */
  async takes(sessionId: string): Promise<boolean> {
    if (!(await this.deps.sendEnabled())) return false;
    return (await this.deps.target(sessionId))?.canSend === true;
  }

  /**
   * Sends one reply, once. Quiet when it went; else a notification says that it did not go (or
   * may not have) and why, and the words wait in the card's chat box. Never throws.
   */
  async answer(sessionId: string, typed: string): Promise<void> {
    if (!typed.trim()) return;
    const key = this.deps.shelf.hold(sessionId, typed);
    const stopped = () => {
      const latest = this.deps.snapshot();
      const session = latest?.sessions.find((s) => s.id === sessionId);
      return replyStop(session, latest?.preferences, this.deps.locked());
    };
    const first = stopped();
    if (first) return this.back(key, sessionId, stopWords(first));
    if (typed.trim().length > REPLY_MAX)
      return this.back(
        key,
        sessionId,
        m().desktop.terminal.tooLong(REPLY_MAX.toLocaleString(intlLocale())),
      );
    try {
      const result = await this.deps.send(sessionId, typed, async () => {
        const why = stopped();
        if (why) throw Object.assign(new TerminalInputError(stopWords(why)), { nothingSent: true });
      });
      // The agent's own box holds text: only the card can ask what to do with it.
      if (result.status !== 'sent')
        return this.back(key, sessionId, m().desktop.terminal.draft, { inside: true });
    } catch (error) {
      return this.back(key, sessionId, (error as Error).message, {
        inside: true,
        maybe: (error as { maybeSent?: unknown }).maybeSent === true,
      });
    }
    this.deps.shelf.drop(key);
    await this.deps.read(sessionId).catch(() => undefined);
  }

  /** A reply typed while the app was not running: never sent late, on its own. */
  missed(sessionId: string, typed: string) {
    if (!typed.trim()) return;
    this.back(
      this.deps.shelf.hold(sessionId, typed),
      sessionId,
      m().desktop.notify.replyStop.closed,
    );
  }

  /**
   * `inside`: the reason comes from the send and may name a job or a folder: left out while
   * screen content is hidden. `maybe`: it may have gone out all the same.
   */
  private back(
    key: string,
    sessionId: string,
    reason: string,
    { inside = false, maybe = false } = {},
  ) {
    this.deps.shelf.keep(key);
    this.deps.kept();
    const latest = this.deps.snapshot();
    const privacy = !!latest?.preferences.privacy;
    const who = latest ? colleagueResolver(latest)(sessionId) : undefined;
    const t = m().desktop.notify;
    this.deps.say({
      key: `reply:${key}`,
      kind: 'error',
      title: (privacy ? who?.provider : who?.name) ?? t.summaryTitle,
      body: [maybe ? t.replyMaybeSent : t.replyNotSent, inside && privacy ? '' : reason]
        .filter(Boolean)
        .join('\n'),
      sessionId: replyCard(latest, sessionId),
      silent: !notifyPreferences(latest?.preferences).sound,
      count: 1,
      finals: 0,
    });
  }
}
