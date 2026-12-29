import type { DatabaseSync } from 'node:sqlite';
import { keepTogether } from './archive.js';
import type { StoredOutput } from './outputs.js';
import { messageExcerpt } from '../src/shared/activity.js';
import { canonical } from '../src/shared/canonical.js';
import {
  agentTitle,
  agentEvents,
  recordId,
  withAgentMessages,
} from '../src/shared/agent-messages.js';
import { noticeContentVersion } from '../src/shared/notices.js';
import type {
  Bookmark,
  BookmarkLine,
  OfficeEvent,
  OfficeNotice,
  Session,
} from '../src/shared/types.js';

const VERSION = '1';
const MARKS = [
  'sent a message:',
  'sent a message while you were working:',
  '<teammate-message',
  '<agent-message',
  '<cross-session-message',
  '[SYSTEM NOTIFICATION - NOT USER INPUT]',
  '<subagent_notification',
  '<subagentnotification',
];
const marked = `(${MARKS.map((m) => `instr(data,'${m}')`).join(' OR ')})`;

/**
 * Once per database: other agents' messages an earlier build stored as the person's requests
 * become events of their own (`agentEvents`). A record that is collected again is rewritten from
 * its source anyway; this covers the ones whose source is gone or out of the collected window.
 * A request notice of such a message goes (its words stay in the conversation); one that also
 * holds the person's words keeps them, with its read and dismissed state. Every row it changes is
 * first copied as it was into `agent_originals`: some have no source left to read again.
 */
