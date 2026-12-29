import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationGroups, messageShown } from '../src/shared/conversation.js';
import {
  FIND_BACK_PAGES,
  FIND_BACK_SIZE,
  READ_AT_MOST,
  findBack,
  findEntries,
  FindIndex,
  findStepKey,
  holdSpot,
  isFindKey,
  matchCount,
  newestSpot,
  olderSpot,
  retypedSpot,
  showBack,
  spotIndex,
  stepSpot,
  type FindEntry,
  type FindSpot,
  type ReadBack,
} from '../src/shared/conversation-find.js';
import {
  detailPage,
  LOADED_EVENTS,
  type LoadedConversation,
} from '../src/shared/conversation-pages.js';
import { matchRanges, phraseRanges } from '../src/shared/search-match.js';
import { markdownText } from '../src/lib/markdown-text.js';
import { demoSnapshot } from '../src/lib/demo.js';
import type { OfficeEvent, Session } from '../src/shared/types.js';

const key = (code: string, over = {}) => ({
  key: '',
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});
const say = (id: string, text: string, over: Partial<OfficeEvent> = {}): OfficeEvent => ({
  id,
  kind: 'assistant',
  phase: 'final',
  at: Number(id.replace(/\D/g, '')),
  text,
  sourceRef: 'f',
  ...over,
});
const entry = (n: number, body: string, lead: string[] = []): FindEntry => ({
  key: `e${n}`,
  id: `e${n}`,
  at: n,
  lead,
  body,
});
const plain = () => new FindIndex((text) => text.split('\n'));

test('find keys: ⌘ on a Mac, Ctrl elsewhere, by the physical key; plain F is not one', () => {
  assert.equal(isFindKey(key('KeyF', { metaKey: true }), true), true);
  // A Korean layout reports another `key` for the same key.
  assert.equal(isFindKey(key('KeyF', { metaKey: true, key: 'ㄹ' }), true), true);
  assert.equal(isFindKey(key('KeyF', { ctrlKey: true }), false), true);
  for (const [over, mac] of [
    [{}, true],
    [{}, false],
    [{ ctrlKey: true }, true],
    [{ metaKey: true }, false],
    [{ metaKey: true, shiftKey: true }, true],
    [{ metaKey: true, altKey: true }, true],
    [{ metaKey: true, ctrlKey: true }, true],
    [{ metaKey: true, isComposing: true }, true],
  ] as const)
    assert.equal(isFindKey(key('KeyF', over), mac), false, JSON.stringify([over, mac]));
  assert.equal(findStepKey(key('KeyG', { metaKey: true }), true), 1);
  assert.equal(findStepKey(key('KeyG', { metaKey: true, shiftKey: true }), true), -1);
  assert.equal(findStepKey(key('KeyG', { ctrlKey: true, shiftKey: true }), false), -1);
  assert.equal(findStepKey(key('KeyG'), true), 0);
  assert.equal(findStepKey(key('KeyF', { metaKey: true }), true), 0);
});

test('phraseRanges finds the words as typed: any case, Korean in pieces, no single words', () => {
  assert.deepEqual(phraseRanges('Banana, banana', 'BANANA'), [
    [0, 6],
    [8, 14],
  ]);
  const pieces = '한글'.normalize('NFD');
  assert.deepEqual(phraseRanges(`쓴 ${pieces}`, '한글'), [[2, 2 + pieces.length]]);
  assert.deepEqual(phraseRanges('한글', pieces), [[0, 2]]);
  assert.deepEqual(phraseRanges('a.b (c)', '.b (c)'), [[1, 7]]);
  assert.deepEqual(phraseRanges('하나 그리고 둘', '하나 둘'), []);
  assert.deepEqual(phraseRanges('하나', ' '), []);
  // The app's search still marks each word when they are apart.
  assert.equal(matchRanges('하나 그리고 둘', '하나 둘').length, 2);
});

