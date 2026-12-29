import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { demoSnapshot } from '../src/lib/demo.js';
import { paletteRecords, paletteSessions, paletteTitled } from '../src/shared/palette.js';
import { awayList } from '../src/shared/dock-plus.js';
import {
  highlightParts,
  indexQuery,
  MATCH,
  matchReveals,
  matchTier,
  NAME_COLUMNS,
  rankGroups,
  rankSessions,
  recordLine,
  searchExcerpt,
  searchNorm,
  titledFirst,
  matchRanges,
  phraseRanges,
  searchHead,
  SEARCH_CHARS,
} from '../src/shared/search-match.js';
import { redactionPlaceholders } from '../src/shared/canonical.js';
import type { SearchHit, Session } from '../src/shared/types.js';

const base = demoSnapshot().sessions[0];
const mk = (id: string, over: Partial<Session> = {}): Session => ({
  ...base,
  id,
  title: `작업 ${id}`,
  alias: '',
  project: 'agent',
  provider: 'claude',
  updatedAt: 1000,
  status: 'leave',
  pinned: false,
  events: [],
  notes: '',
  area: undefined,
  workspace: undefined,
  actor: undefined,
  resident: undefined,
  remote: undefined,
  attachedTo: undefined,
  relation: undefined,
  ...over,
});
const ids = (list: readonly Session[]) => list.map((s) => s.id);
const marked = (text: string, q: string) =>
  highlightParts(text, q)
    .map((p) => (p.hit ? `[${p.text}]` : p.text))
    .join('');
const Q = '운영 모니터링';

test('a session matches by how well: title, then its places, then the provider', () => {
  const tier = (over: Partial<Session>, q = Q) => matchTier(mk('x', over), searchNorm(q));
  assert.equal(tier({ title: '운영 모니터링' }), MATCH.exact);
  assert.equal(tier({ title: '운영  모니터링 화면' }), MATCH.prefix);
  assert.equal(tier({ title: '푸드샷 운영 모니터링' }), MATCH.phrase);
  assert.equal(tier({ title: '모니터링 서버 운영' }), MATCH.words);
  assert.equal(tier({ title: '화면', project: '운영 모니터링' }), MATCH.place);
  assert.equal(tier({ title: '모니터링', project: '운영' }), MATCH.spread);
  assert.equal(tier({ title: '운영' }, '운영 claude'), MATCH.provider);
  assert.equal(tier({ title: '운영' }), null);
  // The alias is the name shown; the title behind it still counts as a title.
  assert.equal(tier({ title: '화면', alias: '운영 모니터링' }), MATCH.exact);
  assert.equal(tier({ title: '운영 모니터링', alias: '네모' }), MATCH.exact);
});

test('case and composed/decomposed Korean do not matter, for matches and marks', () => {
  const nfd = '푸드샷 운영 모니터링 API'.normalize('NFD');
  assert.equal(matchTier(mk('x', { title: nfd }), searchNorm(Q)), MATCH.phrase);
  assert.equal(matchTier(mk('x', { title: 'API 점검' }), searchNorm('api')), MATCH.prefix);
  assert.equal(marked(nfd, 'api'), `${'푸드샷 운영 모니터링 '.normalize('NFD')}[API]`);
  assert.equal(marked(nfd, Q).normalize('NFC'), '푸드샷 [운영 모니터링] API');
  assert.equal(marked('푸드샷 운영 모니터링', Q.normalize('NFD')), '푸드샷 [운영 모니터링]');
  // Never the first half of a decomposed syllable.
  assert.equal(marked('각'.normalize('NFD'), '가'), '각'.normalize('NFD'));
});

test('marks the words as typed, else each word; markup and symbols are plain text', () => {
  assert.equal(marked('운영\n모니터링 · 운영', Q), '[운영\n모니터링] · 운영');
  assert.equal(marked('모니터링 서버 운영', Q), '[모니터링] 서버 [운영]');
  assert.equal(marked('a.c abc (x)', 'a.c'), '[a.c] abc (x)');
  assert.equal(marked('<b>a-b</b> C++', '<b> c++'), '[<b>]a-b</b> [C++]');
  assert.equal(marked('그대로', ''), '그대로');
  assert.equal(marked('', 'x'), '');
});

