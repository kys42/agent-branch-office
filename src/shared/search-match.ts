import type { Session } from './types';
import { PROVIDERS } from './types';
import { messageExcerpt } from './activity';
import { redactionPlaceholders } from './canonical';
import { sessionName } from './office';
import { zoneLabel } from './zones';

/**
 * What a typed search matches, how well, and which characters to mark. Every session search (the
 * ⌘K palette, the quick switch, the office lists, the memory drawer, the server's record search)
 * asks here, so they agree; the views only draw.
 */

/** Case, spacing and composed/decomposed Korean (NFC/NFD) never decide a match. */
export const searchNorm = (s: string) =>
  s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * As much of a typed (or pasted) query as is looked for inside a text. Korean makes long patterns:
 * a few hundred characters more get slow, a few thousand are refused as a regular expression.
 */
export const SEARCH_CHARS = 200;
export const searchHead = (q: string) =>
  q.length > SEARCH_CHARS ? searchNorm([...q].slice(0, SEARCH_CHARS).join('')) : q;

/** The words of a normalized query. */
export const searchWords = (q: string) => q.split(' ').filter(Boolean);

/** Better matches are smaller. */
export const MATCH = {
  /** The whole name or title. */
  exact: 0,
  prefix: 1,
  /** The words as typed, inside the name or title. */
  phrase: 2,
  /** Every word in the name or title, apart. */
  words: 3,
  /** The words as typed in the project, area, alias or remote office. */
  place: 4,
  /** Every word somewhere in the above. */
  spread: 5,
  /** Only with the rest: the provider's name, what a terminal's session said last. */
  provider: 6,
} as const;
export type MatchTier = (typeof MATCH)[keyof typeof MATCH];

const hasAll = (text: string, words: readonly string[]) => words.every((w) => text.includes(w));

/** How well the name or title alone matches a normalized query; null when they do not. */
export const titleTier = (s: Session, q: string) => namesTier([sessionName(s), s.title], q);

/** `titleTier` for the names themselves. */
export function namesTier(given: readonly string[], q: string): MatchTier | null {
  const names = given.map(searchNorm);
  if (names.includes(q)) return MATCH.exact;
  if (names.some((n) => n.startsWith(q))) return MATCH.prefix;
  if (names.some((n) => n.includes(q))) return MATCH.phrase;
  return hasAll(names.join(' '), searchWords(q)) ? MATCH.words : null;
}

const placesOf = (s: Session) =>
  [
    s.alias,
    s.project,
    s.area?.name ?? '',
    zoneLabel(s),
    s.remote?.label ?? '',
    ...(s.remote?.tags ?? []),
  ].filter(Boolean);

/** What a search looks at in one listed thing: a match in `names` says the most, `rest` least. */
export interface Searched {
  names: readonly string[];
  /** Where it belongs: its project, area, folder, branch. */
  places: readonly string[];
  rest: readonly string[];
}

/** How well it matches a normalized query; null when it does not. */
export function searchedTier(s: Searched, q: string): MatchTier | null {
  if (!q) return MATCH.exact;
  const words = searchWords(q);
  const title = namesTier(s.names, q);
  if (title !== null) return title;
  const places = searchNorm(s.places.join(' '));
  if (places.includes(q)) return MATCH.place;
  const all = `${searchNorm(s.names.join(' '))} ${places}`;
  if (hasAll(all, words)) return MATCH.spread;
  return hasAll(`${all} ${searchNorm(s.rest.join(' '))}`, words) ? MATCH.provider : null;
}

const searchedOf = (s: Session): Searched => ({
  names: [s.title, sessionName(s)],
  places: placesOf(s),
  rest: [PROVIDERS[s.provider].name],
});

/**
 * How well a session matches a normalized query; null when it does not. While the screen content
 * is hidden only the provider's name is searched: a match must not tell what a name says.
 */
export function matchTier(s: Session, q: string, privacy = false): MatchTier | null {
  const all = searchedOf(s);
  return searchedTier(privacy ? { names: [], places: [], rest: all.rest } : all, q);
}

