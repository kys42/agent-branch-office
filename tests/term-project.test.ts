import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eachAction, parseEach } from '../desktop/term-list.js';
import type { BuiltinSessionRow } from '../src/shared/term-list.js';
import { projectMenu, sleptSummary } from '../src/shared/term-project.js';

/** A project's "⋯" in the terminal manager (#573). */

const row = (id: string, project: string, over: Partial<BuiltinSessionRow> = {}) =>
  ({
    id,
    program: 'claude',
    agent: true,
    sleepable: true,
    cwd: `/work/${project}`,
    agents: [{ id: `s-${id}`, name: id, provider: 'claude' }],
    startedAt: 1,
    windowOpen: false,
    attached: 0,
    project: { key: project, name: project },
    ...over,
  }) as BuiltinSessionRow;
const busy = (id: string, project: string) =>
  row(id, project, { agents: [{ id: `s-${id}`, name: id, provider: 'claude', busy: true }] });
const exit = { code: 0, signal: null, at: 5 };
const menu = (rows: BuiltinSessionRow[], key = 'p', order = ['p'], sleepOn = true) =>
  projectMenu(
    { key, rows: rows.filter((r) => r.project?.key === key) },
    {
      listed: rows,
      order,
      sleepOn,
    },
  );

test('all that run are asked to sleep when one of them rests, so those that stay are counted', () => {
  const shell = row('shell', 'p', {
    program: 'zsh',
    agent: undefined,
    sleepable: undefined,
    agents: [],
  });
  const asleep = row('z', 'p', { asleep: { at: 1 } });
  const ended = row('e', 'p', { exit });
  const all = [row('a', 'p'), busy('b', 'p'), shell, asleep, ended, row('x', 'q')];
  assert.deepEqual(menu(all).sleep, ['a', 'b', 'shell']);
  // Not one rests: nothing to do. Nor with sleeping off.
  assert.deepEqual(menu([busy('b', 'p'), shell, asleep, ended]).sleep, []);
  assert.deepEqual(menu(all, 'p', ['p'], false).sleep, []);
});

test('every ended session of the project is closed, those the list does not draw too', () => {
  const ended = Array.from({ length: 5 }, (_, i) => row(`e${i}`, 'p', { exit }));
  const listed = [row('a', 'p'), ...ended, row('other', 'q', { exit })];
  const drawn = { key: 'p', rows: listed.slice(0, 4) };
  assert.deepEqual(
    projectMenu(drawn, { listed, order: ['p'], sleepOn: true }).dismiss,
    ended.map((r) => r.id),
  );
  assert.deepEqual(menu([row('a', 'p')]).dismiss, []);
});

test('a project moves only where there is another one; the unnamed group is none', () => {
  const at = (key: string, order: string[]) => {
    const { up, down } = menu([row('a', key)], key, order);
    return [up, down];
  };
  assert.deepEqual(at('p', ['p']), [false, false]);
  assert.deepEqual(at('p', ['p', 'q', '']), [false, true]);
  assert.deepEqual(at('q', ['p', 'q', '']), [true, false]);
  assert.deepEqual(at('q', ['p', 'q', 'r']), [true, true]);
});

test('how many slept, and how many stayed for each reason, the most common first', () => {
  const stayed = (session: string, why?: string) => ({ session, done: false, why });
  assert.deepEqual(
    sleptSummary([
      { session: 'a', done: true },
      stayed('b', 'unknown'),
      stayed('c', 'busy'),
      stayed('d', 'busy'),
      stayed('e'),
    ]),
    {
      slept: 1,
      stayed: 4,
      why: [
        { reason: 'busy', count: 2 },
        { reason: 'unknown', count: 1 },
        { reason: '', count: 1 },
      ],
    },
  );
  assert.deepEqual(sleptSummary([]), { slept: 0, stayed: 0, why: [] });
});

test('main does it to one after another, each by its own rule: a refusal stops no other', async () => {
  const log: string[] = [];
  let under = 0;
  const deps = {
    sleep: async (id: string) => {
      assert.equal(++under, 1, 'one at a time');
      await new Promise((done) => setTimeout(done, 1));
      under--;
      log.push(id);
      if (id === 'ao-2') throw new Error('작업 중');
      return id !== 'ao-3';
    },
  } as unknown as Parameters<typeof eachAction>[0];
  assert.deepEqual(await eachAction(deps, ['ao-1', 'ao-2', 'ao-3', 'ao-4'], 'sleep'), [
    { session: 'ao-1', done: true },
    { session: 'ao-2', done: false, why: '작업 중' },
    { session: 'ao-3', done: false },
    { session: 'ao-4', done: true },
  ]);
  assert.deepEqual(log, ['ao-1', 'ao-2', 'ao-3', 'ao-4']);
});

test('a request names distinct sessions and one of the two actions', () => {
  assert.deepEqual(parseEach(['ao-1', 'ao-2', 'ao-1'], 'sleep'), {
    sessions: ['ao-1', 'ao-2'],
    action: 'sleep',
  });
  for (const [sessions, action] of [
    [['ao-1'], 'kill'],
    [[], 'sleep'],
    [[1], 'sleep'],
    [null, 'dismiss'],
  ])
    assert.throws(() => parseEach(sessions, action));
});

test('one that automatic sleep put to sleep before its turn counts as slept, not as refused', async () => {
  const asleep = new Set(['a']);
  const deps = {
    show: async () => {},
    hide: () => false,
    kill: async () => true,
    asleep: (id: string) => asleep.has(id),
    // `b` falls asleep while it is looked at: the sleep itself does nothing, or says it is gone.
    sleep: async (id: string) => {
      if (id === 'd') return false;
      asleep.add(id);
      if (id === 'c') throw new Error('gone');
      return false;
    },
  };
  assert.deepEqual(await eachAction(deps, ['a', 'b', 'c', 'd'], 'sleep'), [
    { session: 'a', done: true },
    { session: 'b', done: true },
    { session: 'c', done: true },
    { session: 'd', done: false },
  ]);
  // Closing is another matter: an asleep one is not ended.
  assert.deepEqual(await eachAction(deps, ['a'], 'dismiss'), [{ session: 'a', done: false }]);
});