test('typing ranks by match before the list is cut; triage and recency break ties', () => {
  const weak = Array.from({ length: 30 }, (_, i) =>
    mk(`weak-${i}`, {
      project: '운영 모니터링',
      status: 'call',
      updatedAt: 10_000 + i,
    }),
  );
  const titled = mk('titled', { title: '푸드샷 운영 모니터링', updatedAt: 1 });
  const exact = mk('exact', { title: '운영 모니터링', updatedAt: 0 });
  const all = [...weak, titled, exact];
  for (const order of ['office', 'recent'] as const) {
    const found = ids(paletteSessions(all, [], Q, false, order));
    assert.deepEqual(found.slice(0, 3), ['exact', 'titled', 'weak-29'], order);
    assert.equal(found.length, order === 'office' ? 8 : 20);
  }
  // Nothing typed: as before, who needs the person or the latest.
  assert.equal(paletteSessions(all, [], '', false, 'office')[0].id, 'weak-29');
  assert.equal(paletteSessions(all, [], '', false, 'recent')[0].id, 'weak-29');
});

test('hidden content is searched by provider only, and a recorded title does not slip in', () => {
  const titled = mk('t', { title: Q });
  assert.deepEqual(paletteSessions([titled], [], Q, true, 'office', undefined, [titled]), []);
  assert.deepEqual(rankSessions([titled], Q, true), []);
  assert.deepEqual(ids(rankSessions([titled], 'claude', true)), ['t']);
});

test('a title only the record search knows joins the colleagues, above weaker matches', () => {
  const place = mk('place', { project: Q, updatedAt: 9000 });
  const same = mk('same', { title: `푸드샷 ${Q}`, updatedAt: 1 });
  const old = mk('old', { title: `예전 ${Q}`, updatedAt: 500, archived: true });
  const body = mk('body', { updatedAt: 9999 });
  const hit = (session: Session, eventId: string | null, snippet = Q): SearchHit => ({
    session,
    eventId,
    snippet,
  });
  const hits = [
    hit(old, null, old.title),
    hit(same, null, same.title),
    ...Array.from({ length: 7 }, (_, i) => hit(mk(`b${i}`), `e${i}`)),
    hit(body, 'e'),
  ];
  const listed = [place, same, body];
  const titled = paletteTitled(hits, listed, Q);
  assert.deepEqual(ids(titled), ['old']);
  // Another computer's office is open: this one's records stay records.
  assert.deepEqual(paletteTitled(hits, listed, Q, 'other-office'), []);
  assert.deepEqual(ids(paletteTitled(hits, listed, Q, 'local')), ['old']);
  const people = paletteSessions(listed, [], Q, false, 'office', undefined, titled);
  // An equal match that arrives later does not push away what was already first.
  assert.deepEqual(ids(people), ['same', 'old', 'place']);
  const records = paletteRecords(hits, people);
  assert.equal(records.length, 5);
  assert.ok(
    records.every((h) => h.eventId !== null),
    'titles already above are not repeated',
  );
});

test('a colleague of several runs is one row, by whichever run has the title', () => {
  const resident = (id: string, runs: string[], over: Partial<Session> = {}) =>
    mk(id, {
      ...over,
      resident: { key: id, name: '당근', sessionIds: runs, activeCount: 0, backgroundCount: 0 },
    });
  const hits = ['r2', 'r3'].map((id) => ({
    session: mk(id, { title: Q }),
    eventId: null,
    snippet: Q,
  }));
  const found = (s: Session) =>
    ids(paletteSessions([s], [], Q, false, 'recent', undefined, paletteTitled(hits, [s], Q)));
  assert.deepEqual(found(resident('r1', ['r1', 'r2', 'r3'], { project: Q })), ['r2']);
  assert.deepEqual(found(resident('r1', ['r1', 'r2', 'r3'], { title: `새 ${Q}` })), ['r1']);
});

test('archived runs of one actor are one row, with or without the colleague in the office', () => {
  const actor = { id: 'carrot', name: '당근' } as Session['actor'];
  const hits = ['a1', 'a2'].map((id) => ({
    session: mk(id, { title: Q, actor }),
    eventId: null,
    snippet: Q,
  }));
  assert.deepEqual(ids(paletteTitled(hits, [], Q)), ['a1']);
  const live = mk('live', { project: Q, actor });
  const titled = paletteTitled(hits, [live], Q);
  assert.deepEqual(ids(paletteSessions([live], [], Q, false, 'office', undefined, titled)), ['a1']);
});