test('markdownText reads a message as its bubble shows it, a line per block', () => {
  const md = [
    '# 제목',
    '**굵게** 이어서 `code` [링크](https://example.com/x)',
    '다음 줄',
    '',
    '- 하나',
    '- 둘',
    '',
    '| 가 | 나 |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '![그림](https://example.com/a.png)',
    '',
    '```ts',
    'const a = 1;',
    '```',
    '',
    'A &amp; B <b>raw</b>',
  ].join('\n');
  assert.deepEqual(
    markdownText(md).map((l) => l.trim()),
    [
      '제목',
      '굵게 이어서 code 링크\n다음 줄',
      '하나',
      '둘',
      '가',
      '나',
      '1',
      '2',
      'const a = 1;',
      'A & B <b>raw</b>',
    ],
  );
  assert.deepEqual(markdownText(''), []);
  // The heading markdown adds over footnotes is for screen readers alone.
  const notes = markdownText('본문[^1]\n\n[^1]: 각주').join('\n');
  assert.match(notes, /각주/);
  assert.doesNotMatch(notes, /Footnotes/);
  // A file link shows its path where it cannot be opened.
  const link = '[보고서](/tmp/demo/notes.md) 참고';
  assert.deepEqual(markdownText(link), ['보고서 참고']);
  assert.deepEqual(markdownText(link, { paths: true }), ['보고서 /tmp/demo/notes.md 참고']);
});

test('entries are what the view shows, once each, with the lines above their words', () => {
  const events = [
    say('e1', '/review 이 PR', { kind: 'user', phase: undefined }),
    say('e2', '진행 메모', { phase: 'commentary' }),
    say('e3', 'ls', { kind: 'tool', phase: undefined }),
    say('e4', '끝'),
  ];
  const ids = (view: Parameters<typeof conversationGroups>[1]) =>
    findEntries(conversationGroups(events, view)).map((e) => e.id);
  assert.deepEqual(ids({ filter: 'all', tools: false, hideProgress: false }), ['e1', 'e2', 'e4']);
  assert.deepEqual(ids({ filter: 'all', tools: true, hideProgress: true }), ['e1', 'e3', 'e4']);
  assert.deepEqual(ids({ filter: 'reply', tools: true, hideProgress: false }), ['e4']);
  const [typed] = findEntries(
    conversationGroups(events, { filter: 'all', tools: false, hideProgress: false }),
    (id) => (id === 'e1' ? 'live:1' : id),
  );
  const shown = messageShown(events[0]);
  assert.equal(typed.key, 'live:1');
  assert.equal(typed.id, 'e1');
  assert.deepEqual(typed.lead, shown.command ? [shown.command] : []);
  assert.equal(typed.body, shown.body);
});

test('the index reads in turns, newest first, and reads a text once', () => {
  const entries = [entry(1, '바나나'), entry(2, '사과'), entry(3, '바나나 바나나', ['바나나 줄'])];
  const read: string[] = [];
  let clock = 0;
  const index = new FindIndex(
    (text) => {
      read.push(text);
      clock += 10;
      return [text];
    },
    () => clock,
  );
  assert.equal(index.readSome(entries, 5), false);
  assert.deepEqual(read, ['바나나 바나나']);
  assert.deepEqual(index.hits(entries, '바나나'), [{ key: 'e3', at: 3, count: 3 }]);
  assert.equal(index.readSome(entries, 100), true);
  assert.deepEqual(index.hits(entries, '바나나'), [
    { key: 'e1', at: 1, count: 1 },
    { key: 'e3', at: 3, count: 3 },
  ]);
  assert.deepEqual(index.hits(entries, '사과'), [{ key: 'e2', at: 2, count: 1 }]);
  assert.equal(index.readSome([...entries, entry(4, '포도')], 0), true);
  assert.deepEqual(read, ['바나나 바나나', '사과', '바나나', '포도']);
});

test('reading gets its share of the time, whatever the window does in between', () => {
  const entries = Array.from({ length: 400 }, (_, i) => entry(i, `말 ${i}`));
  /** Reads them all, 2 ms each, with `other` ms of something else after every turn. */
  const run = (other: (turn: number) => number) => {
    let clock = 0;
    let longest = 0;
    let turn = 0;
    const index = new FindIndex(
      (text) => ((clock += 2), [text]),
      () => clock,
    );
    for (;;) {
      const from = clock;
      const done = index.readSome(entries, 8);
      longest = Math.max(longest, clock - from);
      if (done) return { took: clock, longest };
      clock += other(turn++);
    }
  };
  const reading = 400 * 2;
  // A quick machine: short turns, so that typing stays smooth.
  assert.ok(run(() => 1).longest <= 10);
  // Marking and drawing take far longer than a turn: reading takes as long, up to a bound, so
  // the turns grow with the messages and not with what comes between.
  for (const slow of [30, 100, 300, 1000]) {
    const { took, longest } = run(() => slow);
    const turns = reading / Math.min(slow, READ_AT_MOST) + 2;
    assert.ok(took <= reading + turns * slow, `${slow}: ${took}`);
    assert.ok(longest <= Math.min(slow, READ_AT_MOST) + 2);
  }
  // Even then, and after the machine slept, the window is never held up for long.
  assert.ok(run(() => 5000).longest <= READ_AT_MOST + 2);
  assert.ok(run((turn) => (turn ? 1 : 3_600_000)).longest <= READ_AT_MOST + 2);
  // A new reading starts with a short turn, however long ago the last one ended.
  let clock = 0;
  const index = new FindIndex(
    (text) => ((clock += 2), [text]),
    () => clock,
  );
  assert.equal(index.readSome(entries.slice(0, 2), 8), true);
  clock += 60_000;
  const from = clock;
  assert.equal(index.readSome(entries, 8), false);
  assert.ok(clock - from <= 10);
});

test('texts gone from the conversation are let go of once they are many', () => {
  let reads = 0;
  const index = new FindIndex((text) => (reads++, [text]));
  const last = [entry(1, '남는 글')];
  index.readSome(last, Infinity);
  for (let i = 0; i <= FIND_BACK_PAGES * FIND_BACK_SIZE; i++)
    index.readSome([entry(2, `쓰는 중 ${i}`)], Infinity);
  index.tidy(last);
  const before = reads;
  index.readSome(last, Infinity);
  assert.equal(reads, before);
  index.readSome([entry(2, '쓰는 중 0')], Infinity);
  assert.equal(reads, before + 1);
});

const hits = [
  { key: 'a', at: 1, count: 2 },
  { key: 'b', at: 5, count: 1 },
  { key: 'c', at: 9, count: 3 },
];
const spot = (key: string, at: number, n: number): FindSpot => ({ key, at, n });

test('stepping starts at the newest, goes down with next and round at both ends', () => {
  assert.equal(matchCount(hits), 6);
  assert.deepEqual(newestSpot(hits), spot('c', 9, 2));
  assert.equal(spotIndex(hits, newestSpot(hits)), 5);
  assert.equal(spotIndex(hits, null), -1);
  const walk = (from: FindSpot, dir: 1 | -1) => {
    const seen: number[] = [];
    let at = from;
    for (let i = 0; i < 6; i++) {
      const next = stepSpot(hits, at, dir)!;
      at = next.spot;
      seen.push(next.wrapped ? -spotIndex(hits, at) : spotIndex(hits, at));
    }
    return seen;
  };
  assert.deepEqual(walk(spot('a', 1, 0), 1), [1, 2, 3, 4, 5, -0]);
  assert.deepEqual(walk(spot('c', 9, 2), -1), [4, 3, 2, 1, 0, -5]);
  assert.deepEqual(stepSpot(hits, null, 1), { spot: spot('c', 9, 2), wrapped: false });
  assert.equal(stepSpot([], spot('a', 1, 0), 1), null);
  const one = [{ key: 'a', at: 1, count: 1 }];
  assert.deepEqual(stepSpot(one, spot('a', 1, 0), -1), { spot: spot('a', 1, 0), wrapped: true });
});

test('the current match holds while the conversation changes', () => {
  const more = [{ key: 'z', at: 0, count: 1 }, ...hits, { key: 'd', at: 12, count: 4 }];
  assert.deepEqual(holdSpot(more, spot('b', 5, 0)), spot('b', 5, 0));
  assert.deepEqual(holdSpot(hits, spot('c', 9, 7)), spot('c', 9, 2));
  assert.deepEqual(holdSpot(hits, spot('gone', 6, 0)), spot('b', 5, 0));
  assert.deepEqual(holdSpot(hits, spot('gone', 0, 0)), spot('a', 1, 1));
  assert.equal(holdSpot([], spot('a', 1, 0)), null);
});

test('after earlier messages came in, the match right above is next', () => {
  assert.deepEqual(olderSpot(hits, spot('b', 5, 0)), spot('a', 1, 1));
  assert.deepEqual(olderSpot(hits, spot('c', 9, 1)), spot('c', 9, 0));
  assert.equal(olderSpot(hits, spot('a', 1, 0)), null);
  assert.deepEqual(olderSpot(hits, spot('', Infinity, 0)), spot('c', 9, 2));
});

test('more of the same words stay at the same place; other words start at the newest', () => {
  const index = plain();
  const entries = [
    entry(1, '바나나 껍질'),
    entry(2, '바나나 우유\n바나나 껍질'),
    entry(3, '바나나 우유'),
  ];
  index.readSome(entries, Infinity);
  const retype = (from: FindSpot, was: string, words: string) =>
    retypedSpot(index.hits(entries, words), from, {
      lines: index.lines(entries.find((e) => e.key === from.key)!),
      was,
      words,
    });
  assert.deepEqual(retype(spot('e2', 2, 0), '바나나', '바나나 우유'), spot('e2', 2, 0));
  assert.deepEqual(retype(spot('e2', 2, 0), '바나나 우유', '바나나'), spot('e2', 2, 0));
  // Its own words do not go on that way: the nearest one above.
  assert.deepEqual(retype(spot('e2', 2, 0), '바나나', '바나나 껍질'), spot('e1', 1, 0));
  assert.deepEqual(retype(spot('e1', 1, 0), '바나나', '우유'), spot('e3', 3, 0));
  assert.equal(retype(spot('e1', 1, 0), '바나나', '바나나 주스'), null);
});

test('new words go to a match only once every newer message was read', () => {
  let clock = 0;
  const index = new FindIndex(
    (text) => {
      clock += 10;
      return text.split('\n');
    },
    () => clock,
  );
  // The oldest is known to match by the line above its words, before anything was read.
  const entries = [
    entry(1, '인자', ['/바나나']),
    entry(2, '바나나'),
    entry(3, '셋'),
    entry(4, '넷'),
  ];
  const landing = (words: string, place: { spot: FindSpot; words: string } | null = null) =>
    index.landing(entries, index.hits(entries, words), words, place);
  assert.equal(index.readSome(entries, 5), false);
  assert.deepEqual(index.hits(entries, '바나나'), [{ key: 'e1', at: 1, count: 1 }]);
  assert.equal(landing('바나나'), null);
  index.readSome(entries, 5);
  assert.equal(landing('바나나'), null);
  // Its own message is read and all newer ones: the oldest is still unread, and does not matter.
  assert.equal(index.readSome(entries, 5), false);
  assert.deepEqual(landing('바나나'), spot('e2', 2, 0));
  // Typed on from a place: that none is above it is only known once all are read.
  const at = { spot: spot('e3', 3, 0), words: '셋' };
  const more = [entry(1, '하나, 셋넷'), entry(3, '셋'), entry(4, '셋넷')];
  const onward = new FindIndex(
    (text) => ((clock += 10), [text]),
    () => clock,
  );
  const go = () => onward.landing(more, onward.hits(more, '셋넷'), '셋넷', at);
  onward.readSome(more, 5);
  onward.readSome(more, 5);
  assert.equal(go(), null);
  onward.readSome(more, 5);
  assert.deepEqual(go(), spot('e1', 1, 0));
});

// ── Earlier pages ──

function record(n: number, words: Record<number, string> = {}) {
  const events = Array.from({ length: n }, (_, i) => say(`m${i}`, words[i] ?? `말 ${i}`));
  const s: Session = { ...demoSnapshot().sessions[0], events };
  const { olderEvents, newerEvents: _, notices = [], ...session } = detailPage(s);
  let view: LoadedConversation = { session, older: !!olderEvents, notices, paged: false };
  const kept: { current: ReadBack | null } = { current: null };
  const reads: string[] = [];
  const hooks = { onRead: () => {} };
  const back = (word: string, signal = new AbortController().signal) =>
    findBack({
      view: () => view,
      kept,
      detail: async (_id, page) => {
        reads.push(page.before!);
        hooks.onRead();
        return detailPage(s, page);
      },
      holds: async (page) => page.events.some((e) => e.text.includes(word)),
      signal,
    });
  return Object.assign(hooks, {
    back,
    events,
    kept,
    reads,
    view: () => view,
    set: (v: LoadedConversation) => (view = v),
  });
}

test('looking back shows nothing until a page holds the words, then every page up to it', async () => {
  const r = record(700, { 300: '먼옛날' });
  const found = await r.back('먼옛날');
  assert.equal(found.result, 'found');
  assert.deepEqual(r.reads, ['m660', 'm460']);
  assert.equal(r.view().session.events[0].id, 'm660');
  const shown = showBack(r.view(), found as Extract<typeof found, { result: 'found' }>);
  assert.equal(shown.session.events[0].id, 'm260');
  assert.ok(shown.session.events.some((e) => e.text === '먼옛날'));
  assert.equal(shown.older, true);
  // The conversation was read back by scrolling meanwhile: its pages are not put in twice.
  const moved = { ...r.view(), session: { ...r.view().session, events: [say('m9', '다른')] } };
  assert.equal(showBack(moved, found as Extract<typeof found, { result: 'found' }>), moved);
});

test('one press reads a bounded stretch; the next goes on to the beginning', async () => {
  const r = record(40 + FIND_BACK_PAGES * FIND_BACK_SIZE + 250);
  assert.deepEqual(await r.back('없는말'), {
    result: 'more',
    read: FIND_BACK_PAGES * FIND_BACK_SIZE,
  });
  assert.equal(r.reads.length, FIND_BACK_PAGES);
  assert.deepEqual(await r.back('없는말'), { result: 'end' });
  assert.equal(r.reads.length, FIND_BACK_PAGES + 2);
  assert.equal(new Set(r.reads).size, r.reads.length);
  // Known by now: nothing is read for it again.
  assert.deepEqual(await r.back('없는말'), { result: 'end' });
  assert.equal(r.reads.length, FIND_BACK_PAGES + 2);
});

test('however far back it looks, it keeps only what the card would show', async () => {
  const n = 5040;
  const r = record(n, { 130: '먼옛날' });
  let found: Awaited<ReturnType<typeof r.back>>;
  let most = 0;
  let presses = 0;
  do {
    found = await r.back('먼옛날');
    presses++;
    most = Math.max(most, r.kept.current!.pages.flatMap((p) => p.events).length);
    if (found.result === 'more')
      assert.equal(found.read, presses * FIND_BACK_PAGES * FIND_BACK_SIZE);
  } while (found.result === 'more');
  assert.equal(presses, 5);
  assert.ok(most <= LOADED_EVENTS + FIND_BACK_SIZE, `${most} messages kept`);
  // Shown without a gap: as many as a card holds, from the found page on.
  assert.equal(found.result, 'found');
  const shown = showBack(r.view(), found as Extract<typeof found, { result: 'found' }>);
  assert.deepEqual(
    shown.session.events.map((e) => e.id),
    Array.from({ length: LOADED_EVENTS }, (_, i) => `m${i}`),
  );
  assert.equal(shown.older, false);
  assert.equal(shown.newer, true);
});

test('messages loaded by scrolling meanwhile: looking starts over from them', async () => {
  const r = record(700, { 100: '먼옛날' });
  const before = r.view();
  const scrolled = detailPage({ ...before.session, events: r.events }, { before: 'm660' });
  const moves = { ...before, session: { ...before.session, events: scrolled.events } };
  r.onRead = () => r.set(moves);
  const found = await r.back('먼옛날');
  assert.equal(found.result, 'found');
  assert.equal((found as { origin: string }).origin, 'm620');
  assert.deepEqual(r.reads, ['m660', 'm620', 'm420', 'm220']);
});

test('a stopped look keeps nothing half read; the next one is not fooled by it', async () => {
  const r = record(700);
  const run = new AbortController();
  const looking = r.back('없는말', run.signal);
  run.abort();
  assert.deepEqual(await looking, { result: 'stopped' });
  assert.deepEqual(r.kept.current?.pages, []);
  assert.equal(r.kept.current?.read, 0);
  assert.deepEqual(await r.back('없는말'), { result: 'end' });
  assert.deepEqual(r.reads, ['m660', 'm660', 'm460', 'm260', 'm60']);
});

test('nothing earlier: there is nothing to read', async () => {
  const r = record(10);
  assert.deepEqual(await r.back('말'), { result: 'end' });
  assert.deepEqual(r.reads, []);
});
