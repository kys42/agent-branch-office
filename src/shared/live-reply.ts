import type { OfficeEvent, Provider } from './types';

/**
 * A reply an agent is writing now, told by the session itself before its record has it. Only for
 * the eye: it is never stored, searched, counted or sent on, and the record stays the truth. The
 * desktop collects them (desktop/live-replies.ts); a conversation draws what `reconcileLive`
 * leaves.
 */
export interface LiveReply {
  /** The message as its agent's display names it. Not an id of the record: nothing links them. */
  id: string;
  /** What is known so far from its start without a hole, redacted and cut as the record's is. */
  text: string;
  /**
   * `writing`; `done`: its end was told; `dropped`: it stopped without one (a newer message
   * started, or nothing came for long). A dropped one is never drawn, but still takes its own
   * message of the record, so a later one does not.
   */
  state: 'writing' | 'done' | 'dropped';
  /** Its end was told, also once it is `dropped`. */
  finished?: boolean;
  /** Part of it was lost: `text` is only its beginning. */
  partial?: boolean;
  /** When its first and its last part came (ms, this computer's clock, as the record's times). */
  startedAt: number;
  updatedAt: number;
}

/** A live reply (or the rest of one) as the conversation draws it, after everything recorded. */
export interface LiveBubble {
  /** Stays the same for the message of the record that takes its place (`keys`). */
  key: string;
  text: string;
  at: number;
}

export interface Reconciled {
  bubbles: LiveBubble[];
  /** By the record's event id: the key its live bubble had, so the same bubble goes on. */
  keys: Map<string, string>;
}

/** The record cuts a message here (`redact`), so the live text is cut there too. */
export const LIVE_TEXT_MAX = 6000;
/** The record's time of a message may be this much before its first part was read. */
const EARLY_MS = 2000;
/** How far the record's time of a message and its last part may lie apart. */
const NEAR_MS = 1000;
/** The record's time of a message may be this much after the next one's first part was read. */
const OVERLAP_MS = 1000;

/** A folder, or a conversation, whose projects are asked for (`OfficeService.projectsAt`). */
export interface LivePlace {
  provider: Provider;
  cwd?: string;
  nativeId?: string;
}
/** Its projects; a collected conversation's last folder, when that was recorded, and its files. */
export interface LiveLocation {
  projects: string[];
  cwd?: string;
  at?: number;
  records?: string[];
}

/** Without white space: how lines were joined or trimmed is no difference. */
const squash = (text: string) => text.replace(/\s+/g, '');
/** `text` after its first `n` characters that are not white space. */
function after(text: string, n: number): string {
  let i = 0;
  for (; i < text.length && n > 0; i++) if (!/\s/.test(text[i])) n--;
  return text.slice(i).replace(/^\s+/, '');
}
/** Both cut at the limit (placeholders may differ in length, so the very end may too). */
const sameCut = (a: string, b: string, cut: boolean) => {
  if (!cut) return false;
  const n = Math.min(a.length, b.length) - 200;
  return n > 0 && a.slice(0, n) === b.slice(0, n);
};

/** Both have words, and one begins as the other does. */
const alike = (a: string, b: string) => {
  const [x, y] = [squash(a), squash(b)];
  return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
};

const NONE: Reconciled = { bubbles: [], keys: new Map() };

/**
 * What of `live` (one conversation's, oldest first) the record's `events` do not show yet. The two
 * share no id, so they are matched by order, time and text, each event taken by one live reply
 * only, of its own time and turn: identical short messages stay two. One live reply may be several
 * events (a message the record splits), and an event may hold more than was read live (the record
 * came first).
 *
 * Where the text cannot tell (the record keeps it otherwise), the record wins: a finished reply
 * goes once the record has a message of its time or anything after it, an unfinished one once the
 * record says the turn was stopped or the person spoke again.
 */
