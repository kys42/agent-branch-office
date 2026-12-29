import { randomUUID } from 'node:crypto';
import { REPLY_MAX } from '../src/shared/bubble-share.js';
import { intlLocale, m } from '../src/shared/i18n/index.js';
import {
  colleagueResolver,
  notifyPreferences,
  type NotifyItem,
} from '../src/shared/notify-plan.js';
import {
  replyCard,
  replyCards,
  replyStop,
  takesKept,
  type OpenCard,
  type ReplyStop,
} from '../src/shared/notify-reply.js';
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
   * with it nothing is asked on screen (an asleep session is woken unattended). `signal`: the
   * app is quitting, and what waits before typing is given up.
   */
  send(
    sessionId: string,
    text: string,
    authorized: () => Promise<void>,
    signal: AbortSignal,
  ): Promise<SendResult>;
  /** Marks the conversation's results read, as a card's send does. */
  read(sessionId: string): Promise<unknown>;
  shelf: ReplyShelf;
  /** A reply waits on the shelf for its card's chat box. */
  kept(): void;
  /**
   * Shows a notification of its own, whatever kinds of news are on: the person just replied.
   * `seen` is told once whether it really showed.
   */
  say(item: NotifyItem, seen: (shown: boolean) => void): void;
}

/** What a reply is stopped for before anything is typed, in words. */
const stopWords = (why: ReplyStop): string =>
  why === 'asking' ? m().desktop.terminal.notReady : m().desktop.notify.replyStop[why];

/** How long quitting waits for a reply on its way: past it, the next run says it is not known. */
export const NOTIFY_REPLY_QUIT_MS = 5000;

