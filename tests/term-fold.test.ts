import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anySession,
  foldGroups,
  groupRows,
  managerRows,
  parseOpenFolds,
  stepSelection,
  TERM_FOLD_OPEN_MAX,
  toggleOpenFold,
  visibleOrder,
  type BuiltinListing,
  type BuiltinSessionRow,
} from '../src/shared/term-list.js';

// #569: in the terminal manager's list, each project's asleep sessions fold into one 잠듦 N line.

const row = (
  id: string,
  project: string | null,
  over: Partial<BuiltinSessionRow> = {},
): BuiltinSessionRow => ({
  id,
  program: 'claude',
  cwd: `/work/${project ?? ''}`,
  agents: [],
  ...(project && { project: { key: project, name: project } }),
  startedAt: 1_000,
  pid: 100,
  windowOpen: false,
  attached: 0,
  ...over,
});
const nap = (id: string, project: string | null, at = 2_000) =>
  row(id, project, { pid: 0, asleep: { at } });
const ended = (id: string, project: string | null) =>
  row(id, project, { exit: { code: 0, signal: null, at: 3_000 } });

const listing = (sessions: BuiltinSessionRow[]): BuiltinListing => ({
  supported: true,
  daemon: { pid: 9, startedAt: 0, rss: 0, live: 0, sessions: sessions.length },
  sessions,
  hidden: false,
});
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

// app: a1 running, a2 a3 asleep, a4 ended; b: b1 b2 asleep only.
const all = [
  row('a1', 'app'),
  nap('a2', 'app'),
  nap('a3', 'app'),
  ended('a4', 'app'),
  nap('b1', 'b'),
  nap('b2', 'b'),
];
const grouped = (keep?: (string | null)[], open?: string[], fold = true) =>
  foldGroups(groupRows(managerRows(listing(all))), {
    fold,
    keep,
    open: open && new Set(open),
  });

test('asleep rows fold behind their project line; running and ended ones stay in sight', () => {
  const [app, b] = grouped();
  assert.equal(app.key, 'app');
  assert.deepEqual(ids(app.shown), ['a1', 'a4']);
  assert.deepEqual(ids(app.folded), ['a2', 'a3']);
  assert.equal(app.open, false, 'closed by default');
  // A project with only asleep sessions keeps its heading and the line, nothing else.
  assert.deepEqual(ids(b.shown), []);
  assert.deepEqual(ids(b.folded), ['b1', 'b2']);
  // The group itself still counts every row (its heading's count).
  assert.equal(app.rows.length, 4);
});

test('the visible order counts what is drawn: closed lines hide their rows, open ones show them', () => {
  assert.deepEqual(ids(visibleOrder(grouped())), ['a1', 'a4']);
  // Opened: below the line, in their order; the other project stays closed.
  assert.deepEqual(ids(visibleOrder(grouped([], ['app']))), ['a1', 'a4', 'a2', 'a3']);
  assert.deepEqual(ids(visibleOrder(grouped([], ['app', 'b']))), [
    'a1',
    'a4',
    'a2',
    'a3',
    'b1',
    'b2',
  ]);
  // ⌘1…9 follow that order: the first folded row takes no number while closed.
  assert.equal(visibleOrder(grouped())[1].id, 'a4');
});

test('the selected and a waking session stay out of the fold; the count is what it hides', () => {
  const [app, b] = grouped(['a3', 'b1']);
  assert.deepEqual(ids(app.shown), ['a1', 'a3', 'a4']);
  assert.deepEqual(ids(app.folded), ['a2']);
  assert.deepEqual(ids(b.shown), ['b1']);
  assert.deepEqual(ids(b.folded), ['b2']);
  // Empty entries (nothing selected, nothing waking) keep nothing.
  assert.deepEqual(ids(grouped([null, ''] as string[])[0].folded), ['a2', 'a3']);
});

