import type { ConversationGroup } from './conversation';
import { messageShown } from './conversation';
import { prependPage, type LoadedConversation } from './conversation-pages';
import type { KeyPress } from './quick-switch';
import { phraseRanges } from './search-match';
import type { DetailPage, SessionDetail } from './types';

/**
 * Finding words in a card's conversation (#576): which of the messages it shows hold them, which
 * match is the current one, and where stepping goes. Pure; the card draws the row
 * (ConversationFind.tsx), marks what is drawn (lib/find-marks.ts) and brings a match into view
 * (Conversation.tsx).
 */

/** Pages one press reads back at most: a thousand messages, then the person says to go on. */
export const FIND_BACK_PAGES = 5;
export const FIND_BACK_SIZE = 200;

// ── Keys ──

type Key = KeyPress & { isComposing?: boolean };
/** ⌘ on a Mac, Ctrl elsewhere, and no other modifier but Shift. By the physical key. */
const command = (e: Key, mac: boolean, code: string) =>
  !e.isComposing &&
  e.code === code &&
  !e.altKey &&
  (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

/** ⌘F (Ctrl+F): find in the open card's conversation. */
export const isFindKey = (e: Key, mac: boolean) => command(e, mac, 'KeyF') && !e.shiftKey;
/** ⌘G (Ctrl+G) the next match, with Shift the one before; 0: another key. */
export const findStepKey = (e: Key, mac: boolean): 1 | -1 | 0 =>
  command(e, mac, 'KeyG') ? (e.shiftKey ? -1 : 1) : 0;

// ── What is searched ──

/**
 * Elements that are lines of their own: a match never runs over the edge of one. Both the text
 * read here and the text drawn are cut by it, so the n-th match of one is the n-th of the other.
 */
const BLOCKS = new Set(
  'address article blockquote dd div dl dt h1 h2 h3 h4 h5 h6 hr li ol p pre section table tbody td tfoot th thead tr ul'.split(
    ' ',
  ),
);
export const startsLine = (tag: string) => BLOCKS.has(tag.toLowerCase());

/** A message as find reads it. */
export interface FindEntry {
  /** Its own for as long as the conversation is open: a live reply keeps it once recorded. */
  key: string;
  /** What it is drawn under (`data-event-id`). */
  id: string;
  at: number;
  /** Lines above its words, plain: a slash command, who stopped and why. */
  lead: string[];
  /** Its words, in markdown. */
  body: string;
}

/** The messages of what the conversation shows, in order, each once. */
export function findEntries(
  groups: readonly ConversationGroup[],
  keyOf: (id: string) => string = (id) => id,
): FindEntry[] {
  const out = new Map<string, FindEntry>();
  for (const g of groups)
    for (const e of g.events) {
      const key = keyOf(e.id);
      if (out.has(key)) continue;
      const { command, line, body } = messageShown(e);
      const lead = [command, line].filter((x): x is string => !!x);
      out.set(key, { key, id: e.id, at: e.at, lead, body });
    }
  return [...out.values()];
}

/** A message holding the words, and how many times. */
export interface FindHit {
  key: string;
  at: number;
  count: number;
}

/**
 * The texts of a conversation as its bubbles show them (`read`: without the markdown), kept so
 * that typing only matches them again. Reading is the slow part (about 1 ms a message), so it is
 * done in short turns, the newest message first.
 */
export class FindIndex {
  private texts = new Map<string, string[]>();
  private words = '';
  private counts = new Map<string, number>();
  constructor(
    private read: (markdown: string) => string[],
    private now: () => number = () => performance.now(),
  ) {}

  /** Reads what was not read yet for about `ms`, one at least; false while some of it is left. */
  readSome(entries: readonly FindEntry[], ms: number): boolean {
    const until = this.now() + ms;
    let read = false;
    for (const { body } of entries.toReversed()) {
      if (!body || this.texts.has(body)) continue;
      if (read && this.now() >= until) return false;
      this.texts.set(body, this.read(body));
      read = true;
    }
    return true;
  }

  /**
   * Lets go of texts no longer in the conversation once they are many: a reply being written
   * leaves one behind at every step, and so do the earlier pages looked through.
   */
  tidy(entries: readonly FindEntry[]) {
    if (this.texts.size <= entries.length + FIND_BACK_PAGES * FIND_BACK_SIZE * 2) return;
    const kept = new Set(entries.map((e) => e.body));
    for (const text of this.texts.keys())
      if (!kept.has(text)) {
        this.texts.delete(text);
        this.counts.delete(text);
      }
  }

  /** Its lines as shown; none while it was not read. */
  lines(e: FindEntry): string[] {
    return [...e.lead, ...(this.texts.get(e.body) ?? [])];
  }

  /** The messages read so far that hold the words, in the conversation's order. */
  hits(entries: readonly FindEntry[], words: string): FindHit[] {
    if (words !== this.words) {
      this.words = words;
      this.counts.clear();
    }
    const count = (lines: readonly string[]) =>
      lines.reduce((n, line) => n + phraseRanges(line, words).length, 0);
    const out: FindHit[] = [];
    for (const e of entries) {
      let n = this.counts.get(e.body);
      if (n === undefined) {
        const lines = this.texts.get(e.body);
        if (lines) this.counts.set(e.body, (n = count(lines)));
      }
      const all = (n ?? 0) + count(e.lead);
      if (all) out.push({ key: e.key, at: e.at, count: all });
    }
    return out;
  }
}

// ── The current match ──

/** One match: the `n`-th (from 0) of a message. It stays itself however the rest changes. */
export interface FindSpot {
  key: string;
  at: number;
  n: number;
}
const lastOf = (hit: FindHit | undefined): FindSpot | null =>
  hit ? { key: hit.key, at: hit.at, n: hit.count - 1 } : null;
export const sameSpot = (a: FindSpot | null, b: FindSpot | null) =>
  a === b || (!!a && !!b && a.key === b.key && a.n === b.n);

export const matchCount = (hits: readonly FindHit[]) => hits.reduce((n, h) => n + h.count, 0);
/** Its place among all matches, from 0 at the oldest as in the terminal's find; -1: not there. */
export function spotIndex(hits: readonly FindHit[], spot: FindSpot | null): number {
  let before = 0;
  for (const h of hits) {
    if (h.key === spot?.key) return spot.n < h.count ? before + spot.n : -1;
    before += h.count;
  }
  return -1;
}

/** Where finding starts: the conversation opens at its end. */
export const newestSpot = (hits: readonly FindHit[]) => lastOf(hits.at(-1));

/** The next match down (1, newer) or up (-1, older); past either end it goes on at the other. */
export function stepSpot(
  hits: readonly FindHit[],
  spot: FindSpot | null,
  dir: 1 | -1,
): { spot: FindSpot; wrapped: boolean } | null {
  if (!hits.length) return null;
  const at = hits.findIndex((h) => h.key === spot?.key);
  if (!spot || at < 0) return { spot: newestSpot(hits)!, wrapped: false };
  const n = spot.n + dir;
  if (n >= 0 && n < hits[at].count) return { spot: { ...spot, n }, wrapped: false };
  const next = hits.at((at + dir) % hits.length)!;
  return {
    spot: dir > 0 ? { key: next.key, at: next.at, n: 0 } : lastOf(next)!,
    wrapped: dir > 0 ? at === hits.length - 1 : at === 0,
  };
}

/** The newest match above `spot`, once earlier messages came in. */
export function olderSpot(hits: readonly FindHit[], spot: FindSpot): FindSpot | null {
  const at = hits.findIndex((h) => h.key === spot.key);
  if (at < 0) return lastOf(hits.findLast((h) => h.at <= spot.at));
  return spot.n > 0 ? { ...spot, n: Math.min(spot.n, hits[at].count) - 1 } : lastOf(hits[at - 1]);
}

/**
 * The current match after the conversation changed: itself; else the nearest left in its message;
 * else (its message is gone) the one above it.
 */
export function holdSpot(hits: readonly FindHit[], spot: FindSpot): FindSpot | null {
  const same = hits.find((h) => h.key === spot.key);
  if (same) return spot.n < same.count ? spot : lastOf(same);
  return lastOf(hits.findLast((h) => h.at <= spot.at) ?? hits[0]);
}

const places = (lines: readonly string[], words: string) =>
  lines.flatMap((line, i) => phraseRanges(line, words).map(([start]) => ({ line: i, start })));

/**
 * The current match after more (or less) of the same words was typed: the one at the same place,
 * else the nearest above it; from other words, finding starts again at the newest.
 */
export function retypedSpot(
  hits: readonly FindHit[],
  spot: FindSpot | null,
  o: { lines: readonly string[]; was: string; words: string },
): FindSpot | null {
  const goesOn = !!o.was && (o.words.startsWith(o.was) || o.was.startsWith(o.words));
  if (!spot || !goesOn) return newestSpot(hits);
  const from = places(o.lines, o.was)[spot.n];
  if (!from) return newestSpot(hits);
  const n = places(o.lines, o.words).findLastIndex(
    (p) => p.line < from.line || (p.line === from.line && p.start <= from.start),
  );
  if (n >= 0) return { ...spot, n };
  const at = hits.findIndex((h) => h.key === spot.key);
  const above = at < 0 ? hits.findLast((h) => h.at < spot.at) : hits[at - 1];
  return lastOf(above) ?? newestSpot(hits);
}

// ── Messages not loaded yet ──

/** What was read back without being shown, from the loaded conversation's first message on. */
export interface ReadBack {
  origin: string;
  pages: SessionDetail[];
}
export type BackResult =
  /** The words are there: `view` holds them. */
  | { result: 'found'; origin: string; pages: SessionDetail[] }
  /** Not in the messages read so far; there are more. */
  | { result: 'more'; read: number }
  /** Not up to the conversation's beginning. */
  | { result: 'end' }
  | { result: 'stopped' };

/**
 * Reads earlier messages until a page `holds` the words. Nothing is shown before that, so the
 * reading position stays when nothing is found (and a loaded conversation is bounded: showing
 * far earlier pages would drop its newest messages). `kept` holds what was read for the next
 * words, or to go on from.
 */
export async function findBack(o: {
  view: () => LoadedConversation;
  kept: { current: ReadBack | null };
  detail: (id: string, page: DetailPage) => Promise<SessionDetail>;
  holds: (page: SessionDetail) => Promise<boolean>;
  signal: AbortSignal;
}): Promise<BackResult> {
  let looked = 0;
  let fetched = 0;
  let origin: string | undefined;
  while (!o.signal.aborted) {
    const { session, older } = o.view();
    const first = session.events[0];
    if (!older || !first) return { result: 'end' };
    // Scrolling read further back meanwhile (or live messages dropped the oldest): start over.
    if (origin !== first.id) looked = 0;
    origin = first.id;
    if (o.kept.current?.origin !== origin) o.kept.current = { origin, pages: [] };
    const { pages } = o.kept.current;
    if (looked < pages.length) {
      const page = pages[looked++];
      if (!(await o.holds(page))) continue;
      if (o.signal.aborted) break;
      return { result: 'found', origin, pages: pages.slice(0, looked) };
    }
    const last = pages.at(-1);
    if (last && (!last.olderEvents || !last.events.length)) return { result: 'end' };
    if (fetched >= FIND_BACK_PAGES)
      return { result: 'more', read: pages.reduce((n, p) => n + p.events.length, 0) };
    const from = last?.events[0] ?? first;
    fetched++;
    const page = await o.detail(session.id, {
      before: from.id,
      beforeAt: from.at,
      limit: FIND_BACK_SIZE,
    });
    // Stopped meanwhile: the next search may be reading this very page.
    if (o.signal.aborted) break;
    pages.push(page);
  }
  return { result: 'stopped' };
}

/** The conversation with the pages that were read back, unless it moved on meanwhile. */
export function showBack(
  view: LoadedConversation,
  found: { origin: string; pages: readonly SessionDetail[] },
): LoadedConversation {
  if (view.session.events[0]?.id !== found.origin) return view;
  return found.pages.reduce(prependPage, view);
}
