import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  firstSelection,
  foldGroups,
  groupRows,
  listOrder,
  managerRows,
  nextSelection,
  visibleOrder,
  type BuiltinSessionRow,
} from '../src/shared/term-list.js';
import {
  arrangeGroups,
  parseProjectOrder,
  placeProjects,
  projectsOf,
  TERM_ORDER_MAX,
} from '../src/shared/term-order.js';

import { keepProjectOrder } from '../src/lib/termOrder.js';

/** The terminal list stands still (#572): the projects' fixed order, and the rows' inside one. */

const row = (id: string, project: string, over: Partial<BuiltinSessionRow> = {}) =>
  ({
    id,
    program: 'claude',
    cwd: `/work/${project}`,
    agents: [],
    startedAt: 1_000,
    windowOpen: false,
    attached: 0,
    project: { key: project, name: project },
    ...over,
  }) as BuiltinSessionRow;
/** Last active then: what the list used to be ordered by. */
const active = (at: number) => ({
  agents: [{ id: `s${at}`, name: 's', provider: 'claude', updatedAt: at * 1_000 }],
});
const exit = { code: 0, signal: null, at: 5 };
const asleep = { at: 5 };
/** What the list draws, project by project, with this order remembered. */
const drawn = (rows: BuiltinSessionRow[], order: string[]) =>
  arrangeGroups(groupRows(rows), order).map((g) => g.key);

test('the first order is taken once; then activity, sleeping and ending move no project', () => {
  const first = [row('a', 'alpha', { ...active(10) }), row('b', 'beta', { ...active(90) })];
  // Nothing remembered: the order of now (the most recently active first).
  const order = placeProjects([], groupRows(first));
  assert.deepEqual(order, ['beta', 'alpha']);
  for (const later of [
    [row('a', 'alpha', { ...active(500) }), row('b', 'beta', { ...active(90) })],
    [row('a', 'alpha', { ...active(500) }), row('b', 'beta', { asleep })],
    [row('a', 'alpha'), row('b', 'beta', { exit })],
  ]) {
    assert.deepEqual(placeProjects(order, groupRows(later)), order);
    assert.deepEqual(drawn(later, order), ['beta', 'alpha']);
  }
});

test('a new project goes to the bottom, and one with no rows keeps its place', () => {
  const order = ['beta', 'alpha'];
  const without = [row('a', 'alpha'), row('n', 'new', { ...active(999) })];
  const next = placeProjects(order, groupRows(without));
  assert.deepEqual(next, ['beta', 'alpha', 'new']);
  assert.deepEqual(drawn(without, next), ['alpha', 'new']);
  assert.deepEqual(drawn([...without, row('b', 'beta')], next), ['beta', 'alpha', 'new']);
  // The order given is not changed in place.
  assert.deepEqual(order, ['beta', 'alpha']);
});

test('a folder that becomes the office’s project keeps the place it had', () => {
  const order = ['/work/a', '/work/b', 'z'];
  const before = [row('1', '/work/a', { cwd: '/work/a' }), row('2', '/work/b', { cwd: '/work/b' })];
  // A conversation is linked in session 1: its heading is the repository now.
  const linked = [row('1', 'repo', { cwd: '/work/a' }), before[1]];
  assert.deepEqual(placeProjects(order, groupRows(linked), projectsOf(before)), [
    'repo',
    '/work/b',
    'z',
  ]);
  // The same after the window was closed meanwhile: its folder says where it was.
  assert.deepEqual(placeProjects(order, groupRows(linked)), ['repo', '/work/b', 'z']);
  // A project already known keeps its own place, whoever joins it.
  assert.deepEqual(
    placeProjects(
      ['z', '/work/a'],
      groupRows([row('1', 'z', { cwd: '/work/a' })]),
      projectsOf(before),
    ),
    ['z', '/work/a'],
  );
});

test('a project that splits: the new part stands right below the one it left', () => {
  const was = projectsOf([row('1', 'repo'), row('2', 'repo'), row('3', 'repo'), row('4', 'z')]);
  // Some stay: the others go below them.
  assert.deepEqual(
    placeProjects(
      ['repo', 'z'],
      groupRows([row('1', 'repo'), row('2', 'repo:web'), row('4', 'z')]),
      was,
    ),
    ['repo', 'repo:web', 'z'],
  );
  // None stays: the first new part takes the place, the next stands below it, not at the bottom.
  assert.deepEqual(
    placeProjects(
      ['repo', 'z'],
      groupRows([
        row('1', 'web', { ...active(9) }),
        row('2', 'api', { ...active(8) }),
        row('4', 'z'),
      ]),
      was,
    ),
    ['web', 'api', 'z'],
  );
});