/** The sessions a query matches, best first; the given order decides between equal matches. */
export function rankSessions(sessions: readonly Session[], query: string, privacy = false) {
  const q = searchNorm(query);
  if (!q) return [...sessions];
  return sessions
    .flatMap((session) => {
      const tier = matchTier(session, q, privacy);
      return tier === null ? [] : [{ session, tier }];
    })
    .sort((a, b) => a.tier - b.tier)
    .map((x) => x.session);
}

/** For record searches: those whose name or title matches first, best first; the rest as given. */
export function titledFirst(sessions: Iterable<Session>, query: string): Session[] {
  const q = searchNorm(query);
  const titled: { session: Session; tier: number }[] = [];
  const rest: Session[] = [];
  for (const session of sessions) {
    const tier = q ? titleTier(session, q) : null;
    if (tier === null) rest.push(session);
    else titled.push({ session, tier });
  }
  return [...titled.sort((a, b) => a.tier - b.tier).map((x) => x.session), ...rest];
}

/**
 * Lists that keep their groups while searching (what to do next, projects): rows best first in
 * each group, and the group holding the best match on top.
 */
export function rankGroups<G extends { sessions: Session[] }>(
  groups: readonly G[],
  query: string,
  privacy = false,
): G[] {
  const q = searchNorm(query);
  if (!q) return [...groups];
  return groups
    .flatMap((g) => {
      // Rows still shown from the previous search may all be gone: no heading without a row.
      const sessions = rankSessions(g.sessions, q, privacy);
      return sessions.length
        ? [{ group: { ...g, sessions }, best: matchTier(sessions[0], q, privacy)! }]
        : [];
    })
    .sort((a, b) => a.best - b.best)
    .map((x) => x.group);
}

/**
 * Every way one typed character may be stored: composed, in pieces, or partly composed (가 + ᆨ).
 * The first is the character itself; most have no other.
 */
function storedForms(c: string): string[] {
  const pieces = [...c.normalize('NFD')];
  return [
    ...new Set([
      c,
      ...pieces.map(
        (_, i) =>
          pieces
            .slice(0, i + 1)
            .join('')
            .normalize('NFC') + pieces.slice(i + 1).join(''),
      ),
    ]),
  ];
}

let redaction: RegExp | undefined;
/**
 * The app's own placeholders in one word of a normalized query: whole, begun at the word's end
 * (`key=[hid`) or finished at its start (`den]`). Other brackets (`[TODO]`) are plain text, and
 * so is a placeholder's word typed without its bracket (`hidden`).
 */
function redactionPattern(): RegExp {
  if (redaction) return redaction;
  const literal = (x: string) => x.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const found = new Set<string>();
  for (const word of redactionPlaceholders().flatMap((p) => searchWords(searchNorm(p)))) {
    const chars = [...word];
    const opens = word.startsWith('[');
    const closes = word.endsWith(']');
    if (opens && closes) found.add(literal(word));
    if (opens) chars.forEach((_, i) => found.add(`${literal(chars.slice(0, i + 1).join(''))}$`));
    if (closes) chars.forEach((_, i) => found.add(`^${literal(chars.slice(i).join(''))}`));
  }
  // Longest first, so a whole placeholder is not taken for a part of itself.
  redaction = new RegExp([...found].sort((a, b) => b.length - a.length).join('|'), 'gu');
  return redaction;
}

/**
 * How a word's characters may be looked up as they are stored: Korean in each of its forms,
 * others as they are. Null where the stored text may differ in more ways than are worth asking
 * for: other accented letters (the order of marks, İ), and redaction placeholders, stored in one
 * language and matched in the reader's (`[hidden]`).
 */
function indexedForms(word: string): (string[] | null)[] {
  const plain = word.replace(redactionPattern(), (x) => '\0'.repeat([...x].length));
  const chars = [...plain];
  return chars.map((c, i) => {
    if (/[\uac00-\ud7a3]/.test(c)) return storedForms(c);
    const alone = c.normalize('NFD') === c && !/\p{M}/u.test(c + (chars[i + 1] ?? ''));
    return c !== '\0' && alone ? [c] : null;
  });
}

