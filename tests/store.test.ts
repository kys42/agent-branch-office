import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OfficeStore } from '../server/store.js';
import { OfficeService } from '../server/service.js';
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
test('Memory filters the full visible history before either cap, including archived notes', () =>
  fixture((s) => {
    const now = Date.now();
    const rows = Array.from({ length: 56 }, (_, i) => ({
      ...session('r' + i),
      updatedAt: now - i * 1000,
    }));
    s.upsert(rows, 'codex');
    const oldest = rows[55];
    s.patch(oldest.id, { notes: '모서리 확인', archived: true });
    s.patch(rows[1].id, { notes: '  ' });
    for (const [query, cap] of [
      ['', 40],
      ['로그인', 50],
    ] as const) {
      const all = s.searchPage({ query });
      assert.equal(all.more, true);
      assert.equal(all.hits.length, cap);
      assert.equal(all.hits[0].session.id, rows[0].id);
      assert.ok(!all.hits.some((h) => h.session.id === oldest.id));
      assert.deepEqual(s.search(query), all.hits, 'palette and MCP keep the array contract');
      const noted = s.searchPage({ query, provider: 'codex', notesOnly: true });
      assert.equal(noted.more, false);
      assert.deepEqual(
        noted.hits.map((h) => h.session.id),
        [oldest.id],
      );
      assert.deepEqual(s.searchPage({ query, provider: 'claude', notesOnly: true }), {
        hits: [],
        more: false,
      });
    }
    assert.equal(s.searchPage({ query: '로그인 모서리', notesOnly: true }).hits.length, 1);
    s.preferences({ excludedProjects: ['project'] });
    assert.deepEqual(s.searchPage({ query: '모서리', notesOnly: true }), { hits: [], more: false });
  }));
test('Memory reports more only for an additional matching record (40/41, 50/51)', () =>
  fixture((s) => {
    const rows = Array.from({ length: 51 }, (_, i) => session('r' + i));
    s.upsert(rows, 'codex');
    for (let i = 0; i < rows.length; i++) {
      s.patch(rows[i].id, { notes: '보관' });
      const n = i + 1;
      if (![40, 41, 50, 51].includes(n)) continue;
      for (const [query, cap] of [
        ['  ', 40],
        ['로그인', 50],
      ] as const) {
        const { hits, more } = s.searchPage({ query, notesOnly: true });
        assert.equal(hits.length, Math.min(n, cap));
        assert.equal(more, n > cap, n + ' matching notes, cap ' + cap);
      }
    }
  }));
test('Memory RPC validates its query and keeps the existing search RPC unchanged', async () => {
  const d = await mkdtemp(path.join(os.tmpdir(), 'office-memory-'));
  const svc = new OfficeService(path.join(d, 'data'), d);
  try {
    const a = session();
    svc.store.upsert([a], 'codex');
    assert.deepEqual(await svc.call('searchPage', [{ query: '', notesOnly: true }]), {
      hits: [],
      more: false,
    });
    svc.store.patch(a.id, { notes: '메모' });
    const query = { query: '재시도', provider: 'codex', notesOnly: true };
    assert.deepEqual(await svc.call('searchPage', [query]), {
      hits: await svc.call('search', ['재시도', 'codex']),
      more: false,
    });
    for (const invalid of [
      { notesOnly: 'true' },
      { provider: 'other' },
      { query: 'x'.repeat(201) },
    ])
      await assert.rejects(svc.call('searchPage', [{ ...query, ...invalid }]));
  } finally {
    await svc.stop();
    await rm(d, { recursive: true });
  }
});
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
test('Source disappearance removes search content without changing other providers', () =>
  fixture((s) => {
    const a = session();
    s.upsert([a], 'codex');
    s.upsert([], 'codex');
    assert.equal(s.list().length, 0);
    assert.equal(s.search('로그인').length, 0);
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
