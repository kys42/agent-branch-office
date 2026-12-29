import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { buildOfficeModel } from '../src/shared/office-model.js';
import {
  burstOrder,
  DEFAULT_WALK,
  nextTodo,
  NO_BURST,
  readWalkView,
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
  const by = (sort: 'recent' | 'frequent') =>
    todoQueue(m, { ...DEFAULT_WALK, sort }).map((w) => w.session.id);
  assert.deepEqual(by('recent'), ['pinned', 'late', 'often']);
  assert.deepEqual(by('frequent'), ['pinned', 'often', 'late']);
  for (const sort of ['recent', 'frequent'] as const)
    assert.deepEqual(
      by(sort),
      walkQueue(m.scene, m.notices, sort, now).map((w) => w.session.id),
    );
});

test('a helper at its desk counts on its own; a hidden colleague and the lounge do not', () => {
  const lead = make('lead', { status: 'work', updatedAt: now });
  const helper = make('helper', {
    status: 'call',
    updatedAt: now - MIN,
    relation: { kind: 'subagent', parentNativeId: 'lead', source: 'fixture' },
  });
  assert.deepEqual(queue([lead, helper]), ['helper']);
  // Helper desks off: one that waits still has its desk, and its turn.
  assert.deepEqual(queue([lead, helper], [], { helperDesks: false }), ['helper']);
  const hidden = make('hidden', { status: 'call', updatedAt: now - 5 * MIN, hiddenAt: now - MIN });
  const away = make('away', { status: 'call', zone: 'waiting' });
  assert.deepEqual(queue([hidden, away, make('here', { status: 'call' })]), ['here']);
});

test("another computer's colleagues only while the big office shows them", () => {
  const remote = (officeId: string) => ({ officeId, label: officeId }) as Session['remote'];
  const m = model([
    make('mine', { status: 'call', updatedAt: now - 3 * MIN }),
    make('theirs', { status: 'call', updatedAt: now - 2 * MIN, remote: remote('b') }),
    make('others', { status: 'call', updatedAt: now - MIN, remote: remote('c') }),
  ]);
  const inRoom = (room: string) => todoQueue(m, { ...DEFAULT_WALK, room }).map((w) => w.session.id);
  assert.deepEqual(inRoom('local'), ['mine']);
  assert.deepEqual(inRoom('all'), ['others', 'theirs', 'mine']);
  // This computer's never drop out: nobody sees from another app which office was left open.
  assert.deepEqual(inRoom('b'), ['theirs', 'mine']);
});

/** Presses the shortcut over offices given one after another; whom each press opened. */
function presses(steps: { waiting: Session[]; after?: number; here?: string }[]) {
  let burst: TodoBurst = NO_BURST;
  let at = now;
  return steps.map(({ waiting, after = 1000, here }) => {
    at += after;
    const r = nextTodo(burst, waiting, at, here ?? null);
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

test('the order of a burst stays: one who starts waiting meanwhile comes at the end', () => {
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

test('what the big office reports is checked', () => {
  assert.deepEqual(readWalkView({ room: 'all', sort: 'frequent' }), {
    room: 'all',
    sort: 'frequent',
  });
  for (const bad of [null, undefined, 7, {}, { room: '', sort: 'x' }, { room: 'r'.repeat(401) }])
    assert.deepEqual(readWalkView(bad), DEFAULT_WALK);
});
