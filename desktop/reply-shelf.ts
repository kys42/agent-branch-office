import { randomUUID } from 'node:crypto';
import type { SleepFile } from './term-sleep.js';

/** A reply typed in a notification, until it is sent or in its card's chat box. */
export interface ShelvedReply {
  key: string;
  /** The conversation it was typed for. */
  sessionId: string;
  text: string;
  /**
   * How it went is not told yet: `maybe` it was on its way (it may have arrived), or it was
   * surely `not` sent. Kept in the file, so a run that ended first leaves it to the next one.
   */
  tell?: 'maybe' | 'not';
}

/** A window that took a reply and never said it kept it: another may have it after this long. */
export const SHELF_LEASE_MS = 10_000;

/**
 * Replies typed in a notification (#575), which has no box to keep them in: written down before
 * anything is tried, and let go only once sent, or once a window saved them in the card's chat
 * box. One still to be told about goes to no chat box: there it would look like any draft, and
 * be sent a second time.
 */
export class ReplyShelf {
  private replies: ShelvedReply[];
  private handedAt = new Map<string, number>();

  constructor(private readonly file: SleepFile) {
    this.replies = read(file);
  }

  /** Written down before it is tried; `tell`: what the next run says should this one end first. */
  hold(sessionId: string, text: string, tell: 'maybe' | 'not'): string {
    const key = randomUUID();
    this.replies.push({ key, sessionId, text, tell });
    this.save();
    return key;
  }

  /** How it went is known, and left to the next run to tell. */
  leave(key: string, tell: 'maybe' | 'not') {
    this.change(key, tell);
  }

  /** Told that it did not go out, or may not have: for its card's chat box. */
  keep(key: string) {
    this.change(key, undefined);
  }

  /** Sent, or saved in the chat box. */
  drop(key: string) {
    this.handedAt.delete(key);
    const left = this.replies.filter((r) => r.key !== key);
    if (left.length === this.replies.length) return;
    this.replies = left;
    this.save();
  }

  /** Those not told about: on their way in this run, or left by one that ended. */
  untold(): ShelvedReply[] {
    return this.replies.filter((r) => r.tell);
  }

  /** The ones waiting for a chat box that `may` go in it now, and that no window has. */
  due(may: (reply: ShelvedReply) => boolean, now = Date.now()): ShelvedReply[] {
    return this.replies.filter(
      (r) => !r.tell && now - (this.handedAt.get(r.key) ?? -Infinity) >= SHELF_LEASE_MS && may(r),
    );
  }

  /** Those (`due`), handed to the window asking: no other gets them for a while. */
  hand(may: (reply: ShelvedReply) => boolean, now = Date.now()): ShelvedReply[] {
    const due = this.due(may, now);
    for (const r of due) this.handedAt.set(r.key, now);
    return due;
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

function read(file: SleepFile): ShelvedReply[] {
  try {
    const rows: unknown = JSON.parse(file.read() ?? '[]');
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r: Partial<ShelvedReply> | null) =>
      typeof r?.key === 'string' && typeof r.sessionId === 'string' && typeof r.text === 'string'
        ? [
            {
              key: r.key,
              sessionId: r.sessionId,
              text: r.text,
              ...((r.tell === 'maybe' || r.tell === 'not') && { tell: r.tell }),
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}