export function migrateAgentRows(db: DatabaseSync) {
  const key = 'agent_messages_version';
  const done = () =>
    db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value === VERSION;
  if (done()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!done()) {
      // Records read otherwise than they were stored, by `<session>::<event>`.
      const read = new Set<string>();
      sessions(db, read);
      archived(db, read);
      notices(db, read);
      bookmarks(db);
      outputs(db);
      db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(key, VERSION);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
type Table = 'sessions' | 'archive_events' | 'notices' | 'bookmarks' | 'session_outputs';
/** Copies a row as it is, before its first change. */
function keepOriginal(db: DatabaseSync, table: Table, row: number) {
  const r = db.prepare(`SELECT * FROM ${table} WHERE rowid=?`).get(row)!;
  const id = table === 'archive_events' ? `${r.session_id}::${r.event_id}` : String(r.id);
  db.prepare('INSERT OR IGNORE INTO agent_originals VALUES(?,?,?)').run(
    table,
    id,
    JSON.stringify(r),
  );
}
const ids = (db: DatabaseSync, table: Table) =>
  db.prepare(`SELECT rowid AS row FROM ${table} WHERE ${marked}`).all() as { row: number }[];

function sessions(db: DatabaseSync, changed: Set<string>) {
  const read = db.prepare('SELECT data FROM sessions WHERE rowid=?');
  const write = db.prepare('UPDATE sessions SET data=? WHERE rowid=?');
  for (const { row } of ids(db, 'sessions')) {
    const s = JSON.parse(String(read.get(row)!.data)) as Session;
    const next = withAgentMessages(s);
    if (next === s) continue;
    keepOriginal(db, 'sessions', row);
    const kept = new Set(next.events);
    for (const e of s.events) if (!kept.has(e)) changed.add(`${s.id}::${e.id}`);
    write.run(JSON.stringify(next), row);
  }
}
const providerOf = (sessionId: string) => sessionId.split(':')[0];

function archived(db: DatabaseSync, changed: Set<string>) {
  const read = db.prepare('SELECT session_id,data FROM archive_events WHERE rowid=?');
  const moments = new Map<string, [string, number]>();
  for (const { row } of ids(db, 'archive_events')) {
    const r = read.get(row)!;
    const id = String(r.session_id);
    const e = JSON.parse(String(r.data)) as OfficeEvent;
    const parts = agentEvents([e], providerOf(id));
    if (parts[0] === e) continue;
    keepOriginal(db, 'archive_events', row);
    changed.add(`${id}::${e.id}`);
    db.prepare('DELETE FROM archive_fts WHERE rowid=?').run(row);
    db.prepare('DELETE FROM archive_events WHERE rowid=?').run(row);
    // The first takes its place, the others join it: events of one moment keep their order.
    parts.forEach((part, i) => keepEvent(db, id, part, i ? null : row));
    if (parts.length > 1) moments.set(`${id}\n${e.at}`, [id, e.at]);
  }
  // Only now: it moves rows, and those above are gone through by their rowid.
  for (const [id, at] of moments.values()) keepTogether(db, id, at);
}
/** Adds an event to the archive with its search text, unless it is there. */
export function keepEvent(
  db: DatabaseSync,
  sessionId: string,
  e: OfficeEvent,
  row: number | null = null,
) {
  const r = db
    .prepare(
      'INSERT OR IGNORE INTO archive_events(rowid,session_id,event_id,at,data) VALUES(?,?,?,?,?)',
    )
    .run(row, sessionId, e.id, e.at, JSON.stringify(e));
  if (r.changes)
    db.prepare('INSERT INTO archive_fts(rowid,body) VALUES(?,?)').run(r.lastInsertRowid, e.text);
}

function notices(db: DatabaseSync, read: Set<string>) {
  const get = db.prepare('SELECT data FROM notices WHERE rowid=?');
  const write = db.prepare('UPDATE notices SET data=? WHERE rowid=?');
  const session = db.prepare('SELECT data FROM sessions WHERE id=?');
  const held = db.prepare('SELECT data FROM archive_events WHERE session_id=? AND event_id=?');
  for (const { row } of ids(db, 'notices')) {
    const n = JSON.parse(String(get.get(row)!.data)) as OfficeNotice;
    if (n.kind !== 'request') continue;
    const e: OfficeEvent = {
      id: n.eventId,
      at: n.at,
      kind: 'user',
      text: n.text,
      excerpt: true,
      sourceRef: `notice:${n.id}`,
    };
    // The record itself, already read right above, says it best: an excerpt may stop before the
    // person's words, or fold a quote.
    const stored = session.get(n.sessionId);
    const inRow = stored ? (JSON.parse(String(stored.data)) as Session).events : [];
    const inArchive = held.get(n.sessionId, n.eventId);
    const whole =
      inRow.find((x) => x.id === n.eventId) ??
      (inArchive && (JSON.parse(String(inArchive.data)) as OfficeEvent));
    let mine: string | undefined;
    // A record nothing was taken from: the person's, and so is its notice.
    if (whole && !read.has(`${n.sessionId}::${n.eventId}`)) continue;
    if (whole) mine = whole.kind === 'user' ? messageExcerpt(whole.text, 800) : undefined;
    else {
      const parts = agentEvents([e], providerOf(n.sessionId), true);
      if (parts[0] === e) continue;
      mine = parts.find((p) => p.kind === 'user')?.text;
      // The excerpt is all that is left of the message: the archive keeps it.
      for (const p of parts) if (p.kind === 'agent') keepEvent(db, n.sessionId, p);
    }
    if (mine === n.text) continue;
    // Stored text may stop inside the message, before what the person wrote after it: a notice
    // taken away comes back from here when the record is read again (`settleAgentNotices`).
    keepOriginal(db, 'notices', row);
    if (mine)
      write.run(
        JSON.stringify({
          ...n,
          text: mine,
          version: noticeContentVersion('request', mine, n.at),
        }),
        row,
      );
    else db.prepare('DELETE FROM notices WHERE rowid=?').run(row);
  }
}

type Line = Bookmark | BookmarkLine;
/** `b` with its own message and its request read again; `read` gives undefined for no message. */
function relabel(b: Bookmark, read: (line: Line) => Partial<BookmarkLine> | undefined): Bookmark {
  // What the person saved stays, whatever it was; its own id is not its event's.
  const next: Bookmark = { ...b, ...read(b) };
  const { request } = b.context;
  const found = request && read(request);
  const asked = found && { ...request, ...found };
  const progress = b.context.progress.map((l) => ({ ...l, ...read(l) }));
  if (asked?.kind === 'agent') progress.unshift(asked);
  let mine = asked?.kind === 'agent' ? undefined : asked;
  // Taken for an agent's message while only its start was stored: the person's request after all.
  if (!mine) {
    const at = progress.findLastIndex((l) => l.kind === 'user');
    if (at >= 0) [mine] = progress.splice(at, 1);
  }
  next.context = { ...b.context, request: mine, progress };
  return next;
}
/** A title kept from a session when it was an agent's message: the one the session has now. */
function keptTitle<T extends Pick<Bookmark['source'], 'title' | 'provider' | 'project'>>(
  db: DatabaseSync,
  sessionId: string,
  source: T,
): T {
  if (!agentTitle(source.title, source.provider)) return source;
  const s = db.prepare('SELECT data FROM sessions WHERE id=?').get(sessionId);
  const title =
    (s && (JSON.parse(String(s.data)) as Session).title) ||
    canonical().server.session.untitled(source.project);
  return { ...source, title };
}
function outputs(db: DatabaseSync) {
  const read = db.prepare('SELECT data FROM session_outputs WHERE rowid=?');
  const write = db.prepare('UPDATE session_outputs SET data=? WHERE rowid=?');
  for (const { row } of ids(db, 'session_outputs')) {
    const o = JSON.parse(String(read.get(row)!.data)) as StoredOutput;
    const source = keptTitle(db, o.sessionId, o.source);
    if (source === o.source) continue;
    keepOriginal(db, 'session_outputs', row);
    write.run(JSON.stringify({ ...o, source }), row);
  }
}
function bookmarks(db: DatabaseSync) {
  const read = db.prepare('SELECT data FROM bookmarks WHERE rowid=?');
  const write = db.prepare('UPDATE bookmarks SET data=? WHERE rowid=?');
  for (const { row } of ids(db, 'bookmarks')) {
    const b = JSON.parse(String(read.get(row)!.data)) as Bookmark;
    // A mixed record's bookmark is the person's words; its message is in the conversation. An
    // automated notice leaves nothing.
    const next = relabel(b, (l) => {
      const part = agentEvents([{ ...l, id: l.eventId }], b.source.provider).find(
        (e) => e.id === l.eventId,
      );
      return part && { kind: part.kind, text: part.text, agent: part.agent };
    });
    next.source = keptTitle(db, b.sessionId, b.source);
    if (JSON.stringify(next) === JSON.stringify(b)) continue;
    keepOriginal(db, 'bookmarks', row);
    write.run(JSON.stringify(next), row);
  }
}
/**
 * A session's bookmarks after its source was read again: an older version left nothing in some
 * of them that tells another agent's message from the person's. True when any changed.
 */
export function settleAgentBookmarks(db: DatabaseSync, sessionId: string, events: OfficeEvent[]) {
  const split = new Set(events.filter((e) => e.kind === 'agent').map((e) => recordId(e.id)));
  const rows = db.prepare('SELECT id,data FROM bookmarks WHERE session_id=?').all(sessionId);
  if (!rows.length) return false;
  const byId = new Map(events.map((e) => [e.id, e]));
  let changed = false;
  for (const r of rows) {
    const b = JSON.parse(String(r.data)) as Bookmark;
    const next = relabel(b, (l) => {
      const e = byId.get(l.eventId);
      // The source has the last word, also over what the upgrade read from a cut copy.
      if (!e || !['user', 'agent'].includes(l.kind) || !['user', 'agent'].includes(e.kind))
        return {};
      if (e.kind === l.kind && !split.has(recordId(e.id))) return {};
      if (e.kind === l.kind && (e.kind === 'agent' || e.text.startsWith(l.text))) return {};
      return {
        kind: e.kind,
        text: e.text,
        agent: e.agent,
        truncated: undefined,
        excerpt: undefined,
      };
    });
    const data = JSON.stringify(next);
    if (data === JSON.stringify(b)) continue;
    db.prepare('UPDATE bookmarks SET data=? WHERE id=?').run(data, String(r.id));
    changed = true;
  }
  return changed;
}

/** A request notice as it was before the upgrade changed it or took it away, with its receipts. */
export function noticeSetAside(db: DatabaseSync, id: string): OfficeNotice | undefined {
  const row = db.prepare("SELECT row FROM agent_originals WHERE source='notices' AND id=?").get(id);
  return row && (JSON.parse(JSON.parse(String(row.row)).data) as OfficeNotice);
}
/** The events of a session whose request notices the upgrade changed or took, not settled yet. */
export function noticesSetAside(db: DatabaseSync, sessionId: string): Set<string> {
  const key = `${sessionId}::`;
  const rows = db
    .prepare("SELECT id FROM agent_originals WHERE source='notices' AND id>=? AND id<?")
    .all(key, `${sessionId}:;`);
  return new Set(rows.map((r) => String(r.id).slice(key.length)));
}
/** Settled by the record itself: kept as a copy, but never given back again. */
export function noticeSettled(db: DatabaseSync, id: string) {
  db.prepare(
    "UPDATE OR REPLACE agent_originals SET source='notices:settled' WHERE source='notices' AND id=?",
  ).run(id);
}