export function reconcileLive(
  live: readonly LiveReply[] | undefined,
  events: readonly OfficeEvent[],
): Reconciled {
  if (!live?.length) return NONE;
  const since = live[0].startedAt - EARLY_MS;
  // Another agent's message comes whenever it comes: it is no request, no reply, and says nothing
  // of how far this one's record is.
  const recent = events.filter((e) => e.at >= since && e.kind !== 'agent');
  const said = recent.filter((e) => e.kind === 'assistant' && !e.excerpt);
  const keys = new Map<string, string>();
  const bubbles: LiveBubble[] = [];
  for (const [i, reply] of live.entries()) {
    // Where its turn ended for the record: stopped, or the person spoke again. From its start, not
    // its last part: one that comes late never brings it back.
    const stop = recent.find(
      (e) => (e.kind === 'user' || e.lifecycle === 'aborted') && e.at > reply.startedAt,
    )?.at;
    // Its message of the record lies before that, and before the next live one began: a finished
    // one's also a little after, as the two clocks are not one (in order, so it takes its own
    // before the next one looks). And after the request it answers.
    const next = live[i + 1];
    const finished = reply.state === 'done' || !!reply.finished;
    const until = Math.min(
      stop ?? Infinity,
      next ? next.startedAt + (finished ? OVERLAP_MS : 0) : Infinity,
    );
    const from = recent.reduce(
      (at, e) =>
        (e.kind === 'user' || e.lifecycle === 'aborted') && e.at <= reply.startedAt
          ? Math.max(at, e.at)
          : at,
      reply.startedAt - EARLY_MS,
    );
    let rest = reply.text;
    // In words, and of a time, that may be a later one's: this one's only when they are exactly
    // its own.
    const later = (e: OfficeEvent) =>
      squash(e.text) !== squash(rest) &&
      live.slice(i + 1).some((r) => e.at >= r.startedAt - EARLY_MS && alike(r.text, e.text));
    const mayBe = (e: OfficeEvent) => !keys.has(e.id) && e.at >= from && e.at <= until && !later(e);
    let part = 0;
    const key = () => `live:${reply.id}${part ? `:${part}` : ''}`;
    const take = (e: OfficeEvent) => {
      keys.set(e.id, key());
      part++;
    };
    for (const e of said) {
      if (!mayBe(e)) continue;
      const mine = squash(rest);
      if (!mine) break;
      const theirs = squash(e.text);
      if (!theirs) continue;
      if (mine.startsWith(theirs)) {
        take(e);
        rest = after(rest, theirs.length);
        continue;
      }
      if (
        // Not all of it was read yet (or ever): the record is ahead.
        ((!finished || reply.partial) && theirs.startsWith(mine)) ||
        sameCut(mine, theirs, e.text.length >= LIVE_TEXT_MAX - 200)
      ) {
        take(e);
        rest = '';
        break;
      }
    }
    // Past its end in the record: what was not found there is not coming.
    if (reply.state === 'dropped' || stop !== undefined || !rest.trim()) continue;
    if (reply.state === 'done') {
      const near = said.find(
        (e) => mayBe(e) && e.at >= reply.startedAt && e.at >= reply.updatedAt - NEAR_MS,
      );
      if (near) take(near);
      if (near || recent.some((e) => e.at > reply.updatedAt + NEAR_MS)) continue;
    }
    bubbles.push({ key: key(), text: rest, at: reply.startedAt });
  }
  return { bubbles, keys };
}

/**
 * Which key each message of the record is drawn with, by its id: `owned` from before, brought up
 * to date with this `match`. A match is provisional while its reply is live (more of its text may
 * show it was another's), and stays as it was once the reply is gone. Only keys that were drawn
 * (`drawn`) are handed over, and each has one owner.
 */
export function ownKeys(
  owned: ReadonlyMap<string, string>,
  live: readonly LiveReply[] | undefined,
  match: Reconciled,
  drawn: ReadonlySet<string>,
): Map<string, string> {
  const provisional = (key: string) =>
    !!live?.some(({ id }) => key === `live:${id}` || key.startsWith(`live:${id}:`));
  const next = new Map([...owned].filter(([, key]) => !provisional(key)));
  for (const [id, key] of match.keys) if (drawn.has(key) && !next.has(id)) next.set(id, key);
  return next;
}
