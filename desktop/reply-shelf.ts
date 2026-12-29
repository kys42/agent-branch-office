import { randomUUID } from 'node:crypto';
import type { SleepFile } from './term-sleep.js';

/** A reply typed in a notification, until it is sent or in its card's chat box. */
export interface ShelvedReply {
  key: string;
  /** The conversation it was typed for. */
  sessionId: string;
  text: string;
}

/** A window that took a reply and never said it kept it: another may have it after this long. */
export const SHELF_LEASE_MS = 10_000;

/**
 * Replies typed in a notification (#575), which has no box to keep them in: written down before
 * anything is tried, and let go only once sent, or once a window saved them in the card's chat
 * box. What an app that quit or crashed meanwhile left goes to the chat box next time, as a
 * card's own text stays there when its send was cut short.
 */
export class ReplyShelf {
  private replies: ShelvedReply[];
  /** Being sent now: not for a chat box (yet). */
  private sending = new Set<string>();
  private handedAt = new Map<string, number>();

  constructor(private readonly file: SleepFile) {
    this.replies = read(file);
  }

  /** Written down before it is sent. */
  hold(sessionId: string, text: string): string {
    const key = randomUUID();
    this.sending.add(key);
    this.replies.push({ key, sessionId, text });
    this.save();
    return key;
  }

  /** It did not go out, or may not have: for its card's chat box. */
  keep(key: string) {
    this.sending.delete(key);
  }

  /** Sent, or saved in the chat box. */
  drop(key: string) {
    this.sending.delete(key);
    this.handedAt.delete(key);
    const left = this.replies.filter((r) => r.key !== key);
    if (left.length === this.replies.length) return;
    this.replies = left;
    this.save();
  }

  /** The ones waiting for a chat box that `may` go in it now, and that no window has. */
  due(may: (reply: ShelvedReply) => boolean, now = Date.now()): ShelvedReply[] {
    return this.replies.filter(
      (r) =>
        !this.sending.has(r.key) &&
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
        ? [{ key: r.key, sessionId: r.sessionId, text: r.text }]
        : [],
    );
  } catch {
    return [];
  }
}