/**
 * The full-text query (SQLite FTS5, trigram) for the rows that may hold any word of a normalized
 * query: it must never leave out text the matcher accepts. A word is asked for by its parts that
 * are always stored alike (`/users/team/`) and by three characters around its Korean in every
 * stored form (27 at most), all in one row. Null: some word has nothing long enough to look up,
 * so every record is read.
 */
export function indexQuery(q: string): string | null {
  const quote = (x: string) => `"${x.replaceAll('"', '""')}"`;
  const words: string[] = [];
  for (const word of searchWords(q)) {
    const chars = indexedForms(word);
    const parts: string[] = [];
    let run = '';
    for (const forms of [...chars, null]) {
      if (forms?.length === 1) run += forms[0];
      else {
        if ([...run].length >= 3) parts.push(quote(run));
        run = '';
      }
    }
    // The most Korean three characters say the most; among those, the fewest forms to ask for.
    const windows = chars
      .slice(2)
      .map((_, i) => chars.slice(i, i + 3))
      .filter((three): three is string[][] => three.every((forms) => forms !== null))
      .map((three) => ({
        three,
        varied: three.filter((f) => f.length > 1).length,
        count: three.reduce((n, f) => n * f.length, 1),
      }))
      .sort((a, b) => b.varied - a.varied || a.count - b.count);
    if (windows[0]?.varied) {
      const forms = windows[0].three.reduce(
        (starts, next) => starts.flatMap((x) => next.map((y) => x + y)),
        [''],
      );
      parts.push(`(${forms.map(quote).join(' OR ')})`);
    }
    if (!parts.length) return null;
    words.push(`(${parts.join(' AND ')})`);
  }
  return words.length ? words.join(' OR ') : null;
}

// ── Highlights ──

export type Range = readonly [start: number, end: number];

/** One typed character as it may be stored. */
function charPattern(c: string) {
  const forms = storedForms(c).map((x) => x.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'));
  return forms.length === 1 ? forms[0] : `(?:${forms.join('|')})`;
}

interface Patterns {
  phrase: RegExp;
  words: RegExp;
}
let last: { q: string; patterns: Patterns } | undefined;
function patternsFor(q: string): Patterns {
  if (last?.q === q) return last.patterns;
  const words = searchWords(searchHead(q)).map((w) => [...w].map(charPattern).join(''));
  // Longest first: a word that begins another never cuts its mark short.
  const apart = [...words].sort((a, b) => b.length - a.length);
  const patterns = {
    phrase: new RegExp(words.join('\\s+'), 'giu'),
    words: new RegExp(apart.join('|'), 'giu'),
  };
  last = { q, patterns };
  return patterns;
}

/**
 * Whether what follows a match leaves its last character as it is: 가 + ᆨ is 각 and ê + a dot below
 * is ệ, which the query does not say. A mark that stays apart (Arabic vowels) changes nothing.
 */
function endsWhole(text: string, [start, end]: Range) {
  const next = /[\p{M}\u1160-\u11ff]*/uy;
  next.lastIndex = end;
  const marks = next.exec(text)![0];
  const matched = text.slice(start, end);
  return !marks || (matched + marks).normalize('NFC').startsWith(matched.normalize('NFC'));
}

const rangesOf = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)]
    .map((m): Range => [m.index, m.index + m[0].length])
    .filter((range) => endsWhole(text, range));

/** Where `text` holds the words as typed (finding inside one text: no match by a single word). */
export function phraseRanges(text: string, query: string): Range[] {
  const q = searchNorm(query);
  return q && text ? rangesOf(text, patternsFor(q).phrase) : [];
}

/** Where to mark `text`, in its own characters: the words as typed, else each word it holds. */
export function matchRanges(text: string, query: string): Range[] {
  const q = searchNorm(query);
  if (!q || !text) return [];
  const { phrase, words } = patternsFor(q);
  const whole = rangesOf(text, phrase);
  return whole.length ? whole : rangesOf(text, words);
}

