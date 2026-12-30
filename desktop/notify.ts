import type { Notification, NotificationConstructorOptions } from 'electron';
import { m } from '../src/shared/i18n/index.js';
import { confirmShown } from './notice-shown.js';
import { replyNotificationId } from './notify-reply.js';
import type { Snapshot } from '../src/shared/types.js';
import {
  notifyPreferences,
  colleagueResolver,
  flushNotifications,
  notifyReady,
  planNotifications,
  revalidateNotifications,
  throttleNotifications,
  type NotifyContext,
  type NotifyFocus,
  type NotifyItem,
  type NotifyThrottle,
} from '../src/shared/notify-plan.js';
import { mayReply, NOTIFY_REPLY_LOOK_MS } from '../src/shared/notify-reply.js';

/**
 * What a test run (quiet mode) sees instead of real notifications: each one, its click, and its
 * reply field when it has one (`reply` types in it).
 */
export interface RecordedNotification extends NotifyItem {
  click: () => void;
  hasReply: boolean;
  reply?: (text: string) => Promise<void>;
}

/** Electron's notifications, handed in so tests run this file without Electron. */
export interface NotificationSystem {
  isSupported(): boolean;
  create(
    options: NotificationConstructorOptions,
  ): Pick<Notification, 'on' | 'once' | 'show' | 'close'>;
}

/** Replying from a notification (#575), where the system has a reply field. */
export interface NotificationReplies {
  /** Whether a typed follow-up reaches that colleague now, by the check its card uses. */
  takes(sessionId: string): Promise<boolean>;
  /** Sends what was typed, or keeps it in the card's chat box and says so. Never throws. */
  answer(sessionId: string, text: string): Promise<void>;
}

/** News of the app itself (the built-in terminal's daemon, #458), not of a colleague. */
export interface AppNotice {
  /** Says the same thing again replaces nothing: one key is shown once per this long. */
  key: string;
  title: string;
  body: string;
  click?: () => void;
  /**
   * Told once whether it really showed (#536 review 4): its `show` event; `failed`, or none in
   * a while: not. Never told when `app` answers false (not put up at all).
   */
  seen?: (shown: boolean) => void;
}

/** How many notifications keep working (their click, their reply field) at a time. */
export const LIVE_MAX = 20;

/** The same app notice is not shown again within this long. */
const APP_NOTICE_GAP_MS = 10 * 60_000;

/**
 * OS notifications (#229) through Electron's Notification (macOS Notification Center, Windows
 * toasts). It watches every office the main process hands its windows; `notify-plan` decides
 * what is news, this only shows it and opens the colleague on a click.
 */
export class Notifier {
  private seen: Set<string> | null = null;
  private readonly startedAt = Date.now();
  private firstAt: number | null = null;
  private ready = false;
  private latest: Snapshot | null = null;
  private throttle: NotifyThrottle = { shown: [], held: [] };
  private timer: ReturnType<typeof setTimeout> | undefined;
  // Electron drops a notification's click handler once nothing references it.
  // By whether it has a reply field.
  private live = new Map<ReturnType<NotificationSystem['create']>, boolean>();
  private disposed = false;
  private appShown = new Map<string, number>();
  readonly recorded: RecordedNotification[] = [];

  constructor(
    private options: {
      focus: () => NotifyFocus;
      open: (sessionId?: string) => void;
      /** Record instead of showing (quiet test runs never put anything on the screen). */
      record: boolean;
      system: NotificationSystem;
      /** None: no notification gets a reply field (not a system with one). */
      replies?: NotificationReplies;
    },
  ) {}

  private context(snapshot: Snapshot, now: number): NotifyContext {
    return {
      notices: snapshot.notices ?? [],
      prefs: snapshot.preferences,
      colleague: colleagueResolver(snapshot, now),
      focus: this.options.focus(),
      now,
    };
  }

  observe(snapshot: Snapshot) {
    const now = Date.now();
    this.latest = snapshot;
    this.firstAt ??= now;
    // The first snapshot always only primes; after that, startup keeps priming until
    // `notifyReady` (the backlog never bursts out when the app opens).
    this.ready ||= this.seen !== null && notifyReady(snapshot, this.startedAt, this.firstAt, now);
    const { seen, items } = planNotifications({
      ...this.context(snapshot, now),
      seen: this.ready ? this.seen : null,
    });
    this.seen = seen;
    if (!items.length) return;
    const next = throttleNotifications(this.throttle, items, now);
    this.throttle = next.state;
    next.show.forEach((item) => void this.present(item));
    if (next.flushAt !== undefined && !this.timer)
      this.timer = setTimeout(() => this.flush(), next.flushAt - now);
  }