test('the index query keeps what a word always holds and every stored form of its Korean', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE VIRTUAL TABLE f USING fts5(body,tokenize='trigram')");
  const put = db.prepare('INSERT INTO f(rowid,body) VALUES(?,?)');
  const nfd = (s: string) => s.normalize('NFD');
  const partly = '문서함'.replace('함', '하\u11b7');
  [
    '/Users/team/문서함',
    `/Users/team/${nfd('문서함')}`,
    `/Users/team/${nfd('문')}서함`,
    `/Users/team/${partly}/x`,
    '/Users/team/other', // the shared folder alone is not enough
    '문서함', // nor the name alone
    '100% "문서함" OR *',
  ].forEach((body, i) => put.run(i + 1, body));
  const rows = (q: string) =>
    db
      .prepare('SELECT rowid AS id FROM f WHERE f MATCH ? ORDER BY rowid')
      .all(indexQuery(searchNorm(q))!)
      .map((r) => r.id);
  assert.deepEqual(rows('/Users/team/문서함'), [1, 2, 3, 4]);
  // Two quotes are too short to look up: the index may offer more, never less.
  assert.deepEqual(rows('"문서함"'), [1, 2, 3, 4, 6, 7]);
  assert.deepEqual(rows('/other 문서함'), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(indexQuery('monitor-1'), '("monitor-1")');
  assert.equal(indexQuery('운영 모니터링'), null);
  // Marks in another order, İ, a placeholder in the other language: never ruled out.
  const others = [
    '/Users/team/Tê\u0323p',
    '/Users/team/문서함/İstanbul',
    '테스트용_API_KEY=[숨김]',
  ];
  others.forEach((body, i) => put.run(i + 20, body));
  assert.deepEqual(rows('/Users/team/tệp').includes(20), true);
  assert.deepEqual(rows('/Users/team/문서함/İstanbul').includes(21), true);
  assert.deepEqual(rows('테스트용_API_KEY=[hidden]'), [22]);
  assert.equal(indexQuery('[hidden]'), null);
  // However long the word, a bounded question.
  assert.ok(indexQuery('각'.repeat(200))!.split(' OR ').length <= 27);
  db.close();
  assert.equal(marked(`${partly} 정리`, '문서함'), `[${partly}] 정리`);
  assert.equal(marked('أَهْلًا', 'أَهْلًا'), '[أَهْلًا]');
  // 가 + ᆨ is 각, not 가.
  assert.equal(marked('가\u11a8나다', '가'), '가\u11a8나다');
  assert.equal(marked('가\u11a8나다', '각나다'), '[가\u11a8나다]');
});

test('only the app’s own placeholders are left out of the index query, whole or in part', () => {
  assert.equal(indexQuery('[error]'), '("[error]")');
  assert.equal(indexQuery('[todo]'), '("[todo]")');
  assert.equal(indexQuery('list[index]'), '("list[index]")');
  for (const placeholder of redactionPlaceholders())
    for (const word of searchNorm(placeholder).split(' ')) {
      if (word.startsWith('[')) {
        assert.equal(indexQuery(word), null, word);
        assert.equal(indexQuery(`api_key=${word}`), '("api_key=")', word);
        assert.equal(indexQuery(`api_key=${word.slice(0, 3)}`), '("api_key=")', word);
      }
      if (word.endsWith(']')) assert.equal(indexQuery(word.slice(-3)), null, word);
    }
});

test('a character changed by the mark after it is not marked, nor centred on', () => {
  const other = 'Tê\u0323p';
  assert.equal(marked(other, 'Tê'), other);
  assert.equal(marked(`${other} rồi Tê`, 'Tê'), `${other} rồi [Tê]`);
  assert.match(searchExcerpt(`${other} ${'x '.repeat(60)}Tê đây`, 'Tê', 40), /Tê đây$/);
  // Marks typed in the query, or that leave the letter as it is, still count.
  assert.equal(marked('أَهْلًا', 'أَهْلًا'), '[أَهْلًا]');
  assert.equal(marked('أَهْلًا', 'أ'), '[أ]َهْلًا');
});

test('a long match is kept whole when it fits the excerpt', () => {
  const token = 'x'.repeat(70);
  const line = searchExcerpt(`${'앞말 '.repeat(20)}${token} 뒷말 이어짐`, token, 80);
  assert.ok(line.includes(token));
  assert.ok(highlightParts(line, token).some((p) => p.hit));
  assert.match(
    matchReveals(mk('x', { title: `${'앞말 '.repeat(20)}${token}` }), token)[0],
    /x{70}/,
  );
});

