import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nextNumbers,
  numberOf,
  parseTermNumbers,
  storedTermNumbers,
  takeOver,
  type TermNumbers,
} from '../src/shared/term-numbers.js';
import { managerRows, type BuiltinSessionRow } from '../src/shared/term-list.js';
import { ManagerNumbers } from '../src/lib/termNumbers.js';

/** ⌘1…9 belong to sessions (#572): whatever goes by itself, no other session gets its number. */

const row = (id: string, over: Partial<BuiltinSessionRow> = {}) =>
  ({
    id,
    program: 'claude',
    cwd: '/work/app',
    agents: [],
    startedAt: 1,
    windowOpen: false,
    attached: 0,
    ...over,
  }) as BuiltinSessionRow;
const rows = (...ids: string[]) => ids.map((id) => row(id));
const asleep = { asleep: { at: 1 } };
const exit = (at: number) => ({ exit: { code: 0, signal: null, at } });
const told = (numbers: TermNumbers) => Object.fromEntries(numbers);
const first = nextNumbers(new Map(), rows('a', 'b', 'c'), { opened: true });

test('the first numbers follow the list, asleep rows without one', () => {
  assert.deepEqual(told(first), { a: 1, b: 2, c: 3 });
  const some = nextNumbers(new Map(), [row('a', asleep), row('b'), row('c', exit(1))], {
    opened: true,
  });
  assert.deepEqual(told(some), { b: 1, c: 2 });
  const many = nextNumbers(new Map(), rows(...'abcdefghijk'), { opened: true });
  assert.equal(many.size, 9);
  assert.equal(many.get('i'), 9);
  assert.equal(many.get('j'), undefined);
});

test('the top session falls asleep by itself: nobody moves up, its number stays empty', () => {
  const slept = nextNumbers(first, [row('b'), row('c'), row('a', asleep)]);
  assert.deepEqual(told(slept), { b: 2, c: 3 });
  // Nor later, nor for one started elsewhere.
  assert.deepEqual(told(nextNumbers(slept, [...rows('n', 'b', 'c'), row('a', asleep)])), {
    b: 2,
    c: 3,
  });
});

test('an ended session keeps its number while listed; dropped, the number stays empty', () => {
  const ended = nextNumbers(first, [row('a'), row('c'), row('b', exit(5))]);
  assert.deepEqual(told(ended), { a: 1, b: 2, c: 3 });
  assert.deepEqual(told(nextNumbers(ended, rows('a', 'c'))), { a: 1, c: 3 });
});

test('a fourth ended session pushes the oldest off the list and renumbers nobody', () => {
  const sessions = [
    row('run', { startedAt: 9 }),
    row('e3', exit(30)),
    row('e2', exit(20)),
    row('e1', exit(10)),
  ];
  const list = (all: BuiltinSessionRow[]) =>
    managerRows({ supported: true, hidden: false, daemon: null, sessions: all });
  const before = nextNumbers(new Map(), list(sessions), { opened: true });
  assert.deepEqual(told(before), { run: 1, e3: 2, e2: 3, e1: 4 });
  const four = [sessions[0], row('e4', exit(40)), ...sessions.slice(1)];
  assert.deepEqual(told(nextNumbers(before, list(four))), { run: 1, e3: 2, e2: 3 });
});

test('opened, woken or reopened here: the lowest free number, and only that session', () => {
  const free = nextNumbers(first, [row('c'), row('a', asleep), row('b', exit(1))]);
  assert.deepEqual(told(free), { b: 2, c: 3 });
  // Woken as a new session; another, started elsewhere, gets none.
  const woken = nextNumbers(free, [...rows('n', 'c', 'a2'), row('b', exit(1))], {
    made: new Set(['a2']),
  });
  assert.deepEqual(told(woken), { a2: 1, b: 2, c: 3 });
  // Reopened: the ended row goes, its new session takes the number it left.
  assert.deepEqual(
    told(nextNumbers(woken, rows('n', 'c', 'a2', 'b2'), { made: new Set(['b2']) })),
    {
      a2: 1,
      b2: 2,
      c: 3,
    },
  );
  // One that has a number keeps it, however it is chosen; none free: none given.
  assert.deepEqual(told(nextNumbers(first, rows('a', 'b', 'c'), { made: new Set(['c']) })), {
    a: 1,
    b: 2,
    c: 3,
  });
  const nine = nextNumbers(new Map(), rows(...'abcdefghi'), { opened: true });
  const tenth = nextNumbers(nine, rows(...'abcdefghij'), { made: new Set(['j']) });
  assert.equal(tenth.get('j'), undefined);
});

test('opening the window again fills the gaps in list order and moves nobody', () => {
  const gaps = nextNumbers(first, rows('n', 'b', 'm'));
  assert.deepEqual(told(gaps), { b: 2 });
  assert.deepEqual(told(nextNumbers(gaps, rows('n', 'b', 'm'), { opened: true })), {
    n: 1,
    b: 2,
    m: 3,
  });
});

