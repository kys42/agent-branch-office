import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { buildOfficeModel, tallyMembers } from '../src/shared/office-model.js';
import {
  burstOrder,
  nextTodo,
  NO_BURST,
  readSort,
  todoQueue,
  WALK_BURST_MS,
  walkQueue,
  type TodoBurst,
} from '../src/shared/todo-walk.js';
import type { OfficeNotice, Session, Snapshot } from '../src/shared/types.js';

const now = Date.now();
const MIN = 60_000;
const make = (id: string, patch: Partial<Session> = {}): Session => ({
  ...demoSnapshot().sessions[0],
  id,
  nativeId: id,
  status: 'idle',
  updatedAt: now - 10 * MIN,
  openCount: 0,
  events: [],
  activity: undefined,
  runtime: undefined,
  taskStartedAt: undefined,
  resident: undefined,
  archived: false,
  pinned: false,
  actor: undefined,
  attachedTo: undefined,
  relation: { kind: 'root', parentNativeId: null, source: 'fixture' },
  zone: 'office',
  ...patch,
});
const result = (sessionId: string): OfficeNotice => ({
  id: `${sessionId}::e`,
  sessionId,
  eventId: 'e',
  kind: 'reply',
  phase: 'final',
  text: '결과',
  at: now,
  receivedAt: now,
  version: 'v',
  seenAt: null,
  viewedAt: null,
  dismissedAt: null,
  resolvedAt: null,
  bootstrap: false,
});
/** An unanswered question's notice: all that still says so once its colleague has gone home. */
const asked = (sessionId: string, at = now): OfficeNotice => ({
  ...result(sessionId),
  id: `${sessionId}::q`,
  eventId: 'q',
  kind: 'attention',
  phase: undefined,
  text: '질문',
  at,
});
const model = (sessions: Session[], notices: OfficeNotice[] = [], prefs = {}) => {
  const base = demoSnapshot();
  const snapshot: Snapshot = {
    ...base,
    sessions,
    notices,
    noticeStats: undefined,
    preferences: { ...base.preferences, ...prefs },
  };
  return buildOfficeModel(snapshot, now);
};
const queue = (...args: Parameters<typeof model>) =>
  todoQueue(model(...args)).map((w) => w.session.id);

test('the next to-do: those waiting for an answer, then new results; nobody else', () => {
  const sessions = [
    make('resting'),
    make('result-old', { updatedAt: now - 9 * MIN }),
    make('working', { status: 'work', updatedAt: now }),
    make('call-old', { status: 'call', updatedAt: now - 8 * MIN }),
    make('result-new', { updatedAt: now - 3 * MIN }),
    make('call-new', { status: 'call', updatedAt: now - 2 * MIN }),
    make('error', { status: 'error', updatedAt: now - 5 * MIN }),
  ];
  const notices = [result('result-old'), result('result-new')];
  assert.deepEqual(queue(sessions, notices), [
    'call-new',
    'error',
    'call-old',
    'result-new',
    'result-old',
  ]);
  assert.deepEqual(queue([make('resting')]), []);
});

test("the order is J/K's own: pinned first, then the list's sort", () => {
  const sessions = [
    make('late', { status: 'call', updatedAt: now - MIN, openCount: 1 }),
    make('often', { status: 'call', updatedAt: now - 5 * MIN, openCount: 9 }),
    make('pinned', { status: 'call', updatedAt: now - 9 * MIN, pinned: true }),
  ];
  const m = model(sessions);
  const by = (sort: 'recent' | 'frequent') => todoQueue(m, sort).map((w) => w.session.id);
  assert.deepEqual(by('recent'), ['pinned', 'late', 'often']);
  assert.deepEqual(by('frequent'), ['pinned', 'often', 'late']);
  for (const sort of ['recent', 'frequent'] as const)
    assert.deepEqual(
      by(sort),
      walkQueue(m.scene, m.notices, sort, now).map((w) => w.session.id),
    );
});

test('a helper counts on its own, whether helpers have desks or not', () => {
  const lead = make('lead', { status: 'work', updatedAt: now });
  const helper = make('helper', {
    status: 'call',
    updatedAt: now - MIN,
    relation: { kind: 'subagent', parentNativeId: 'lead', source: 'fixture' },
  });
  assert.deepEqual(queue([lead, helper]), ['helper']);
  // Helper desks off: one that waits still has its desk, and its turn.
  assert.deepEqual(queue([lead, helper], [], { helperDesks: false }), ['helper']);
});

