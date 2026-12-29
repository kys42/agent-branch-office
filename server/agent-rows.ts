import type { DatabaseSync } from 'node:sqlite';
import { messageExcerpt } from '../src/shared/activity.js';
import { agentEvents, recordId, withAgentMessages } from '../src/shared/agent-messages.js';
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
 * holds the person's words keeps them, with its read and dismissed state.
 */
export function migrateAgentRows(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS agent_notices_aside(id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  const key = 'agent_messages_version';
  const done = () =>
    db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value === VERSION;
  if (done()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!done()) {
      sessions(db);
      archived(db);
      notices(db);
      bookmarks(db);
      db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(key, VERSION);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
const ids = (db: DatabaseSync, table: string) =>
  db.prepare(`SELECT rowid AS row FROM ${table} WHERE ${marked}`).all() as { row: number }[];

function sessions(db: DatabaseSync) {
  const read = db.prepare('SELECT data FROM sessions WHERE rowid=?');
  const write = db.prepare('UPDATE sessions SET data=? WHERE rowid=?');
  for (const { row } of ids(db, 'sessions')) {
    const s = JSON.parse(String(read.get(row)!.data)) as Session;
    const next = withAgentMessages(s);
    if (next !== s) write.run(JSON.stringify(next), row);
  }
}
const providerOf = (sessionId: string) => sessionId.split(':')[0];

function archived(db: DatabaseSync) {
  const read = db.prepare('SELECT session_id,data FROM archive_events WHERE rowid=?');
  for (const { row } of ids(db, 'archive_events')) {
    const r = read.get(row)!;
    const id = String(r.session_id);
    const e = JSON.parse(String(r.data)) as OfficeEvent;
    const parts = agentEvents([e], providerOf(id));
    if (parts[0] === e) continue;
    db.prepare('DELETE FROM archive_fts WHERE rowid=?').run(row);
    db.prepare('DELETE FROM archive_events WHERE rowid=?').run(row);
    for (const part of parts) keepEvent(db, id, part);
  }
}
/** Adds an event to the archive with its search text, unless it is there. */
export function keepEvent(db: DatabaseSync, sessionId: string, e: OfficeEvent) {
  const r = db
    .prepare('INSERT OR IGNORE INTO archive_events VALUES(?,?,?,?)')
    .run(sessionId, e.id, e.at, JSON.stringify(e));
  if (r.changes)
    db.prepare('INSERT INTO archive_fts(rowid,body) VALUES(?,?)').run(r.lastInsertRowid, e.text);
}

function notices(db: DatabaseSync) {
  const read = db.prepare('SELECT data FROM notices WHERE rowid=?');
  const write = db.prepare('UPDATE notices SET data=? WHERE rowid=?');
  const session = db.prepare('SELECT data FROM sessions WHERE id=?');
  const held = db.prepare('SELECT data FROM archive_events WHERE session_id=? AND event_id=?');
  for (const { row } of ids(db, 'notices')) {
    const n = JSON.parse(String(read.get(row)!.data)) as OfficeNotice;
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
    if (whole) mine = whole.kind === 'user' ? messageExcerpt(whole.text, 800) : undefined;
    else {
      const parts = agentEvents([e], providerOf(n.sessionId), true);
      if (parts[0] === e) continue;
      mine = parts.find((p) => p.kind === 'user')?.text;
      // The excerpt is all that is left of the message: the archive keeps it.
      for (const p of parts) if (p.kind === 'agent') keepEvent(db, n.sessionId, p);
    }
    if (mine === n.text) continue;
    if (mine)
      write.run(
        JSON.stringify({
          ...n,
          text: mine,
          version: noticeContentVersion('request', mine, n.at),
        }),
        row,
      );
    else {
      // Cut inside the message: the person may have written after it. Kept aside, with what they
      // read and dismissed, for when the whole record is read again (`settleAgentNotices`).
      if (!whole && n.text.endsWith('…'))
        db.prepare('INSERT OR REPLACE INTO agent_notices_aside VALUES(?,?)').run(
          n.id,
          JSON.stringify(n),
        );
      db.prepare('DELETE FROM notices WHERE rowid=?').run(row);
    }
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
  next.context =
    asked?.kind === 'agent'
      ? { ...b.context, request: undefined, progress: [asked, ...b.context.progress] }
      : { ...b.context, request: asked };
  return next;
}
function bookmarks(db: DatabaseSync) {
  const read = db.prepare('SELECT data FROM bookmarks WHERE rowid=?');
  const write = db.prepare('UPDATE bookmarks SET data=? WHERE rowid=?');
  for (const { row } of ids(db, 'bookmarks')) {
    const b = JSON.parse(String(read.get(row)!.data)) as Bookmark;
    // A mixed record's bookmark is the person's words; its message is in the conversation. An
    // automated notice leaves nothing.
    const next = relabel(b, (l) => {
      const part = agentEvents([{ ...l, id: l.eventId }], b.source.provider).at(-1);
      return part && { kind: part.kind, text: part.text, agent: part.agent };
    });
    write.run(JSON.stringify(next), row);
  }
}
/**
 * A session's bookmarks after its source was read again: an older version left nothing in some
 * of them that tells another agent's message from the person's. True when any changed.
 */
export function settleAgentBookmarks(db: DatabaseSync, sessionId: string, events: OfficeEvent[]) {
  const split = new Set(events.filter((e) => e.kind === 'agent').map((e) => recordId(e.id)));
  if (!split.size) return false;
  const byId = new Map(events.filter((e) => split.has(recordId(e.id))).map((e) => [e.id, e]));
  let changed = false;
  for (const r of db.prepare('SELECT id,data FROM bookmarks WHERE session_id=?').all(sessionId)) {
    const b = JSON.parse(String(r.data)) as Bookmark;
    const next = relabel(b, (l) => {
      const e = l.kind === 'user' ? byId.get(l.eventId) : undefined;
      if (!e || (e.kind === 'user' && e.text.startsWith(l.text))) return {};
      return { kind: e.kind, text: e.text, agent: e.agent };
    });
    const data = JSON.stringify(next);
    if (data === JSON.stringify(b)) continue;
    db.prepare('UPDATE bookmarks SET data=? WHERE id=?').run(data, String(r.id));
    changed = true;
  }
  return changed;
}

/** A request notice `notices` took away on a cut excerpt, with its receipts. */
export function noticeSetAside(db: DatabaseSync, id: string): OfficeNotice | undefined {
  const row = db.prepare('SELECT data FROM agent_notices_aside WHERE id=?').get(id);
  return row && (JSON.parse(String(row.data)) as OfficeNotice);
}
