import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OfficeStore } from '../server/store.js';
import { parseRecords } from '../server/adapters/normalize.js';
import { setLocale } from '../src/shared/i18n/index.js';
// These tests assert the original Korean copy: pin the language so results never depend on the
// machine (services resolve `auto` through AGENT_OFFICE_LOCALE first).
process.env.AGENT_OFFICE_LOCALE = 'ko';
setLocale('ko');
async function fixture(fn: (s: OfficeStore) => void | Promise<void>) {
  const d = await mkdtemp(path.join(os.tmpdir(), 'office-store-'));
  const s = new OfficeStore(d);
  try {
    await fn(s);
  } finally {
    s.close();
    await rm(d, { recursive: true });
  }
}
function session(id = 'one', project = 'project') {
  return parseRecords(
    [
      { type: 'session_meta', payload: { id, cwd: '/test/' + project } },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '로그인 재시도 결정: 캐시를 5분으로 설정합니다.' }],
        },
      },
    ],
    { provider: 'codex', sourcePath: '/test/' + id + '.jsonl', mtime: Date.now() },
  );
}
test('Imports are idempotent; personal metadata survives source updates', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    s.patch(a.id, { alias: '네모', notes: '후속 테스트', pinned: true });
    s.upsert([a], 'codex');
    assert.equal(s.list().length, 1);
    assert.equal(s.get(a.id).alias, '네모');
    assert.equal(s.get(a.id).notes, '후속 테스트');
    assert.equal(s.get(a.id).pinned, true);
  }));
test('Search supports Korean substrings, punctuation, user notes and provider scope', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    assert.equal(s.search('재시도').length, 1);
    assert.equal(s.search('재시도', 'claude').length, 0);
    s.patch(a.id, { notes: '다음에는 모서리 확인' });
    assert.equal(s.search('모서리').length, 1);
    assert.deepEqual(s.search('" OR *'), []);
  }));
test('Search puts a matching title before any number of newer mentions, and shows the match', () =>
  fixture((s) => {
    const said = (id: string, at: number, text: string, title?: string) => ({
      ...session(id),
      updatedAt: at,
      ...(title ? { title } : {}),
      events: session(id).events.map((e) => ({ ...e, text })),
    });
    const now = Date.now();
    const mentions = Array.from({ length: 60 }, (_, i) =>
      said(`m${i}`, now - i, `${'앞말 '.repeat(100)}운영 모니터링 이야기`, `작업 ${i}`),
    );
    const titled = said('titled', now - 9e6, '다른 이야기', '푸드샷 운영 모니터링');
    // As macOS writes file names: Korean in pieces.
    const pieces = said('pieces', now - 8e6, '배포점검표 확인'.normalize('NFD'), '작업');
    s.upsert([...mentions, titled, pieces], 'codex');
    const hits = s.search('운영 모니터링');
    assert.equal(hits.length, 50);
    assert.equal(hits[0].session.id, titled.id);
    assert.match(hits[1].snippet, /운영 모니터링/);
    const next = s.search('운영 모니터링', undefined, 'ko', { offset: 50 });
    assert.equal(next.length, 11);
    assert.ok(!next.some((h) => h.session.id === titled.id));
    assert.equal(s.search('모니터링 운영')[0].session.id, titled.id);
    // Names hidden: the order says nothing about which title matched.
    s.preferences({ privacy: true });
    assert.equal(s.search('운영 모니터링')[0].session.id, mentions[0].id);
    s.preferences({ privacy: false });
    const mixed = `/작업/${'문서함'.normalize('NFD')}`;
    const both = said('both', now - 7e6, '', '경로');
    both.events = ['beta then alpha', 'alpha\nbeta', mixed].map((text, i) => ({
      ...both.events[0],
      id: `both-${i}`,
      text,
    }));
    s.upsert([both], 'codex');
    for (let i = 0; i < 6; i++) s.archive.indexBatch();
    assert.equal(s.search('alpha beta')[0].eventId, 'both-1');
    assert.equal(s.search(mixed)[0]?.eventId, 'both-2');
    assert.equal(s.search(mixed.normalize('NFC'))[0]?.eventId, 'both-2');
    assert.deepEqual(
      s.search('배포점검표').map((h) => h.session.id),
      [pieces.id],
    );
  }));
test('Excluded projects disappear from list, search, detail and handoff', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    s.preferences({ excludedProjects: ['project'] });
    assert.equal(s.list().length, 0);
    assert.equal(s.search('로그인').length, 0);
    assert.throws(() => s.get(a.id));
    assert.throws(() => s.handoff(a.id, a.revision));
  }));