test('a question or result left in the lounge still waits; hidden and archived ones stay out', () => {
  // As the store gives them (tests/waits-for-person.test.ts): gone home, status and all.
  const at = now - 14 * 60 * MIN;
  const late = { status: 'sleep' as const, updatedAt: at, zone: 'waiting' as const };
  const old = { status: 'sleep' as const, updatedAt: now - 9 * 24 * 60 * MIN };
  const sessions = [
    make('overnight', late),
    make('overnight-result', late),
    make('resting', late),
    make('hidden', { status: 'call', updatedAt: now - 5 * MIN, hiddenAt: now - MIN }),
    make('hidden-late', { ...late, hiddenAt: now - MIN }),
    make('archived', { ...old, zone: 'archive' }),
    make('put-away', { status: 'leave', archived: true, zone: 'archive' }),
  ];
  const notices = [
    result('overnight-result'),
    ...['overnight', 'hidden-late', 'archived', 'put-away'].map((id) => asked(id, at)),
  ];
  assert.deepEqual(queue(sessions, notices), ['overnight', 'overnight-result']);
  // Whoever is in the office comes first, a result there before a question left in the lounge.
  const came = [make('came'), make('here', { status: 'call' })];
  assert.deepEqual(queue([...sessions, ...came], [...notices, result('came')]), [
    'here',
    'came',
    'overnight',
    'overnight-result',
  ]);
});

test("another computer's colleagues wait as this one's do", () => {
  const remote = (officeId: string) => ({ officeId, label: officeId }) as Session['remote'];
  const sessions = [
    make('mine', { status: 'call', updatedAt: now - 3 * MIN }),
    make('theirs', { status: 'call', updatedAt: now - 2 * MIN, remote: remote('b') }),
    make('others', { status: 'call', updatedAt: now - MIN, remote: remote('c') }),
  ];
  assert.deepEqual(queue(sessions), ['others', 'theirs', 'mine']);
});

test('whoever the dock counts as waiting is in line, and nobody else outside the lounge', () => {
  const helper = (id: string, patch: Partial<Session>) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'lead', source: 'fixture' },
      updatedAt: now - MIN,
      ...patch,
    });
  const sessions = [
    ...demoSnapshot().sessions,
    make('lead', { status: 'work', updatedAt: now }),
    helper('asks', { status: 'call' }),
    helper('works', { status: 'work' }),
    make('hidden', { status: 'call', updatedAt: now - 5 * MIN, hiddenAt: now - MIN }),
    make('far', {
      status: 'call',
      remote: { officeId: 'b', label: 'b' } as Session['remote'],
    }),
    make('done'),
  ];
  const notices = [...(demoSnapshot().notices ?? []), result('done')];
  for (const helperDesks of [true, false]) {
    const m = model(sessions, notices, { helperDesks });
    const counted = (['attention', 'results'] as const).flatMap((group) =>
      tallyMembers(m, group).map((v) => `${group} ${v.session.id}`),
    );
    const inLine = todoQueue(m)
      .filter(({ session }) => m.view(session.id)!.zone === 'office')
      .map(({ group, session }) => `${group} ${session.id}`);
    assert.ok(counted.length > 3);
    assert.deepEqual(inLine.sort(), counted.sort());
  }
});

/**
 * Presses the shortcut over offices given one after another; whom each press opened. `calls`: those
 * waiting for an answer, in front; the others have a new result. `home`: gone to the lounge.
 */
function presses(
  steps: { waiting: Session[]; calls?: Session[]; after?: number; here?: string }[],
  home: Session[] = [],
) {
  let burst: TodoBurst = NO_BURST;
  let at = now;
  return steps.map(({ waiting, calls = [], after = 1000, here }) => {
    at += after;
    const line = [
      ...calls.map((session) => ({ group: 'attention' as const, session })),
      ...waiting.map((session) => ({ group: 'results' as const, session })),
    ].map((w) => ({ ...w, lounge: home.includes(w.session) }));
    const r = nextTodo(burst, line, at, here ?? null);
    burst = r.burst;
    return r.next?.id ?? null;
  });
}
const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => make(id));

test('pressed again it goes to the next one, and round at the end', () => {
  const waiting = [a, b, c];
  assert.deepEqual(presses([{ waiting }, { waiting }, { waiting }, { waiting }]), [
    'a',
    'b',
    'c',
    'a',
  ]);
});

test('opening one reads it: the next press still goes on, never back', () => {
  // Each is read by the next press.
  assert.deepEqual(
    presses([
      { waiting: [a, b, c] },
      { waiting: [b, c] },
      { waiting: [c] },
      { waiting: [] },
      { waiting: [b] },
    ]),
    ['a', 'b', 'c', null, 'b'],
  );
  assert.deepEqual(
    presses([{ waiting: [a, b, c] }, { waiting: [a, b, c] }, { waiting: [a, c] }]),
    ['a', 'b', 'c'],
    'the one just read keeps the place the walk goes on from',
  );
});

test('the order of a burst stays: a new one of the same kind comes at the end', () => {
  assert.deepEqual(
    presses([
      { waiting: [a, b, c] },
      { waiting: [d, a, b, c] },
      { waiting: [d, c, a] },
      { waiting: [d, c, a] },
      { waiting: [d, c, a] },
    ]),
    ['a', 'b', 'c', 'd', 'a'],
  );
  assert.deepEqual(burstOrder(['x', 'y', 'z'], ['w', 'z', 'x']), ['x', 'z', 'w']);
  assert.deepEqual(burstOrder([], ['w', 'z']), ['w', 'z']);
});