test('a renamed project takes the place its sessions had, not one their folder names', () => {
  const order = ['/work', 'other', 'area:old'];
  const was = projectsOf([row('1', 'area:old'), row('2', '/work'), row('3', 'other')]);
  const now = groupRows([
    row('1', 'area:new', { cwd: '/work' }),
    row('2', '/work', { cwd: '/work' }),
    row('3', 'other'),
  ]);
  assert.deepEqual(placeProjects(order, now, was), ['/work', 'other', 'area:new']);
  // Nothing known of before (the window was closed): a folder still listed is another project,
  // so this one is new and goes last; it moves nobody.
  assert.deepEqual(placeProjects(['/work', 'other'], now), ['/work', 'other', 'area:new']);
  // Sessions from two projects: the place left empty, not one below a project that stays.
  const joined = groupRows([row('1', 'c'), row('2', 'c'), row('3', 'a'), row('4', 'x')]);
  assert.deepEqual(
    placeProjects(
      ['a', 'x', 'b'],
      joined,
      new Map([
        ['1', 'a'],
        ['2', 'b'],
        ['3', 'a'],
        ['4', 'x'],
      ]),
    ),
    ['a', 'x', 'c'],
  );
});

test('more projects listed than remembered: the order still holds from one read to the next', () => {
  const listed = groupRows(
    Array.from({ length: TERM_ORDER_MAX + 20 }, (_, i) => row(`s${i}`, `p${i}`)),
  );
  const stored = (order: string[]) => parseProjectOrder(JSON.stringify(order));
  const first = placeProjects([], listed);
  assert.equal(first.length, TERM_ORDER_MAX + 20);
  let order = first;
  for (let i = 0; i < 3; i++) order = placeProjects(stored(order), listed);
  assert.deepEqual(order, first);
  // Fewer listed later: only then are the others let go, down to the bound.
  const later = placeProjects(stored(order), listed.slice(0, 5));
  assert.equal(later.length, TERM_ORDER_MAX);
  for (const g of listed.slice(0, 5)) assert.ok(later.includes(g.key));
});

test('the remembered order is bounded, never at the cost of a project listed now', () => {
  const old = Array.from({ length: TERM_ORDER_MAX }, (_, i) => `p${i}`);
  const next = placeProjects(old, groupRows([row('a', 'p0'), row('n', 'new')]));
  assert.equal(next.length, TERM_ORDER_MAX);
  assert.equal(next[0], 'p0');
  assert.equal(next[1], 'p2');
  assert.equal(next.at(-1), 'new');
});

test('unnamed rows and ones without a place come last; stored rubbish is no order', () => {
  const rows = [row('h', '', { project: undefined }), row('n', 'new'), row('a', 'alpha')];
  assert.deepEqual(placeProjects(['alpha'], groupRows(rows)), ['alpha', 'new']);
  assert.deepEqual(drawn(rows, ['alpha']), ['alpha', 'new', '']);
  assert.deepEqual(parseProjectOrder('["a","b","a",3,""]'), ['a', 'b']);
  for (const raw of [null, undefined, '', '{', '{"a":1}', '3'])
    assert.deepEqual(parseProjectOrder(raw), []);
});

test('inside a project the oldest running session is first, then asleep, then ended ones', () => {
  const sessions = [
    row('new', 'p', { startedAt: 30 }),
    row('sleeps', 'p', { startedAt: 1, asleep }),
    row('old', 'p', { startedAt: 10 }),
    row('ended', 'p', { startedAt: 2, exit }),
    row('mid', 'p', { startedAt: 20 }),
  ];
  assert.deepEqual(
    listOrder(sessions).map((r) => r.id),
    ['old', 'mid', 'new', 'sleeps', 'ended'],
  );
  const listing = { supported: true, hidden: false, daemon: null, sessions };
  const drawnRows = (list: typeof listing) =>
    visibleOrder(foldGroups(groupRows(managerRows(list)), { fold: true })).map((r) => r.id);
  // Opening one more renumbers none of those above it.
  assert.deepEqual(drawnRows(listing).slice(0, 3), ['old', 'mid', 'new']);
  assert.deepEqual(
    drawnRows({ ...listing, sessions: [row('newest', 'p', { startedAt: 40 }), ...sessions] }).slice(
      0,
      4,
    ),
    ['old', 'mid', 'new', 'newest'],
  );
  // The session shown when none was chosen is still the newest, wherever it is drawn.
  assert.equal(firstSelection(managerRows(listing))?.id, 'new');
  assert.equal(nextSelection(managerRows(listing), 'gone'), 'new');
});

test('the order is remembered from a whole list only: not hidden, early or without the daemon', () => {
  const store = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
  try {
    const listing = { supported: true, hidden: false, daemon: null, sessions: [row('a', 'alpha')] };
    const none = new Map<string, string>();
    assert.deepEqual(keepProjectOrder({ ...listing, hidden: true }, none), []);
    // Drawn in order, kept for no one.
    assert.deepEqual(keepProjectOrder({ ...listing, early: true }, none), ['alpha']);
    assert.deepEqual(keepProjectOrder({ ...listing, error: 'busy' }, none), ['alpha']);
    assert.equal(store.size, 0);
    assert.deepEqual(keepProjectOrder(listing, none), ['alpha']);
    assert.deepEqual([...store.values()], ['["alpha"]']);
    // The other window (Settings) reads and extends the same one.
    const more = { ...listing, sessions: [row('b', 'beta'), row('a', 'alpha')] };
    assert.deepEqual(keepProjectOrder(more, none), ['alpha', 'beta']);
    assert.deepEqual([...store.values()], ['["alpha","beta"]']);
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
