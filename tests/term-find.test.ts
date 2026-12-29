import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findKey, findKeyLabel, findRows, rowReveals } from '../src/shared/term-find.js';
import type { KeyLike } from '../src/shared/term-keys.js';
import type { BuiltinSessionAgent, BuiltinSessionRow } from '../src/shared/term-list.js';

/** Finding a session in the terminal manager's list (#573). */

const row = (
  id: string,
  title: string,
  agent: Partial<BuiltinSessionAgent> | null = {},
  over: Partial<BuiltinSessionRow> = {},
) => ({
  title,
  row: {
    id,
    program: 'claude',
    cwd: '/Users/me/work/shop',
    agents: agent ? [{ id: `s-${id}`, name: title, provider: 'claude', ...agent }] : [],
    startedAt: 1,
    windowOpen: false,
    attached: 0,
    project: { key: 'repo:shop', name: 'shop' },
    ...over,
  } as BuiltinSessionRow,
});
const rows = [
  row('a', '결제 오류', { branch: 'fix/payment', said: '장바구니도 볼까요?' }),
  row('b', '장바구니 할인', { alias: '장바구니 할인', title: '쿠폰 계산' }),
  row('c', '색인 만들기', {}, { asleep: { at: 1 }, project: { key: 'repo:docs', name: 'docs' } }),
  row('d', 'npm run dev', null, { program: 'zsh', cwd: '/Users/me/work/shop/web' }),
];
const short = (p: string) => p.replace('/Users/me', '~');
const find = (query: string, hidden = false) => findRows(rows, query, hidden, { short });

test('a row is found by its names, project, branch, path, last message and program', () => {
  assert.deepEqual(find('결제').ids, ['a']);
  // The session's own title behind its nickname.
  assert.deepEqual(find('쿠폰').ids, ['b']);
  assert.deepEqual(find('docs').ids, ['c']);
  assert.deepEqual(find('fix/pay').ids, ['a']);
  assert.deepEqual(find('~/work/shop/web').ids, ['d']);
  assert.deepEqual(find('/Users/me/work/shop/w').ids, ['d']);
  assert.deepEqual(find('볼까요').ids, ['a']);
  assert.deepEqual(find('zsh').ids, ['d']);
  // Every word, wherever each is.
  assert.deepEqual(find('shop 볼까요').ids, ['a']);
  assert.deepEqual(find('없는 말'), { ids: [], best: null });
});

test('the list keeps its order; the best match is the one marked first', () => {
  // `a` says it in its message, `b` is named so.
  assert.deepEqual(find('장바구니'), { ids: ['a', 'b'], best: 'b' });
  assert.deepEqual(find('  '), { ids: ['a', 'b', 'c', 'd'], best: null });
});

test('the marked row stays listed when it matches no more, never as the best', () => {
  const now = rows.map((r) =>
    r.row.id === 'a' ? row('a', '결제 오류', { said: '마쳤어요.' }) : r,
  );
  assert.deepEqual(findRows(now, '장바구니', false, { keep: 'a' }), { ids: ['a', 'b'], best: 'b' });
  assert.deepEqual(findRows(now, '볼까요', false, { keep: 'a' }), { ids: ['a'], best: 'a' });
  assert.deepEqual(findRows(now, '볼까요', false, { keep: 'gone' }), { ids: [], best: null });
});

test('while screen content is hidden nothing is searched, not even ids or programs', () => {
  for (const query of ['결제', 'claude', 'a'])
    assert.deepEqual(find(query, true), { ids: ['a', 'b', 'c', 'd'], best: null });
});

test('a row says why it is listed when its lines do not', () => {
  const reveals = (i: number, query: string, shown: string[]) =>
    rowReveals(rows[i], query, shown, short);
  assert.deepEqual(reveals(0, '볼까요', ['결제 오류', 'shop']), ['장바구니도 볼까요?']);
  assert.deepEqual(reveals(3, 'shop/web', ['npm run dev', 'shop']), ['~/work/shop/web']);
  assert.deepEqual(reveals(0, '결제', ['결제 오류', 'shop']), []);
  // Cut off on its line.
  const long = row('e', '아주 긴 이름이라서 목록의 줄에서는 끝까지 보이지 않는 세션의 꼬리');
  assert.equal(rowReveals(long, '꼬리', [long.title], short).length, 1);
});

test('⌘P on a Mac; Ctrl+Shift+P elsewhere, where Ctrl+P is the shell’s', () => {
  const key = (over: Partial<KeyLike>): KeyLike => ({
    type: 'keydown',
    key: 'p',
    code: 'KeyP',
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...over,
  });
  assert.equal(findKey(key({ metaKey: true }), true), true);
  // The key by its place: a Korean layout types ㅔ there.
  assert.equal(findKey(key({ metaKey: true, key: 'ㅔ' }), true), true);
  assert.equal(findKey(key({ ctrlKey: true, shiftKey: true, key: 'P' }), false), true);
  for (const [over, mac] of [
    [{ ctrlKey: true }, false],
    [{ ctrlKey: true }, true],
    [{ metaKey: true }, false],
    [{ metaKey: true, shiftKey: true }, true],
    [{ metaKey: true, altKey: true }, true],
    [{ metaKey: true, isComposing: true }, true],
    [{ metaKey: true, type: 'keyup' }, true],
    [{ metaKey: true, code: 'KeyO', key: 'o' }, true],
    [{}, true],
  ] as const)
    assert.equal(findKey(key(over), mac), false, JSON.stringify([over, mac]));
  assert.deepEqual([findKeyLabel(true), findKeyLabel(false)], ['⌘P', 'Ctrl+Shift+P']);
});
