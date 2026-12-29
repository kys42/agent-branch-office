import { randomUUID } from 'node:crypto';
import type { SleepFile } from './term-sleep.js';

/** A reply typed in a notification, until it is sent or in its card's chat box. */
export interface ShelvedReply {
  key: string;
  /** The conversation it was typed for. */
  sessionId: string;
  text: string;
  /** When it was typed: it is kept for `SHELF_KEEP_MS` from then. */
  at: number;
  /**
   * How it went is not told yet: `maybe` it was on its way (it may have arrived), or it was
   * surely `not` sent. Kept in the file, so a run that ended first leaves it to the next one.
   */
  tell?: 'maybe' | 'not';
}

/** A window that took a reply and never said it kept it: another may have it after this long. */
export const SHELF_LEASE_MS = 10_000;

/**
 * How long a reply waits for its colleague to come back. Nobody sees it meanwhile, so past
 * this it goes, told about or not: private words do not lie on disk without end.
 */
export const SHELF_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Replies typed in a notification (#575), which has no box to keep them in: written down before
 * anything is tried, and let go only once sent, once a window saved them in the card's chat box,
 * or after `SHELF_KEEP_MS`. One still to be told about goes to no chat box: there it would look
 * like any draft, and be sent a second time.
 */
export class ReplyShelf {
  private replies: ShelvedReply[];
  private handedAt = new Map<string, number>();
  /** Those no notification can tell of: for the chat box all the same, their mark with them. */
  private released = new Set<string>();

  constructor(
    private readonly file: SleepFile,
    now = Date.now(),
  ) {
    const { replies, undated } = read(file, now);
    this.replies = replies;
    // Counted from now on, not anew at each start.
    if (undated) this.save();
    this.expire(now);
  }

  /** Written down before it is tried; `tell`: what the next run says should this one end first. */
  hold(sessionId: string, text: string, tell: 'maybe' | 'not', now = Date.now()): string {
    const key = randomUUID();
    this.replies.push({ key, sessionId, text, at: now, tell });
    this.save();
    return key;
  }

  /** How it went is known, and still to be told: by this run, or else by the next. */
  leave(key: string, tell: 'maybe' | 'not') {
    this.change(key, tell);
  }

  /** Told that it did not go out, or may not have: for its card's chat box. */
  keep(key: string) {
    this.change(key, undefined);
  }

  /** Not told, and no notification can: its card says it, beside the words. */
  release(key: string) {
    this.released.add(key);
  }

  /** Sent, or saved in the chat box. */
  drop(key: string) {
    this.only((r) => r.key !== key);
  }

  /** Lets go of those kept long enough. */
  expire(now = Date.now()) {
    this.only((r) => now - r.at < SHELF_KEEP_MS);
  }

  /** Those not told about: on their way in this run, or left by one that ended. */
  untold(): ShelvedReply[] {
    return this.replies.filter((r) => r.tell && !this.released.has(r.key));
  }

  /** The ones waiting for a chat box that `may` go in it now, and that no window has. */
  due(may: (reply: ShelvedReply) => boolean, now = Date.now()): ShelvedReply[] {
    return this.replies.filter(
      (r) =>
        (!r.tell || this.released.has(r.key)) &&
        now - (this.handedAt.get(r.key) ?? -Infinity) >= SHELF_LEASE_MS &&
        may(r),
    );
  }

  /** Those (`due`), handed to the window asking: no other gets them for a while. */
  hand(may: (reply: ShelvedReply) => boolean, now = Date.now()): ShelvedReply[] {
    const due = this.due(may, now);
    for (const r of due) this.handedAt.set(r.key, now);
    return due;
  }

  private only(stays: (reply: ShelvedReply) => boolean) {
    const left = this.replies.filter(stays);
    if (left.length === this.replies.length) return;
    for (const r of this.replies)
      if (!left.includes(r)) {
        this.handedAt.delete(r.key);
        this.released.delete(r.key);
      }
    this.replies = left;
    this.save();
  }

  private change(key: string, tell: ShelvedReply['tell']) {
    const reply = this.replies.find((r) => r.key === key);
    if (!reply || reply.tell === tell) return;
    if (tell) reply.tell = tell;
    else delete reply.tell;
    this.save();
  }

  private save() {
    try {
      this.file.write(JSON.stringify(this.replies));
    } catch (error) {
      // Still held here, and handed on as usual.
      console.error('Reply shelf:', error);
    }
  }
}

/** `undated`: some had no time they were typed (or one yet to come), and count from `now`. */
function read(file: SleepFile, now: number): { replies: ShelvedReply[]; undated: boolean } {
  let undated = false;
  try {
    const rows: unknown = JSON.parse(file.read() ?? '[]');
    if (!Array.isArray(rows)) return { replies: [], undated };
    const replies = rows.flatMap((r: Partial<ShelvedReply> | null) => {
      if (
        typeof r?.key !== 'string' ||
        typeof r.sessionId !== 'string' ||
        typeof r.text !== 'string'
      )
        return [];
      const dated = typeof r.at === 'number' && r.at <= now;
      if (!dated) undated = true;
      return [
        {
          key: r.key,
          sessionId: r.sessionId,
          text: r.text,
          at: dated ? r.at! : now,
          ...((r.tell === 'maybe' || r.tell === 'not') && { tell: r.tell }),
        },
      ];
    });
    return { replies, undated };
  } catch {
    return { replies: [], undated: false };
  }
}