/** `text` cut into marked and plain pieces. */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of matchRanges(text, query)) {
    if (start > at) out.push({ text: text.slice(at, start), hit: false });
    out.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** The second half of a surrogate pair, a mark, or a Korean vowel/final: not a place to cut. */
const inside = (text: string, at: number) =>
  at > 0 && at < text.length && /[\udc00-\udfff\p{M}\u1160-\u11ff]/u.test(text.charAt(at));

/**
 * The piece of `text` of about `size` characters that shows its first match, with up to `lead`
 * before it: less when the match needs the room, so one that fits is never cut.
 */
export function matchWindow(text: string, query: string, size: number, lead: number): Range {
  const first = matchRanges(text, query)[0];
  const before = first ? Math.max(0, Math.min(lead, size - (first[1] - first[0]))) : 0;
  let start = first ? Math.max(0, first[0] - before) : 0;
  let end = Math.min(text.length, start + size);
  while (inside(text, start)) start--;
  while (inside(text, end)) end--;
  return [start, end];
}

/** One line of `text` around its first match, with … where it was cut. */
export function searchExcerpt(text: string, query: string, size = 120, lead = 16) {
  const plain = text.replace(/\s+/g, ' ').trim();
  const [start, end] = matchWindow(plain, query, size, lead);
  return `${start > 0 ? '…' : ''}${plain.slice(start, end).trim()}${end < plain.length ? '…' : ''}`;
}

/**
 * A stored text as one line around its match, without its markdown — unless only the markdown
 * source (a code block, a link's address) holds what was searched.
 */
export function recordLine(text: string, query: string, size = 120, lead = 16) {
  const q = searchNorm(query);
  const words = searchWords(q);
  const plain = messageExcerpt(text, Infinity);
  const held = (x: string) => {
    const norm = searchNorm(x);
    return norm.includes(q) ? words.length + 1 : words.filter((w) => norm.includes(w)).length;
  };
  return searchExcerpt(held(plain) >= held(text) ? plain : text, q, size, lead);
}

/**
 * How much of a name a row surely shows, in columns: a Korean character or a capital takes two.
 * The palette's rows are wide; the office's side list, the dock's and a memory card are not.
 */
export const NAME_COLUMNS = { palette: 50, list: 24 } as const;
function shownHead(name: string, limit: number) {
  let columns = 0;
  let at = 0;
  for (const c of name) {
    columns += c.codePointAt(0)! >= 0x1100 || /\p{Lu}/u.test(c) ? 2 : 1;
    if (columns > limit) break;
    at += c.length;
  }
  return name.slice(0, at);
}

/**
 * What a row must add for its match to be seen: the fields holding the searched words that the
 * row's own text (name and zone, or `shown`) does not show — a title behind an alias, the far end
 * of a long name, a project under a custom zone, a remote office's tag.
 */
export function matchReveals(
  s: Session,
  query: string,
  columns: number = NAME_COLUMNS.palette,
  shown: readonly string[] = [sessionName(s), zoneLabel(s)],
): string[] {
  const all = searchedOf(s);
  return searchedReveals([...all.names, ...all.places, ...all.rest], query, columns, shown, [
    ...all.names,
  ]);
}

/**
 * `matchReveals` for the fields themselves. `phrased`: those where the words as typed are the
 * reason it is listed, even if a visible field has them apart.
 */
export function searchedReveals(
  fields: readonly string[],
  query: string,
  columns: number,
  shown: readonly string[],
  phrased: readonly string[] = fields,
): string[] {
  const q = searchNorm(query);
  if (!q) return [];
  const visible = shown.map((x) => searchNorm(shownHead(x, columns)));
  const out: string[] = [];
  /** The part of `field` around `sought`; only that part is then in sight. */
  const add = (field: string, sought: string) => {
    const part = searchExcerpt(field, sought, 80);
    out.push(part);
    visible.push(searchNorm(part), sought);
  };
  if (!visible.some((x) => x.includes(q))) {
    const whole = phrased.find((x) => searchNorm(x).includes(q));
    if (whole) add(whole, q);
  }
  for (const field of fields) {
    const text = searchNorm(field);
    for (const word of searchWords(q))
      if (text.includes(word) && !visible.some((x) => x.includes(word))) add(field, word);
  }
  return out;
}
