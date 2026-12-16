import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, utimes, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OfficeStore } from '../server/store.js';
import { OfficeService } from '../server/service.js';
import { parseRecords } from '../server/adapters/normalize.js';

const old = Date.now() - 12 * 86400000;
function records(id: string, text: string) {
  return [
    {
      type: 'session_meta',
      timestamp: new Date(old).toISOString(),
      payload: { id, cwd: '/sample' },
    },
    {
      type: 'event_msg',
      timestamp: new Date(old + 1000).toISOString(),
      payload: { type: 'user_message', message: text },
    },
  ];
}
const session = (id: string) =>
  parseRecords(records(id, '과거대화 검색어 ' + id), {
    provider: 'codex',
    sourcePath: '/sample/' + id + '.jsonl',
    mtime: old,
  });
async function fixture(t: import('node:test').TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'archive-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
test('Archive keeps searchable pages and personal data across backup and restart', async (t) => {
  const dir = await fixture(t);
  let store = new OfficeStore(dir);
  t.after(() => store.close());
  const rows = Array.from({ length: 56 }, (_, i) => session('sample-' + i));
  const first = rows[0];
  store.upsert(rows, 'codex');
  store.patch(first.id, { notes: '후속확인', favorite: true, archived: true });
  for (let i = 0; i < 6; i++) store.archive.indexBatch();
  assert.equal(store.search('검색어').length, 50);
  assert.equal(store.search('검색어', undefined, 'ko', { offset: 50 }).length, 6);
  assert.equal(store.search('과거대화', undefined, 'ko', { notesOnly: true }).length, 1);
  store.upsert([{ ...first, revision: 'slid', events: [] }], 'codex');
  assert.equal(store.search('과거대화 sample-0').length, 1);
  assert.ok(store.detail(first.id).events.some((e) => e.text.includes('과거대화')));
  assert.equal(store.noticeList().length, 0);
  store.archive.backup('manual');
  const name = store.archive.files()[0];
  assert.throws(() => store.archive.schedule('../outside.sqlite'));
  store.archive.schedule(name);
  store.patch(first.id, { notes: 'changed', favorite: false });
  store.close();
  store = new OfficeStore(dir);
  assert.equal(store.get(first.id).notes, '후속확인');
  assert.equal(store.get(first.id).favorite, true);
  assert.equal(store.search('과거대화 sample-0').length, 1);
  assert.ok(store.archive.files().some((f) => f.startsWith('before-')));
  store.preferences({ excludedProjects: [first.project] });
  assert.equal(store.search('과거대화').length, 0);
});
test('Backfill keeps old sessions through source removal and recovery', async (t) => {
  const dir = await fixture(t),
    root = path.join(dir, 'sessions');
  await mkdir(root);
  const service = new OfficeService(path.join(dir, 'data'), dir);
  t.after(() => service.stop());
  service.roots.codex = root;
  service.store.preferences({ enabledProviders: ['codex'], maxSessions: 10 });
  const paths = [];
  for (let i = 0; i < 60; i++) {
    const id = '01a102c7-f8f8-71a0-82a0-' + String(i).padStart(12, '0');
    const f = path.join(root, 'rollout-' + id + '.jsonl');
    paths.push(f);
    await writeFile(
      f,
      records(id, '백필 ' + i)
        .map((x) => JSON.stringify(x))
        .join('\n') + '\n',
    );
    await utimes(f, old / 1000 + i, old / 1000 + i);
  }
  for (let i = 0; i < 6; i++) await service.refresh();
  assert.equal(service.store.list().length, 60);
  const reads = t.mock.method(service as any, 'readSession');
  await service.refresh();
  assert.equal(reads.mock.callCount(), 0);
  await rename(paths[0], paths[0] + '.moved');
  const snapshot = await service.refresh();
  assert.equal(snapshot.sessions.length, 0);
  assert.equal(snapshot.archiveCount, 60);
  const request = {
    project: '',
    kind: '',
    start: '',
    end: '',
    query: '',
    page: 0,
    provider: 'all',
    sort: 'recent',
  } as const;
  const page = service.store.archivePage(request);
  assert.equal(page.rows.length, 40);
  assert.equal(service.store.archivePage({ ...request, page: 1 }).rows.length, 20);
  assert.ok(page.rows.every((s) => !s.events.length));
  assert.equal(service.store.archivePage({ ...request, kind: 'missing' }).count, 1);
  await rename(paths[0] + '.moved', paths[0]);
  await service.refresh();
  assert.equal(service.store.archivePage({ ...request, kind: 'missing' }).count, 0);
  const id = paths[0].split('rollout-')[1].slice(0, -6);
  const newer = { ...records(id, '다시 시작')[1], timestamp: new Date().toISOString() };
  await writeFile(paths[0], JSON.stringify(newer) + '\n', { flag: 'a' });
  const resumed = await service.refresh();
  assert.equal(resumed.archiveCount, 59);
  assert.equal(resumed.sessions[0].zone, 'office');
  assert.equal(resumed.sessions[0].nativeId, id);
});
test('Reports count shared responses once and keep unread and important notices', async (t) => {
  const store = new OfficeStore(await fixture(t));
  t.after(() => store.close());
  const rows = [session('a'), session('b')];
  store.upsert(rows, 'codex');
  for (const s of rows)
    store.db.prepare('INSERT INTO usage_ledger VALUES(?,?,?)').run(
      s.id,
      'response:shared',
      JSON.stringify({
        id: 'response:shared',
        at: old,
        input: 4,
        output: 2,
        cached: 0,
        cacheWrite: 0,
        cacheWriteHour: 0,
      }),
    );
  const report = store.archive.report(store.preferences(), 'project');
  assert.equal(report.duplicates, 1);
  assert.equal(report.usage[0].tokens, 6);
  for (const [id, kind, seenAt] of [
    ['1', 'message', 1],
    ['2', 'error', 1],
    ['3', 'message', null],
  ] as const)
    store.db
      .prepare('INSERT INTO notices VALUES(?,?,?,?)')
      .run(
        id,
        rows[0].id,
        1,
        JSON.stringify({ id, kind, seenAt, at: 1, receivedAt: 1, sessionId: rows[0].id }),
      );
  store.archive.clean();
  assert.equal(store.db.prepare('SELECT count(*) n FROM notices').get()?.n, 2);
});
test('Initial JSONL import retains the beginning beyond the live 180 events', async (t) => {
  const dir = await fixture(t),
    root = path.join(dir, 'sessions');
  await mkdir(root);
  const service = new OfficeService(path.join(dir, 'data'), dir);
  t.after(() => service.stop());
  service.roots.codex = root;
  service.store.preferences({ enabledProviders: ['codex'] });
  const id = '01a102c7-f8f8-71a0-82a0-aaaa4defdf64';
  const messages = Array.from({ length: 225 }, (_, i) => ({
    ...records(id, '고유본문' + String(i).padStart(4, '0'))[1],
    timestamp: new Date(old + 1000 + i).toISOString(),
  }));
  await writeFile(
    path.join(root, 'rollout-' + id + '.jsonl'),
    [records(id, '')[0], ...messages].map((x) => JSON.stringify(x)).join('\n') + '\n',
  );
  const snapshot = await service.refresh();
  assert.equal(snapshot.archiveCount, 1);
  assert.equal(service.store.search('고유본문0002').length, 1);
  const detail = service.store.detail(service.store.list()[0].id, { limit: 400 });
  assert.equal(detail.events.length, 225);
  assert.match(detail.events[0].text, /0000/);
});
test('Version 5 migration protects personal data and backs up before indexing', async (t) => {
  const dir = await fixture(t);
  let store = new OfficeStore(dir);
  const s = session('old');
  store.upsert([s], 'codex');
  store.patch(s.id, { alias: '이전 이름' });
  store.db.exec('DROP TABLE archive_events; DELETE FROM file_stamps; PRAGMA user_version=5');
  store.close();
  store = new OfficeStore(dir);
  t.after(() => store.close());
  assert.equal(store.get(s.id).alias, '이전 이름');
  assert.equal(store.archive.files().filter((n) => n.startsWith('before-')).length, 1);
  assert.equal(
    store.db.prepare('SELECT id FROM file_stamps WHERE path=?').get(s.sourcePath)?.id,
    s.id,
  );
});