/** Replies typed in notifications (#575): sent as the card sends, or kept for the card's box. */
export class NotifyReplies {
  /** On their way in this run, by their shelf keys. */
  private running = new Map<string, Promise<void>>();
  /** Their notification was put up, and has not shown yet. */
  private telling = new Set<string>();
  /** The app is quitting: nothing more is typed, and outcomes are left to the next run to tell. */
  private closing = false;
  /** Gives up what waits before typing (an asleep session being woken, or queued to be). */
  private quit = new AbortController();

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
    // Written down as on its way before anything is tried: a run that ends meanwhile (a send can
    // take many seconds) may have delivered it, and the next one says so.
    const key = this.deps.shelf.hold(sessionId, typed, this.closing ? 'not' : 'maybe');
    if (this.closing) return;
    const run = this.send(key, sessionId, typed);
    this.running.set(key, run);
    try {
      await run;
    } finally {
      this.running.delete(key);
    }
  }

  /**
   * The app is quitting: what is not typed yet is stopped, and one on its way gets a moment to
   * end. The mark in the file covers what takes longer.
   */
  async close(ms = NOTIFY_REPLY_QUIT_MS): Promise<void> {
    this.closing = true;
    this.quit.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(this.running.values()),
      new Promise((done) => (timer = setTimeout(done, ms))),
    ]);
    clearTimeout(timer);
  }

  private async send(key: string, sessionId: string, typed: string): Promise<void> {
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
      const lastLook = async () => {
        const why = stopped();
        const words = why ? stopWords(why) : this.closing && m().desktop.notify.replyStop.closed;
        if (words) throw Object.assign(new TerminalInputError(words), { nothingSent: true });
      };
      const result = await this.deps.send(sessionId, typed, lastLook, this.quit.signal);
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
    // Told once the office is there to say where it is.
    this.deps.shelf.hold(sessionId, typed, 'not');
    this.officeChanged();
  }

  /**
   * The replies `window` may put in their cards' chat boxes now, handed to it. None while screen
   * content is hidden (a chat box shows what it holds), nor one whose colleague is not in the
   * office: both wait on the shelf. `open`: the cards on screen, whose own window takes theirs.
   * `tell`: no notification could say how it went, so the card does.
   */
  handOut(
    window: number,
    open: readonly OpenCard[],
    now = Date.now(),
  ): { key: string; id: string; text: string; tell?: 'maybe' | 'not' }[] {
    if (!this.deps.shelf.due(() => true, now).length) return [];
    const latest = this.deps.snapshot();
    const cardOf = replyCards(latest);
    const cards = open.map((o) => ({ ...o, card: cardOf(o.card) ?? o.card }));
    const placeable = this.placeable(latest, cardOf);
    return this.deps.shelf
      .hand((r) => placeable(r) && takesKept(cards, window, cardOf(r.sessionId)!), now)
      .map(({ key, sessionId, text, tell }) => ({
        key,
        id: cardOf(sessionId)!,
        text,
        ...(tell && { tell }),
      }));
  }

  /**
   * The office changed (each snapshot): what waited for it, for a colleague to come back, for
   * hiding to be turned off, or for a window that took it and never kept it, may go now. The
   * first one also tells of those a run that ended left: on their way, or not told yet.
   */
  officeChanged(now = Date.now()) {
    this.deps.shelf.expire(now);
    const latest = this.deps.snapshot();
    if (!latest || this.closing) return;
    const { closed, interrupted } = m().desktop.notify.replyStop;
    for (const { key, sessionId, tell } of this.deps.shelf.untold())
      if (!this.running.has(key) && !this.telling.has(key))
        this.back(key, sessionId, tell === 'maybe' ? interrupted : closed, {
          maybe: tell === 'maybe',
        });
    this.offer(now);
  }

  /** Tells the windows when something may go in a chat box now. */
  private offer(now = Date.now()) {
    if (this.deps.shelf.due(this.placeable(this.deps.snapshot()), now).length) this.deps.kept();
  }

  private placeable(latest: Snapshot | null, cardOf = replyCards(latest)) {
    return (r: { sessionId: string }) =>
      !!latest && !latest.preferences.privacy && cardOf(r.sessionId) !== null;
  }

  /**
   * Says how it went, and only then lets the words go to their chat box: there they look like
   * any draft. The mark in the file goes once the notification really showed; a run that ends
   * before that leaves it to the next. One that cannot show (turned off for the app, failed)
   * locks nothing away: the words go with the mark, and the card says it.
   *
   * `inside`: the reason comes from the send and may name a job or a folder: left out while
   * screen content is hidden. `maybe`: it may have gone out all the same.
   */
  private back(
    key: string,
    sessionId: string,
    reason: string,
    { inside = false, maybe = false } = {},
  ) {
    this.deps.shelf.leave(key, maybe ? 'maybe' : 'not');
    // Quitting: a notification now would go with the app. The next run tells of it.
    if (this.closing) return;
    const latest = this.deps.snapshot();
    const privacy = !!latest?.preferences.privacy;
    const card = replyCard(latest, sessionId);
    /** Where the words are, said as it is: in the box only when they may go there now. */
    const place = card === null ? 'gone' : privacy ? 'hidden' : 'card';
    const who = latest && card !== null ? colleagueResolver(latest)(sessionId) : undefined;
    const t = m().desktop.notify;
    const item: NotifyItem = {
      key: `reply:${key}`,
      kind: 'error',
      title: (privacy ? who?.provider : who?.name) ?? t.summaryTitle,
      body: [
        `${maybe ? t.replyMaybeSent : t.replyNotSent} ${t.replyKept[place]}`,
        inside && privacy ? '' : reason,
      ]
        .filter(Boolean)
        .join('\n'),
      // None in the office: a click opens the office itself.
      sessionId: card ?? undefined,
      silent: !notifyPreferences(latest?.preferences).sound,
      count: 1,
      finals: 0,
    };
    this.telling.add(key);
    const told = (shown: boolean) => {
      if (!this.telling.delete(key)) return;
      if (shown) this.deps.shelf.keep(key);
      else this.deps.shelf.release(key);
      this.offer();
    };
    try {
      this.deps.say(item, told);
    } catch (error) {
      console.error('Reply notification:', error);
      told(false);
    }
  }
}