test('a pasted text is looked for by its beginning and never refused', () => {
  const korean = '가나다라마바사아자차각난닫랄맘밥삿앙잦찾'.repeat(1000);
  for (const long of [korean, `${'힣 '.repeat(9000)}`, '(['.repeat(9000), '😀é'.repeat(9000)]) {
    assert.doesNotThrow(() => matchRanges('짧은 글', long));
    const head = searchHead(searchNorm(long));
    assert.ok(head.length <= SEARCH_CHARS * 2);
    assert.deepEqual(phraseRanges(`앞 ${head} 뒤`, long), [[2, 2 + head.length]]);
    assert.deepEqual(matchRanges(`앞 ${head} 뒤`, long), [[2, 2 + head.length]]);
  }
  assert.equal(searchHead('짧은 글'), '짧은 글');
});

test('groups keep their rows together, the best match first', () => {
  const groups = [
    { key: 'a', sessions: [mk('a1', { project: Q }), mk('a2', { project: Q })] },
    { key: 'b', sessions: [mk('b1', { project: Q }), mk('b2', { title: Q })] },
  ];
  const ranked = rankGroups(groups, Q);
  assert.deepEqual(
    ranked.map((g) => [g.key, ids(g.sessions)]),
    [
      ['b', ['b2', 'b1']],
      ['a', ['a1', 'a2']],
    ],
  );
  assert.deepEqual(rankGroups(groups, ' '), groups);
  assert.deepEqual(
    rankGroups([{ key: 'gone', sessions: [mk('x')] }, groups[0]], Q).map((g) => g.key),
    ['a'],
    'a group left without a match is not drawn',
  );
  assert.deepEqual(ids(awayList([groups[0].sessions[0], groups[1].sessions[1]], Q)), ['b2', 'a1']);
  assert.deepEqual(ids(titledFirst([mk('x'), mk('t', { title: Q })], Q)), ['t', 'x']);
});

test('a row adds the matching field it does not show', () => {
  assert.deepEqual(matchReveals(mk('x', { title: Q }), Q), []);
  assert.deepEqual(matchReveals(mk('x', { title: Q, alias: '네모' }), Q), [Q]);
  assert.deepEqual(
    matchReveals(mk('x', { title: '운영', alias: '네모', project: '모니터링' }), Q),
    ['운영'],
  );
  assert.deepEqual(matchReveals(mk('x'), 'claude'), ['Claude Code']);
  const wide = mk('x', { title: `${'W'.repeat(46)}Fix` });
  assert.equal(matchReveals(wide, 'fix').length, 1);
  assert.equal(matchReveals(mk('x', { title: `${'a'.repeat(30)} fix` }), 'fix').length, 0);
  assert.equal(
    matchReveals(mk('x', { title: `${'a'.repeat(30)} fix` }), 'fix', NAME_COLUMNS.list).length,
    1,
  );
  // Words far apart in one title: the one out of sight is what the row adds.
  const apart = mk('x', { title: `alpha ${'z'.repeat(100)} beta` });
  assert.equal(matchReveals(apart, 'alpha beta').length, 1);
  assert.match(matchReveals(apart, 'alpha beta')[0], /beta$/);
  // Past what a row shows of a long name: the part that matched.
  const long = mk('x', { title: `${'아주 긴 제목 '.repeat(12)}${Q}` });
  assert.match(matchReveals(long, Q)[0], /^….*운영 모니터링$/);
});

test('snippets are cut around the match, never through a character', () => {
  const text = `${'앞말 '.repeat(60)}${Q}${' 뒷말'.repeat(60)}`;
  const line = searchExcerpt(text, Q, 60);
  assert.ok(line.startsWith('…') && line.endsWith('…'));
  assert.ok(line.indexOf(Q) >= 0 && line.indexOf(Q) <= 20);
  assert.equal(searchExcerpt('짧은 글', '없음'), '짧은 글');
  assert.doesNotMatch(
    searchExcerpt(`${'😀'.repeat(40)}${Q}`, Q, 30, 15),
    /[\ud800-\udfff](?<!\p{Extended_Pictographic})/u,
  );
  assert.equal(recordLine(`## 제목\n**${Q}** 확인`, Q), `제목 ${Q} 확인`);
  assert.match(
    recordLine('deploy instructions:\n```\ndeploy production\n```', 'deploy production'),
    /deploy production/,
  );
  assert.equal(recordLine('## 제목\n본문', ''), '제목 본문');
  // Only the code block holds it: show the source rather than a line without the match.
  assert.match(recordLine('설명\n```\nconst monitor = 1\n```', 'monitor'), /const monitor/);
});