test('stored numbers: read back the same; rubbish, doubles and other numbers are none', () => {
  assert.deepEqual(told(parseTermNumbers(storedTermNumbers(first))), { a: 1, b: 2, c: 3 });
  assert.equal(storedTermNumbers(new Map([...first].reverse())), storedTermNumbers(first));
  assert.deepEqual(told(parseTermNumbers('{"a":1,"b":1,"c":0,"d":10,"e":"2","f":2.5,"g":3}')), {
    a: 1,
    g: 3,
  });
  for (const raw of [null, undefined, '', '{', '[1]', '3', 'null'])
    assert.equal(parseTermNumbers(raw).size, 0);
});

test('an asleep row has no number, whatever is kept for it', () => {
  assert.equal(numberOf(first, row('b')), 2);
  assert.equal(numberOf(first, row('b', asleep)), undefined);
  // Ended while it was listed as asleep: chosen, it is only shown.
  assert.equal(numberOf(first, row('b', { ...asleep, ...exit(1) })), 2);
  assert.equal(numberOf(first, row('z')), undefined);
});

test('a session that goes on in place of another takes over its number, or its having none', () => {
  const by = (...pairs: [string, string][]) => new Map(pairs);
  assert.deepEqual(told(takeOver(first, by(['b2', 'b']))), { a: 1, b2: 2, c: 3 });
  // Let go of meanwhile (listed asleep as it moved).
  const slept = new Map([...first].filter(([id]) => id !== 'b'));
  assert.deepEqual(told(takeOver(slept, by(['b2', 'b']), new Map([['b', 2]]))), {
    a: 1,
    b2: 2,
    c: 3,
  });
  // The one before had none; or its number is another's by now, who keeps it.
  assert.deepEqual(told(takeOver(first, by(['x2', 'x']))), told(first));
  assert.deepEqual(told(takeOver(first, by(['x2', 'x']), new Map([['x', 3]]))), told(first));
  // Told twice: the same.
  const once = takeOver(first, by(['b2', 'b']));
  assert.deepEqual(told(takeOver(once, by(['b2', 'b']), new Map([['b', 2]]))), told(once));
});

test('one window from list to list: closed and opened again, and lists that say nothing', () => {
  const store = new Map<string, string>();
  let writes = 0;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        writes++;
        store.set(k, v);
      },
    },
  });
  try {
    const listing = { supported: true, hidden: false, daemon: null, sessions: [] };
    const window1 = new ManagerNumbers();
    // Nothing given out before the office answered (its projects order the list) or while hidden.
    for (const not of [{ early: true }, { hidden: true }, { error: 'busy' }])
      assert.equal(window1.follow({ ...listing, ...not }, rows('a', 'b')).size, 0);
    assert.deepEqual(told(window1.follow(listing, rows('a', 'b', 'c'))), { a: 1, b: 2, c: 3 });
    // The same numbers in another order of rows: the same map, nothing written.
    const same = window1.numbers;
    assert.equal(window1.follow(listing, rows('c', 'a', 'b')), same);
    assert.equal(writes, 1);
    // A list the daemon did not answer has none of them: nobody loses a number.
    assert.equal(window1.follow({ ...listing, error: 'busy' }, []), same);
    window1.follow(listing, [row('b'), row('c'), row('a', asleep)]);
    // Made here, but this list is from before: numbered once one has it.
    window1.add('d');
    assert.equal(window1.follow(listing, rows('b', 'c')).get('d'), undefined);
    assert.deepEqual(told(window1.follow(listing, rows('e', 'b', 'c', 'd'))), { d: 1, b: 2, c: 3 });
    // The daemon is replaced: they are listed asleep, then go on as others, one after another,
    // the first list with one before main told of it. `e` had no number, nor has what follows it.
    const moving = ['e', 'b', 'c', 'd'].map((id) => row(id, asleep));
    assert.equal(window1.follow(listing, moving).size, 0);
    window1.replace('d2', 'd');
    assert.deepEqual(told(window1.follow(listing, rows('b2', 'd2'))), { d2: 1 });
    for (const id of ['b', 'c', 'e']) window1.replace(`${id}2`, id);
    assert.deepEqual(told(window1.follow(listing, rows('e2', 'b2', 'c2', 'd2'))), {
      d2: 1,
      b2: 2,
      c2: 3,
    });
    for (const id of ['b', 'c', 'd', 'e']) window1.replace(id, `${id}2`);
    assert.deepEqual(told(window1.follow(listing, rows('e', 'b', 'c', 'd'))), { d: 1, b: 2, c: 3 });
    // Closed; meanwhile b ended and went, and f started.
    const window2 = new ManagerNumbers();
    assert.deepEqual(told(window2.numbers), { d: 1, b: 2, c: 3 });
    assert.deepEqual(told(window2.follow(listing, rows('e', 'c', 'd', 'f'))), {
      d: 1,
      e: 2,
      c: 3,
      f: 4,
    });
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
