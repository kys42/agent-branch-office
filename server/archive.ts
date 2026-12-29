import { recordId } from '../src/shared/agent-messages.js';
import { m } from '../src/shared/i18n/index.js';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  lstatSync,
} from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { OfficeEvent, Preferences, Session, UsageEntry } from '../src/shared/types.js';
import { entryTokens } from './pricing.js';
const day = 86400000;
const tables = [
  'agent_originals',
  'sessions',
  'settings',
  'personal',
  'notices',
  'notice_cursors',
  'notice_observed',
  'usage_ledger',
  'bookmarks',
  'session_outputs',
  'archive_events',
];
const pattern = /^(daily|manual|before)-\d+\.sqlite$/;
/**
 * Puts the parts of each record together among a session's archived events of one moment, agents'
 * messages first: `history` orders those by rowid, and a part added later has a later one. Only
 * these rows change places with each other, so pages before and after stay as they were.
 */
export function keepTogether(db: DatabaseSync, sessionId: string, at: number) {
  const rows = db
    .prepare(
      'SELECT rowid AS row,event_id AS id,data FROM archive_events WHERE session_id=? AND at=? ORDER BY rowid',
    )
    .all(sessionId, at) as { row: number; id: string; data: string }[];
  const records = new Map<string, typeof rows>();
  for (const r of rows) records.set(recordId(r.id), [...(records.get(recordId(r.id)) ?? []), r]);
  // The record's own id is the person's part, or the first message when there is none.
  const part = (r: (typeof rows)[number]) =>
    Number(
      /:agent(\d+)$/.exec(r.id)?.[1] ??
        ((JSON.parse(r.data) as OfficeEvent).kind === 'agent' ? -1 : Infinity),
    );
  const wanted = [...records.values()].flatMap((list) =>
    list.length > 1 ? list.sort((a, b) => (part(a) < part(b) ? -1 : 1)) : list,
  );
  const moved = wanted.flatMap((r, i) =>
    r.row === rows[i].row ? [] : [{ ...r, to: rows[i].row }],
  );
  for (const table of ['archive_fts', 'archive_events'])
    for (const r of moved) db.prepare(`DELETE FROM ${table} WHERE rowid=?`).run(r.row);
  for (const r of moved) {
    db.prepare(
      'INSERT INTO archive_events(rowid,session_id,event_id,at,data) VALUES(?,?,?,?,?)',
    ).run(r.to, sessionId, r.id, at, r.data);
    db.prepare('INSERT INTO archive_fts(rowid,body) VALUES(?,?)').run(
      r.to,
      (JSON.parse(r.data) as OfficeEvent).text,
    );
  }
}
export class Archive {
  constructor(
    private db: DatabaseSync,
    readonly dir: string,
  ) {}
  files() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    return readdirSync(this.dir)
      .filter((n) => pattern.test(n) && lstatSync(path.join(this.dir, n)).isFile())
      .sort((a, b) => this.time(b) - this.time(a));
  }
  time(n: string) {
    return Number(n.split('-')[1].split('.')[0]);
  }
  backup(kind: 'daily' | 'manual' | 'before') {
    const old = this.files().filter((n) => n.startsWith(kind));
    if (kind === 'daily' && !this.db.prepare('SELECT 1 FROM sessions LIMIT 1').get()) return;
    if (kind === 'daily' && old.length && Date.now() - this.time(old[0]) < day) return;
    const name =
        kind + '-' + Math.max(Date.now(), old.length ? this.time(old[0]) + 1 : 0) + '.sqlite',
      target = path.join(this.dir, name);
    try {
      this.db.prepare('VACUUM INTO ?').run(target + '.tmp');
      chmodSync(target + '.tmp', 0o600);
      renameSync(target + '.tmp', target);
    } catch (error) {
      if (existsSync(target + '.tmp')) unlinkSync(target + '.tmp');
      throw error;
    }
    if (kind === 'daily')
      for (const n of old.slice(6)) {
        const pending = path.join(this.dir, 'restore.json');
        if (!existsSync(pending) || JSON.parse(readFileSync(pending, 'utf8')) !== n)
          unlinkSync(path.join(this.dir, n));
      }
  }
  restore(name: string) {
    if (!this.files().includes(name)) throw Error(m().office.storage.invalid);
    this.backup('before');
    this.db.prepare('ATTACH DATABASE ? AS saved').run(path.join(this.dir, name));
    try {
      if (this.db.prepare('PRAGMA saved.quick_check').get()?.quick_check !== 'ok')
        throw Error(m().office.storage.invalid);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const t of tables)
          if (this.db.prepare('SELECT 1 FROM saved.sqlite_master WHERE name=?').get(t))
            this.db.exec(`DELETE FROM main.${t}; INSERT INTO main.${t} SELECT * FROM saved.${t}`);
        if (!this.db.prepare("SELECT 1 FROM saved.sqlite_master WHERE name='archive_events'").get())
          this.db.exec('DELETE FROM archive_events');
        if (
          !this.db.prepare("SELECT 1 FROM saved.sqlite_master WHERE name='agent_originals'").get()
        )
          this.db.exec('DELETE FROM agent_originals');
        this.db.exec(
          'DELETE FROM archive_fts; DELETE FROM indexed_sessions; DELETE FROM transcript_fts; DELETE FROM source_state; DELETE FROM file_stamps;',
        );
        this.rebuild();
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    } finally {
      this.db.exec('DETACH DATABASE saved');
    }
  }
  schedule(name: string) {
    if (!this.files().includes(name)) throw Error(m().office.storage.invalid);
    writeFileSync(path.join(this.dir, 'restore.json'), JSON.stringify(name), { mode: 0o600 });
  }
  init() {
    const first = !this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='archive_events'").get();
    if (first && this.db.prepare('SELECT 1 FROM sessions LIMIT 1').get()) this.backup('before');
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS archive_events(session_id TEXT,event_id TEXT,at INTEGER,data TEXT,PRIMARY KEY(session_id,event_id));
 CREATE INDEX IF NOT EXISTS archive_time ON archive_events(session_id,at);
 CREATE VIRTUAL TABLE IF NOT EXISTS archive_fts USING fts5(body,tokenize='trigram');
 CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5(body,tokenize='trigram');
 CREATE TABLE IF NOT EXISTS indexed_sessions(id TEXT PRIMARY KEY);
 CREATE TRIGGER IF NOT EXISTS remove_transcript AFTER DELETE ON sessions BEGIN DELETE FROM transcript_fts WHERE rowid=(SELECT rowid FROM indexed_sessions WHERE id=old.id);DELETE FROM indexed_sessions WHERE id=old.id; END;
 CREATE TRIGGER IF NOT EXISTS invalidate_transcript AFTER INSERT ON sessions BEGIN DELETE FROM transcript_fts WHERE rowid=(SELECT rowid FROM indexed_sessions WHERE id=new.id); DELETE FROM indexed_sessions WHERE id=new.id; END;
 CREATE TRIGGER IF NOT EXISTS invalidate_updated_transcript AFTER UPDATE OF data ON sessions BEGIN DELETE FROM transcript_fts WHERE rowid=(SELECT rowid FROM indexed_sessions WHERE id=new.id); DELETE FROM indexed_sessions WHERE id=new.id; END;
 CREATE TABLE IF NOT EXISTS agent_originals(source TEXT,id TEXT,row TEXT NOT NULL,PRIMARY KEY(source,id));
 CREATE TABLE IF NOT EXISTS source_state(id TEXT PRIMARY KEY,missing INTEGER);
 CREATE TABLE IF NOT EXISTS file_stamps(path TEXT PRIMARY KEY,stamp TEXT,id TEXT);
 CREATE INDEX IF NOT EXISTS recent_sessions ON sessions(updated_at DESC,id DESC);`);
    // Keep routing and list data separate from transcripts. SQL triggers also cover
    // restore, repricing and writes from a second app process.
    const projection = (prefix: string) =>
      `${prefix}id,coalesce(json_extract(${prefix}data,'$.archived'),0),coalesce(json_extract(${prefix}data,'$.pinned'),0),json_extract(${prefix}data,'$.revision'),json_set(${prefix}data,'$.events',json('[]'))`;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS session_catalog(id TEXT PRIMARY KEY,archived INTEGER,pinned INTEGER,revision TEXT,summary TEXT);
    CREATE INDEX IF NOT EXISTS catalog_clock ON session_catalog(id,archived,pinned,revision);
    CREATE INDEX IF NOT EXISTS session_clock ON sessions(updated_at DESC,id DESC,provider,project);
    CREATE TRIGGER IF NOT EXISTS catalog_insert AFTER INSERT ON sessions BEGIN INSERT OR REPLACE INTO session_catalog VALUES(${projection('new.')}); END;
    CREATE TRIGGER IF NOT EXISTS catalog_update AFTER UPDATE OF data ON sessions BEGIN INSERT OR REPLACE INTO session_catalog VALUES(${projection('new.')}); END;
    CREATE TRIGGER IF NOT EXISTS catalog_remove AFTER DELETE ON sessions BEGIN DELETE FROM session_catalog WHERE id=old.id; END;
    INSERT OR IGNORE INTO session_catalog SELECT ${projection('')} FROM sessions WHERE id NOT IN (SELECT id FROM session_catalog);`);
    const pending = path.join(this.dir, 'restore.json');
    if (existsSync(pending)) {
      try {
        const name = JSON.parse(readFileSync(pending, 'utf8'));
        this.restore(name);
        unlinkSync(pending);
        if (existsSync(pending + '.failed')) unlinkSync(pending + '.failed');
      } catch {
        renameSync(pending, pending + '.failed');
      }
    }
    this.db.exec(`INSERT OR IGNORE INTO file_stamps
 SELECT json_extract(data,'$.sourcePath'),'',id FROM sessions
 WHERE json_extract(data,'$.sourcePath') LIKE '%.jsonl' AND NOT EXISTS(SELECT 1 FROM file_stamps LIMIT 1)`);
  }
  rebuild() {
    this.db.exec(
      "INSERT INTO archive_fts(rowid,body) SELECT rowid,json_extract(data,'$.text') FROM archive_events",
    );
  }
  // Index quiet transcripts incrementally. A pending or changed row is always searched directly.
  indexBatch() {
    const batch = this.db.prepare(
      'SELECT id,data FROM sessions WHERE updated_at<? AND id NOT IN (SELECT id FROM indexed_sessions) ORDER BY updated_at DESC LIMIT 12',
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const put = this.db.prepare('INSERT INTO indexed_sessions(id) VALUES(?)');
      const index = this.db.prepare(
        'INSERT OR REPLACE INTO transcript_fts(rowid,body) VALUES(?,?)',
      );
      for (const r of batch.all(Date.now() - 3600000)) {
        const s = JSON.parse(String(r.data)) as Session;
        index.run(put.run(s.id).lastInsertRowid, s.events.map((e) => e.text).join('\n'));
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** `reread`: `previous` comes from the source itself, not from what was stored of it. */
  retain(previous: Session, next: Session, reread = false) {
    const active = new Set(next.events.flatMap((e) => [e.id, e.legacyId]));
    // As the conversation tells repeats apart (`conversationEvents`): two agents may say the same.
    const signature = (e: OfficeEvent) =>
      JSON.stringify([e.at, e.kind, e.text, e.agent?.from, e.agent?.idle]);
    const signatures = new Set(next.events.map(signature));
    const put = this.db.prepare(
      'INSERT OR IGNORE INTO archive_events(rowid,session_id,event_id,at,data) VALUES(?,?,?,?,?)',
    );
    const fts = this.db.prepare('INSERT INTO archive_fts(rowid,body) VALUES(?,?)');
    // A record that holds another agent's message (`kind: 'agent'`): an older build kept all of
    // it as the person's request, and the upgrade (`migrateAgentRows`) had only its stored text,
    // which may stop before the person's words. Read again from its source it replaces those;
    // what was stored of it replaces only a notice's excerpt.
    const split = new Map<string, OfficeEvent[]>();
    for (const e of previous.events) if (e.kind === 'agent') split.set(recordId(e.id), []);
    for (const e of previous.events) split.get(recordId(e.id))?.push(e);
    // Read again, one the upgrade took for an agent's may be the person's after all.
    const taken = new Map<string, string[]>();
    if (reread) {
      const own = this.db.prepare(
        "SELECT event_id AS id FROM archive_events WHERE session_id=? AND event_id=? AND json_extract(data,'$.kind')='agent'",
      );
      // `<record>:agentN`: a range of the primary key.
      const parts = this.db.prepare(
        'SELECT event_id AS id FROM archive_events WHERE session_id=? AND event_id>=? AND event_id<?',
      );
      for (const e of previous.events) {
        const record = recordId(e.id);
        if ((e.kind !== 'user' && e.kind !== 'agent') || taken.has(record)) continue;
        const held = [
          ...own.all(previous.id, record),
          ...parts.all(previous.id, `${record}:agent0`, `${record}:agent:`),
        ].map((r) => String(r.id));
        if (!held.length) continue;
        taken.set(record, held);
        if (e.kind === 'user' && !split.has(record)) split.set(record, [e]);
      }
    }
    // New rows go after every place there was: one set free is kept for what replaces it.
    let last = Number(
      this.db.prepare('SELECT max(rowid) AS row FROM archive_events').get()?.row ?? 0,
    );
    const moments = new Set<number>();
    const free = new Map<string, number[]>();
    for (const [record, events] of split)
      free.set(
        record,
        this.replaced(previous.id, [record, ...(taken.get(record) ?? [])], events, reread),
      );
    for (const e of previous.events) {
      if (active.has(e.id) || signatures.has(signature(e))) continue;
      // In the place of what it replaces: events of one moment keep their order.
      const row = free.get(recordId(e.id))?.shift() ?? ++last;
      const r = put.run(row, previous.id, e.id, e.at, JSON.stringify(e));
      if (!r.changes) continue;
      fts.run(r.lastInsertRowid, e.text);
      if (split.has(recordId(e.id))) moments.add(e.at);
    }
    for (const at of moments) keepTogether(this.db, previous.id, at);
  }
  /** Takes out what the archive holds as `known` otherwise than in `events`; the places it had. */
  private replaced(sessionId: string, known: string[], events: OfficeEvent[], reread: boolean) {
    const now = new Map(events.map((e) => [e.id, JSON.stringify(e)]));
    const held = this.db.prepare(
      'SELECT rowid AS row,event_id AS id,data FROM archive_events WHERE session_id=? AND event_id=?',
    );
    const ids = new Set([...known, ...now.keys()]);
    const rows = [...ids].flatMap((id) => {
      const r = held.get(sessionId, id) as { row: number; id: string; data: string } | undefined;
      return r && now.get(r.id) !== r.data ? [r] : [];
    });
    const out = rows
      .filter((r) => reread || JSON.parse(r.data).sourceRef?.startsWith('notice:'))
      .map((r) => r.row)
      .sort((a, b) => a - b);
    for (const row of out) {
      this.db.prepare('DELETE FROM archive_fts WHERE rowid=?').run(row);
      this.db.prepare('DELETE FROM archive_events WHERE rowid=?').run(row);
    }
    return out;
  }
  history(id: string, limit = 2147483647, at = Number.MAX_SAFE_INTEGER, cursor?: string) {
    const anchor = cursor
      ? this.db
          .prepare('SELECT rowid,at FROM archive_events WHERE session_id=? AND event_id=?')
          .get(id, cursor)
      : undefined;
    return this.db
      .prepare(
        'SELECT data FROM archive_events WHERE session_id=? AND (at,rowid)<=(?,?) ORDER BY at DESC,rowid DESC LIMIT ?',
      )
      .all(id, anchor?.at ?? at, anchor?.rowid ?? Number.MAX_SAFE_INTEGER, limit)
      .reverse()
      .map((r) => JSON.parse(String(r.data)) as Session['events'][number]);
  }
  clean() {
    this.db
      .prepare(
        "DELETE FROM notices WHERE json_extract(data,'$.seenAt')<? AND json_extract(data,'$.kind') NOT IN ('attention','error','reply')",
      )
      .run(Date.now() - 30 * day);
    this.db.exec('PRAGMA optimize');
  }
  report(p: Preferences, group: 'day' | 'month' | 'project') {
    const scalar = (sql: string) => Number(Object.values(this.db.prepare(sql).get()!)[0]);
    const groups = new Map<string, number>(),
      seen = new Set<string>();
    let duplicates = 0;
    for (const row of this.db
      .prepare(
        'SELECT l.session_id,l.entry_id,l.data,s.project FROM usage_ledger l LEFT JOIN sessions s ON s.id=l.session_id ORDER BY l.session_id',
      )
      .iterate()) {
      const provider = String(row.session_id).split(':')[0];
      if (
        !p.enabledProviders.some((v) => v === provider) ||
        p.excludedProjects.includes(String(row.project)) ||
        (!row.project && p.excludedProjects.length)
      )
        continue;
      const entry = JSON.parse(String(row.data)) as UsageEntry;
      if (/^(response:|msg_|message:msg_)/.test(entry.id)) {
        const key = provider + ':' + entry.id;
        if (seen.has(key)) {
          duplicates++;
          continue;
        }
        seen.add(key);
      }
      const date = new Date(entry.at);
      if (!Number.isFinite(date.valueOf())) continue;
      const key =
        group === 'project'
          ? String(row.project ?? m().office.storage.unknown)
          : new Date(entry.at - date.getTimezoneOffset() * 60000)
              .toISOString()
              .slice(0, group === 'day' ? 10 : 7);
      groups.set(key, (groups.get(key) ?? 0) + entryTokens(entry));
    }
    const files = this.files();
    return {
      restoreFailed: existsSync(path.join(this.dir, 'restore.json.failed')),
      dir: this.dir,
      files,
      backupBytes: files.reduce((v, n) => v + statSync(path.join(this.dir, n)).size, 0),
      bytes: scalar('PRAGMA page_count') * scalar('PRAGMA page_size'),
      sizes: ['sessions', 'notices', 'usage_ledger', 'personal'].map((table) =>
        scalar('SELECT coalesce(sum(length(cast(data AS blob))),0) FROM ' + table),
      ),
      missing: scalar('SELECT count(*) FROM source_state WHERE missing=1'),
      detached: ['personal', 'usage_ledger', 'notices'].map((t, i) =>
        scalar(
          `SELECT count(distinct a.${i ? 'session_id' : 'id'}) FROM ${t} a LEFT JOIN sessions s ON s.id=a.${i ? 'session_id' : 'id'} WHERE s.id IS NULL`,
        ),
      ),
      duplicates,
      usage: p.privacy
        ? []
        : [...groups]
            .map(([key, tokens]) => ({ key, tokens }))
            .sort((a, b) =>
              group === 'project' ? b.tokens - a.tokens : b.key.localeCompare(a.key),
            ),
    };
  }
}