test('a call that comes in goes before the results left, and nobody visited comes again for it', () => {
  // Four results; `x` calls after the second was opened.
  const x = make('x');
  assert.deepEqual(
    presses([
      { waiting: [a, b, c, d] },
      { waiting: [b, c, d] },
      { waiting: [c, d], calls: [x] },
      { waiting: [c, d], calls: [x] },
      { waiting: [d], calls: [x] },
      { waiting: [], calls: [x] },
    ]),
    ['a', 'b', 'x', 'c', 'd', 'x'],
  );
  // Those visited and still waiting come after everyone else, a call among them too.
  assert.deepEqual(
    presses([
      { waiting: [b, c], calls: [a] },
      { waiting: [b, c], calls: [a] },
      { waiting: [b, c], calls: [d, a] },
      { waiting: [b, c], calls: [d, a] },
      { waiting: [b, c], calls: [d, a] },
    ]),
    ['a', 'b', 'd', 'c', 'a'],
  );
  // Calls that come in one after another keep the order they came in.
  assert.deepEqual(
    presses([
      { waiting: [a, b] },
      { waiting: [a, b], calls: [c] },
      { waiting: [a, b], calls: [x, d, c] },
      { waiting: [a, b], calls: [x, d, c] },
      { waiting: [a, b], calls: [x, d, c] },
    ]),
    ['a', 'c', 'x', 'd', 'b'],
  );
});

test('one read earlier in the round who asks something now waits for the rest of it', () => {
  // Four results, three of them read in turn; then the first asks something.
  assert.deepEqual(
    presses([
      { waiting: [a, b, c, d] },
      { waiting: [b, c, d] },
      { waiting: [c, d] },
      { waiting: [d], calls: [a] },
      { waiting: [], calls: [a] },
    ]),
    ['a', 'b', 'c', 'd', 'a'],
  );
  // The round over, it counts as any other again; after a while, whoever was visited does.
  assert.deepEqual(
    presses([
      { waiting: [a, b] },
      { waiting: [b] },
      { waiting: [b], calls: [a] },
      { waiting: [b, c], calls: [a] },
      { waiting: [c] },
    ]),
    ['a', 'b', 'a', 'b', 'c'],
  );
  assert.deepEqual(
    presses([
      { waiting: [a, b, c] },
      { waiting: [b, c] },
      { waiting: [c], calls: [a], after: WALK_BURST_MS },
    ]),
    ['a', 'b', 'a'],
  );
});

test('what comes in at the office goes before the lounge, its questions too', () => {
  // `a` and `b` asked days ago; a result, then a question, come in at the office.
  assert.deepEqual(
    presses(
      [
        { waiting: [], calls: [a, b] },
        { waiting: [c], calls: [a, b] },
        { waiting: [], calls: [d, a, b] },
        { waiting: [], calls: [a, b] },
      ],
      [a, b],
    ),
    ['a', 'c', 'd', 'b'],
  );
});

test('one whose result turns into a question moves up as well', () => {
  assert.deepEqual(
    presses([{ waiting: [a, b, c] }, { waiting: [a, b], calls: [c] }, { waiting: [a, b] }]),
    ['a', 'c', 'b'],
  );
});

test('the only one waiting is opened again', () => {
  assert.deepEqual(presses([{ waiting: [a] }, { waiting: [a] }]), ['a', 'a']);
});

test('after a while it starts over from the first in line', () => {
  const waiting = [a, b, c];
  assert.deepEqual(presses([{ waiting }, { waiting }, { waiting, after: WALK_BURST_MS }]), [
    'a',
    'b',
    'a',
  ]);
  assert.deepEqual(presses([{ waiting }, { waiting }, { waiting, after: WALK_BURST_MS - 1 }]), [
    'a',
    'b',
    'c',
  ]);
});

test('the colleague whose card has the keys already waits for the others', () => {
  assert.deepEqual(presses([{ waiting: [a, b], here: 'a' }]), ['b']);
  assert.deepEqual(presses([{ waiting: [a], here: 'a' }]), ['a']);
  // Just opened `a`, then `b` by hand: only those two wait, so back to `a`.
  assert.deepEqual(presses([{ waiting: [a, b] }, { waiting: [a, b], here: 'b' }]), ['a', 'a']);
});

test('a colleague is the same one whichever of its runs speaks for it', () => {
  const run = (id: string) =>
    make(id, {
      resident: {
        key: 'actor:x',
        name: 'x',
        sessionIds: [id, 'other-run'],
        activeCount: 0,
        backgroundCount: 0,
      },
    });
  // Read, it is drawn by another run: still the one just opened, so on to `b`.
  assert.deepEqual(presses([{ waiting: [run('r1'), b] }, { waiting: [run('r2'), b] }]), [
    'r1',
    'b',
  ]);
  assert.deepEqual(presses([{ waiting: [run('r1'), b], here: 'other-run' }]), ['b']);
});

test('the sort the big office reports is checked', () => {
  assert.equal(readSort('frequent'), 'frequent');
  for (const bad of ['recent', 'x', null, undefined, 7, {}]) assert.equal(readSort(bad), 'recent');
});