test('Disabled providers are excluded in every query surface', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    s.preferences({ enabledProviders: ['claude'] });
    assert.equal(s.list().length, 0);
    assert.throws(() => s.get(a.id));
  }));
test('Stale handoff revisions are rejected and output states evidence limitations', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    assert.throws(() => s.handoff(a.id, 'old'), /변경/);
    const packet = s.handoff(a.id, a.revision);
    assert.ok(packet.markdown.includes('자동 검증 또는 AI 요약이 아닙니다'));
    assert.ok(packet.markdown.includes('로그인'));
  }));
test('Empty discovery keeps searchable history', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    s.upsert([], 'codex');
    assert.equal(s.list().length, 1);
    assert.equal(s.search('로그인').length, 1);
  }));
test('Archiving preserves history; explicit completion is independent from mood', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    s.patch(a.id, { archived: true, completed: true });
    const b = s.get(a.id);
    assert.equal(b.status, 'leave');
    assert.equal(b.completed, true);
    assert.equal(s.search('로그인').length, 1);
    s.patch(a.id, { archived: false });
    assert.equal(s.get(a.id).archived, false);
  }));
test('Hiding is stamped by the service, kept with personal metadata and all-or-nothing', () =>
  fixture((s) => {
    const a = session('a');
    const b = session('b');
    s.upsert([a, b], 'codex');
    s.patch(a.id, { alias: '네모' });
    s.veil([a.id, b.id], true, 1234);
    assert.equal(s.get(a.id).hiddenAt, 1234);
    assert.equal(s.get(a.id).alias, '네모', 'other personal fields survive');
    s.upsert([a, b], 'codex');
    assert.equal(s.get(a.id).hiddenAt, 1234, 'survives source updates');
    assert.throws(() => s.veil([b.id, 'codex:missing'], false));
    assert.equal(s.get(b.id).hiddenAt, 1234, 'a failed batch changes nothing');
    s.veil([a.id, b.id], false);
    assert.equal(s.get(a.id).hiddenAt, null);
    assert.equal(s.get(b.id).hiddenAt, null);
  }));
test('Pinning several colleagues is one all-or-nothing step that keeps other personal fields', () =>
  fixture((s) => {
    const a = session('a');
    const b = session('b');
    s.upsert([a, b], 'codex');
    s.patch(a.id, { alias: '네모', notes: '메모' });
    s.pin([a.id, b.id], true);
    assert.equal(s.get(a.id).pinned, true);
    assert.equal(s.get(b.id).pinned, true);
    assert.equal(s.get(a.id).alias, '네모', 'other personal fields survive');
    assert.equal(s.get(a.id).notes, '메모');
    s.upsert([a, b], 'codex');
    assert.equal(s.get(b.id).pinned, true, 'survives source updates');
    assert.throws(() => s.pin([a.id, 'codex:missing'], false));
    assert.equal(s.get(a.id).pinned, true, 'a failed batch changes nothing');
    s.pin([a.id, b.id], false);
    assert.equal(s.get(a.id).pinned, false);
    assert.equal(s.get(b.id).pinned, false);
  }));
test('Identities are read in one light query under the same visibility rules as detail', () =>
  fixture((s) => {
    const a = session('a');
    const b = session('b');
    const c = session('c', 'secret');
    s.upsert([a, b, c], 'codex');
    const identity = (x: typeof a) => ({
      id: x.id,
      provider: x.provider,
      nativeId: x.nativeId,
      sourcePath: x.sourcePath,
    });
    assert.deepEqual(
      s.identities([b.id, a.id, 'codex:missing', a.id]).sort((x, y) => x.id.localeCompare(y.id)),
      [identity(a), identity(b)],
      'only what was asked, once each, and nothing else of the session',
    );
    s.preferences({ excludedProjects: ['secret'] });
    assert.throws(() => s.get(c.id));
    assert.deepEqual(s.identities([c.id, a.id]), [identity(a)], 'excluded like detail');
    s.preferences({ excludedProjects: [], enabledProviders: ['claude'] });
    assert.deepEqual(s.identities([a.id, b.id, c.id]), [], 'disabled providers too');
    assert.deepEqual(s.identities([]), []);
  }));
test('A list reads the preferences once, not once per session', (t) =>
  fixture((s) => {
    s.upsert([session('a'), session('b'), session('c')], 'codex');
    const reads = t.mock.method(s, 'preferences');
    assert.equal(s.list().length, 3);
    assert.equal(reads.mock.callCount(), 1);
    s.get(session('a').id);
    assert.equal(reads.mock.callCount(), 2, 'a single read: once as well');
    s.pin([session('a').id, session('b').id], true);
    assert.equal(reads.mock.callCount(), 3, 'a batch: once for all of it');
  }));