test('a line with nothing behind it is never open, even when remembered open', () => {
  const [app] = foldGroups(groupRows([row('a1', 'app'), nap('a2', 'app')]), {
    fold: true,
    keep: ['a2'],
    open: new Set(['app']),
  });
  assert.deepEqual(app.folded, []);
  assert.equal(app.open, false);
});

test('folding off: every row shown in the order of before, nothing folded', () => {
  const groups = grouped([], ['app'], false);
  for (const g of groups) {
    assert.deepEqual(g.shown, g.rows);
    assert.deepEqual(g.folded, []);
    assert.equal(g.open, false);
  }
  assert.deepEqual(ids(visibleOrder(groups)), ['a1', 'a2', 'a3', 'a4', 'b1', 'b2']);
});

test('hidden screen content: one unnamed group still folds its asleep rows', () => {
  const masked = all.map((r) => ({ ...r, program: '', cwd: '', project: undefined }));
  const groups = foldGroups(groupRows(managerRows(listing(masked))), {
    fold: true,
    open: new Set(),
  });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, '');
  assert.deepEqual(ids(groups[0].shown), ['a1', 'a4']);
  assert.equal(groups[0].folded.length, 4);
  const opened = foldGroups(groupRows(managerRows(listing(masked))), {
    fold: true,
    open: new Set(['']),
  });
  assert.equal(opened[0].open, true);
});

test('stepping over the visible rows still passes asleep ones (only a choice wakes)', () => {
  const rows = visibleOrder(grouped(['a1'], ['app']));
  const awake = rows.filter((r) => !r.asleep || !!r.exit);
  assert.deepEqual(ids(awake), ['a1', 'a4']);
  assert.equal(stepSelection(awake, 'a1', 1), 'a4');
  assert.equal(stepSelection(awake, 'a4', 1), 'a1');
});

test('open lines are remembered as a list of project keys; anything else opens none', () => {
  assert.deepEqual([...parseOpenFolds('["app","b"]')], ['app', 'b']);
  for (const bad of [null, undefined, '', 'x', '{}', '42', '[1,null]'])
    assert.deepEqual([...parseOpenFolds(bad)], [], String(bad));
  assert.deepEqual([...parseOpenFolds('["app",3,""]')], ['app', '']);
  const opened = toggleOpenFold(new Set(['b']), 'app');
  assert.deepEqual([...opened], ['b', 'app']);
  assert.deepEqual([...toggleOpenFold(opened, 'b')], ['app']);
  // Bounded: the oldest let go first.
  let many = new Set<string>();
  for (let i = 0; i < TERM_FOLD_OPEN_MAX + 5; i++) many = toggleOpenFold(many, `p${i}`);
  assert.equal(many.size, TERM_FOLD_OPEN_MAX);
  assert.equal(many.has('p0'), false);
  assert.equal(many.has(`p${TERM_FOLD_OPEN_MAX + 4}`), true);
  assert.equal(parseOpenFolds(JSON.stringify([...Array(150).keys()].map(String))).size, 100);
});

test('a session main is waking (whoever asked) stays out of the fold', () => {
  const waking = row('a2', 'app', { pid: 0, asleep: { at: 2_000, waking: true } });
  const [app] = foldGroups(groupRows([row('a1', 'app'), waking, nap('a3', 'app')]), {
    fold: true,
  });
  assert.deepEqual(ids(app.shown), ['a1', 'a2']);
  assert.deepEqual(ids(app.folded), ['a3']);
});

test('whether any session is listed goes by every row, folded ones included', () => {
  const asleepOnly = grouped();
  assert.deepEqual(ids(visibleOrder(foldGroups(groupRows([nap('b1', 'b')]), { fold: true }))), []);
  assert.equal(anySession(groupRows([nap('b1', 'b')])), true);
  assert.equal(anySession(foldGroups(groupRows([nap('b1', 'b')]), { fold: true })), true);
  assert.equal(anySession(asleepOnly), true);
  assert.equal(anySession([]), false);
});
