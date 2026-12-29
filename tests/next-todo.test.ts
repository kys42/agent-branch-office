import test from 'node:test';
import assert from 'node:assert/strict';
import { NextTodo } from '../desktop/next-todo.js';
import { demoSnapshot } from '../src/lib/demo.js';
import { WALK_BURST_MS, type WalkSort } from '../src/shared/todo-walk.js';
import type { Session, Snapshot } from '../src/shared/types.js';

const MIN = 60_000;
/** An office of idle colleagues but for those calling, the last named the latest. */
function office(...calling: string[]): Snapshot {
  const base = demoSnapshot();
  const now = Date.now();
  const make = (id: string, patch: Partial<Session>): Session => ({
    ...base.sessions[0],
    id,
    nativeId: id,
    status: 'idle',
    updatedAt: now - 30 * MIN,
    openCount: 0,
    events: [],
    activity: undefined,
    runtime: undefined,
    taskStartedAt: undefined,
    resident: undefined,
    pinned: false,
    actor: undefined,
    relation: { kind: 'root', parentNativeId: null, source: 'fixture' },
    zone: 'office',
    ...patch,
  });
  return {
    ...base,
    notices: [],
    sessions: [
      make('resting', {}),
      ...calling.map((id, i) =>
        make(id, { status: 'call', updatedAt: now - (calling.length - i) * MIN, openCount: -i }),
      ),
    ],
  };
}
function setup(read: Snapshot | null) {
  const state = { read, sort: 'recent' as WalkSort, here: null as string | null, at: Date.now() };
  const did: string[] = [];
  const it = new NextTodo({
    office: () => state.read,
    sort: () => state.sort,
    here: () => state.here,
    open: (id) => did.push(id),
    nobody: (known) => did.push(known ? 'nobody' : 'not read yet'),
    now: () => state.at,
  });
  return { state, did, it };
}

test('each press opens the next one waiting, as long as they follow each other', () => {
  const { state, did, it } = setup(office('a', 'b', 'c'));
  it.press();
  it.press();
  state.at += WALK_BURST_MS;
  it.press();
  assert.deepEqual(did, ['c', 'b', 'c']);
});

test("the list's sort and the card with the keys are asked for on each press", () => {
  const { state, did, it } = setup(office('a', 'b', 'c'));
  state.sort = 'frequent';
  state.here = 'a';
  it.press();
  assert.deepEqual(did, ['b']);
});

test('nobody waits is said only once the office was read', () => {
  const { state, did, it } = setup(null);
  it.press();
  state.read = office();
  it.press();
  state.read = office('a');
  it.press();
  assert.deepEqual(did, ['not read yet', 'nobody', 'a']);
});