  private flush() {
    this.timer = undefined;
    const now = Date.now();
    const latest = this.latest;
    // What waited is checked again against the office and settings now.
    const next = flushNotifications(this.throttle, now, (items) =>
      latest ? revalidateNotifications(items, this.context(latest, now)) : [],
    );
    this.throttle = next.state;
    next.show.forEach((item) => void this.present(item));
  }

  /**
   * Shows news, with a reply field when its colleague can be sent to now. Only what may have one
   * waits for that look, and never long: no answer in time shows it without.
   */
  private async present(item: NotifyItem) {
    const { replies } = this.options;
    if (!replies || !this.latest || !mayReply(item, this.latest)) return this.show(item);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const takes = await Promise.race([
      replies.takes(item.sessionId!).catch(() => false),
      new Promise<false>((done) => {
        timer = setTimeout(() => done(false), NOTIFY_REPLY_LOOK_MS);
      }),
    ]);
    clearTimeout(timer);
    if (this.disposed) return;
    // Read, hidden or turned off during the look: as for one held back.
    const latest = this.latest;
    const [now] = revalidateNotifications([item], this.context(latest, Date.now()));
    if (now) this.show(now, { canReply: takes && mayReply(now, latest) });
  }

  /**
   * The app's own word on something the person just did: shown whatever news is turned on.
   * `seen`: told once whether it really showed (`confirmShown`).
   */
  say(item: NotifyItem, seen: (shown: boolean) => void) {
    this.show(item, { seen });
  }

  /**
   * An app notice: shown like an error (Settings › 알림과 읽음 › calls and errors), at most once per
   * key in a while. It carries no screen content: callers say what happened, never what a
   * terminal showed. Answers whether it was shown (off in Settings, said a moment ago, or no
   * notifications on this system: not).
   */
  app(notice: AppNotice): boolean {
    if (!notifyPreferences(this.latest?.preferences).calls) return false;
    if (!this.options.record && !this.options.system.isSupported()) return false;
    const now = Date.now();
    const last = this.appShown.get(notice.key);
    if (last !== undefined && now - last < APP_NOTICE_GAP_MS) return false;
    this.appShown.set(notice.key, now);
    this.show(
      {
        key: `app:${notice.key}`,
        kind: 'error',
        title: notice.title,
        body: notice.body,
        silent: !notifyPreferences(this.latest?.preferences).sound,
        count: 1,
        finals: 0,
      },
      { onClick: notice.click, seen: notice.seen },
    );
    return true;
  }

  private show(
    item: NotifyItem,
    {
      onClick,
      seen,
      canReply = false,
    }: { onClick?: () => void; seen?: (shown: boolean) => void; canReply?: boolean } = {},
  ) {
    const click = onClick ?? (() => this.options.open(item.sessionId));
    let answered = false;
    /** What is typed in it goes once, whatever the system tells twice. */
    const reply = async (text: string) => {
      if (answered) return;
      answered = true;
      await this.options.replies!.answer(item.sessionId!, text);
    };
    if (this.options.record) {
      this.recorded.push({ ...item, click, hasReply: canReply, ...(canReply && { reply }) });
      // Recorded (quiet test runs): taken as shown.
      seen?.(true);
      return;
    }
    if (!this.options.system.isSupported()) {
      seen?.(false);
      return;
    }
    const n = this.options.system.create({
      title: item.title,
      body: item.body,
      silent: item.silent,
      ...(canReply && {
        id: replyNotificationId(item.sessionId!),
        hasReply: true,
        // The same words for everyone: macOS keeps a category per placeholder for good.
        replyPlaceholder: m().desktop.notify.replyPlaceholder,
      }),
    });
    // Before `show()`: its events may come right away.
    if (seen) confirmShown(n, seen);
    const done = () => this.live.delete(n);
    n.on('click', () => {
      done();
      click();
    });
    n.on('close', done);
    n.on('failed', done);
    if (canReply)
      n.on('reply', (details) => {
        done();
        void reply(details.reply);
      });
    this.live.set(n, canReply);
    // Never hold on to more than the last few. One let go is taken off the screen once it is
    // collected (Electron), whenever that is: with a reply field, words typed in it until then
    // would reach nothing, so it is taken down now.
    for (const [old, field] of this.live) {
      if (this.live.size <= LIVE_MAX) break;
      this.live.delete(old);
      if (field) old.close();
    }
    n.show();
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.disposed = true;
    // Once the app is gone nothing hears a reply: no field is left to type one in.
    for (const [n, canReply] of this.live) if (canReply) n.close();
    this.live.clear();
  }
}
