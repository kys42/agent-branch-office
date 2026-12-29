import { Notification } from 'electron';
import { confirmShown } from './notice-shown.js';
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

/** What a test run (quiet mode) sees instead of real notifications: each one and its click. */
export interface RecordedNotification extends NotifyItem {
  click: () => void;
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
  private live = new Set<Notification>();
  private appShown = new Map<string, number>();
  readonly recorded: RecordedNotification[] = [];

  constructor(
    private options: {
      focus: () => NotifyFocus;
      open: (sessionId?: string) => void;
      /** Record instead of showing (quiet test runs never put anything on the screen). */
      record: boolean;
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
    next.show.forEach((item) => this.show(item));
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
    next.show.forEach((item) => this.show(item));
  }

  /**
   * An app notice: shown like an error (Settings › 알림과 읽음 › calls and errors), at most once per
   * key in a while. It carries no screen content: callers say what happened, never what a
   * terminal showed. Answers whether it was shown (off in Settings, said a moment ago, or no
   * notifications on this system: not).
   */
  app(notice: AppNotice): boolean {
    if (!notifyPreferences(this.latest?.preferences).calls) return false;
    if (!this.options.record && !Notification.isSupported()) return false;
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
      notice.click,
      notice.seen,
    );
    return true;
  }

  private show(item: NotifyItem, onClick?: () => void, seen?: (shown: boolean) => void) {
    const click = onClick ?? (() => this.options.open(item.sessionId));
    if (this.options.record) {
      this.recorded.push({ ...item, click });
      // Recorded (quiet test runs): taken as shown.
      seen?.(true);
      return;
    }
    if (!Notification.isSupported()) {
      seen?.(false);
      return;
    }
    const n = new Notification({ title: item.title, body: item.body, silent: item.silent });
    // Before `show()`: its events may come right away.
    if (seen) confirmShown(n, seen);
    const done = () => this.live.delete(n);
    n.on('click', () => {
      done();
      click();
    });
    n.on('close', done);
    n.on('failed', done);
    this.live.add(n);
    // Never hold on to more than the last few.
    for (const old of this.live) {
      if (this.live.size <= 20) break;
      this.live.delete(old);
    }
    n.show();
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.live.clear();
  }
}
