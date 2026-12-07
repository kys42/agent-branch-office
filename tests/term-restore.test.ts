import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ListResult, SessionStats } from '../desktop/term-host/protocol.js';
import {
  asleepRow,
  SLEPT_MAX,
  SleepStore,
  type SleepConversation,
  type SleepFile,
  type SleptSession,
} from '../desktop/term-sleep.js';
import {
  nextSnapshot,
  parseSnapshot,
  RESTORE_MAX,
  restoredRecords,
  restoreEntry,
  sameDaemon,
  TermRestorer,
  type RestoreEntry,
  type RestoreSnapshot,
} from '../desktop/term-restore.js';

/** Sessions open before the daemon went away (#494): snapshot, restore, the store and the row. */

const NOW = 50_000_000;
const OLD = { pid: 9, startedAt: 500 };
const NEW = { pid: 77, startedAt: 40_000_000 };

const stats = (over: Partial<SessionStats>): SessionStats => ({
  id: 'ao-1',
  pid: 100,
  argv: ['/usr/local/bin/claude', '--resume', 'x'],
  cwd: '/work/app',
  cols: 200,
  rows: 50,
  createdAt: 1_000,
  scrollbackLines: 0,
  approxBytes: 0,
  bytesIn: 0,
  bytesOut: 0,
  bytesWritten: 0,
  droppedBytes: 0,
  attached: 0,
  ...over,
});

const list = (sessions: SessionStats[], daemon = OLD): ListResult => ({
  daemon: { ...daemon, protocol: 2 },
  sessions,
  total: {
    sessions: sessions.length,
    live: sessions.filter((s) => !s.exit).length,
    clients: 1,
    scrollbackLines: 0,
    approxBytes: 0,
    bytesIn: 0,
    bytesOut: 0,
    rss: 0,
    heapUsed: 0,
    arrayBuffers: 0,
  },
});

const conversation = (over: Partial<SleepConversation> = {}): SleepConversation => ({
  id: 'c1',
  provider: 'claude',
  nativeId: '0f8a3c1e-1111-4222-8333-944455556666',
  status: 'work',
  updatedAt: NOW,
  name: '버터',
  ...over,
});

const entry = (over: Partial<RestoreEntry> = {}): RestoreEntry => ({
  id: 'ao-1',
  provider: 'claude',
  nativeId: '0f8a3c1e-1111-4222-8333-944455556666',
  cwd: '/work/app',
  program: 'claude',
  startedAt: 1_000,
  officeId: 'c1',
  name: '버터',
  skipPermissions: false,
  ...over,
});

const memoryFile = (text: string | null = null): SleepFile & { text: string | null } => {
  const f = {
    text,
    writes: 0,
    read: () => f.text,
    write: (t: string) => void ((f.text = t), f.writes++),
  };
  return f;
};

test('an entry only for a live session running its one conversation’s agent, resumable', () => {
  const e = restoreEntry(
    stats({ argv: ['/usr/local/bin/claude', '--dangerously-skip-permissions'] }),
    [conversation({ alias: '앨리스' })],
  );
  assert.deepEqual(e, {
    ...entry({ alias: '앨리스' }),
    skipPermissions: true,
  });
  // Working right now is fine: a snapshot is not a sleep (nothing is ended).
  assert.ok(restoreEntry(stats({}), [conversation({ status: 'work', phase: 'working' })]));
  // A shell, two conversations, none, an ended session: nothing to resume.
  assert.equal(restoreEntry(stats({ argv: ['/bin/zsh'] }), [conversation()]), null);
  assert.equal(
    restoreEntry(stats({}), [conversation(), conversation({ id: 'c2', nativeId: 'x' })]),
    null,
  );
  assert.equal(restoreEntry(stats({}), []), null);
  assert.equal(
    restoreEntry(stats({ exit: { code: 0, signal: null, at: 2_000 } }), [conversation()]),
    null,
  );
  // The adapter refuses to resume this id (not a Claude session id).
  assert.equal(restoreEntry(stats({}), [conversation({ nativeId: 'not a uuid; rm -rf' })]), null);
});

test('the snapshot follows its daemon: ended and gone sessions leave, unknown ones keep theirs', () => {
  const before: RestoreSnapshot = {
    daemon: OLD,
    sessions: [entry({ id: 'a' }), entry({ id: 'b' }), entry({ id: 'c' }), entry({ id: 'd' })],
  };
  const next = nextSnapshot(
    before,
    list([
      // Not known now (the app restarted): keeps its earlier entry.
      stats({ id: 'a' }),
      // Known, and no longer resumable (two conversations now): leaves.
      stats({ id: 'b' }),
      // Ended by itself while the daemon lives: leaves (its ended row offers 이어서 다시 열기).
      stats({ id: 'c', exit: { code: 0, signal: null, at: 9 } }),
      // New and known.
      stats({ id: 'e' }),
      // `d` is gone from the daemon: leaves.
    ]),
    new Map<string, RestoreEntry | null>([
      ['b', null],
      ['c', entry({ id: 'c' })],
      ['e', entry({ id: 'e', officeId: 'c5' })],
    ]),
  );
  assert.deepEqual(next.daemon, OLD);
  assert.deepEqual(
    next.sessions.map((e) => e.id),
    ['a', 'e'],
  );
  // Another daemon's snapshot is not carried over.
  const other = nextSnapshot(before, list([stats({ id: 'a' })], NEW), new Map());
  assert.deepEqual(other, { daemon: NEW, sessions: [] });
  // At most RESTORE_MAX, the latest kept.
  const many = Array.from({ length: RESTORE_MAX + 5 }, (_, i) => stats({ id: `s${i}` }));
  const big = nextSnapshot(null, list(many), new Map(many.map((s) => [s.id, entry({ id: s.id })])));
  assert.equal(big.sessions.length, RESTORE_MAX);
  assert.equal(big.sessions.at(-1)!.id, `s${RESTORE_MAX + 4}`);
});

test('a different daemon (or none) turns the snapshot into restored asleep records', () => {
  const snapshot: RestoreSnapshot = {
    daemon: OLD,
    sessions: [
      entry({ id: 'a', officeId: 'c1' }),
      entry({ id: 'b', officeId: 'c2' }),
      entry({ id: 'c', officeId: 'c3' }),
      entry({ id: 'd', officeId: 'c4' }),
      // The same conversation twice: one record.
      entry({ id: 'e', officeId: 'c1' }),
    ],
  };
  // The same daemon: nothing.
  assert.deepEqual(restoredRecords(snapshot, { ...OLD }, [], [], NOW), []);
  assert.deepEqual(restoredRecords(null, NEW, [], [], NOW), []);
  const records = restoredRecords(
    snapshot,
    NEW,
    // `b` was handed over (#458): its record is there already, by id. `c3` asleep elsewhere.
    [
      { id: 'b', officeId: 'c2' },
      { id: 'zz', officeId: 'c3' },
    ],
    // `c4` runs in a live session of the new daemon.
    ['c4'],
    NOW,
  );
  assert.deepEqual(records, [{ ...entry({ id: 'a' }), at: NOW, restored: { daemon: OLD } }]);
  // No daemon runs (after a Mac restart, before any launch): restored all the same.
  assert.equal(restoredRecords(snapshot, null, [], [], NOW).length, 4);
  assert.equal(sameDaemon(null, null), false);
});

test('a broken or foreign snapshot file is none; bad entries are skipped', () => {
  assert.equal(parseSnapshot(null), null);
  assert.equal(parseSnapshot('null'), null);
  assert.equal(parseSnapshot('{oops'), null);
  assert.equal(parseSnapshot(JSON.stringify({ daemon: { pid: 'x' }, sessions: [] })), null);
  assert.deepEqual(parseSnapshot(JSON.stringify({ daemon: OLD, sessions: [entry(), { id: 3 }] })), {
    daemon: OLD,
    sessions: [entry()],
  });
});

/** A restorer over in-memory files, with the conversations main would know. */
function restorer(
  over: { enabled?: boolean; known?: Map<string, SleepConversation[]>; file?: string } = {},
) {
  let enabled = over.enabled ?? true;
  let known = over.known ?? new Map<string, SleepConversation[]>();
  const file = memoryFile(over.file ?? null);
  const store = new SleepStore(memoryFile());
  const r = new TermRestorer({
    enabled: () => enabled,
    conversations: (sessions) =>
      new Map([...known].filter(([id]) => sessions.some((s) => s.id === id))),
    store,
    file,
    now: () => NOW,
  });
  return {
    r,
    file,
    store,
    enable: (on: boolean) => void (enabled = on),
    know: (next: Map<string, SleepConversation[]>) => void (known = next),
  };
}

test('restart: sessions open in the earlier daemon come back asleep, marked, once', () => {
  const t = restorer({
    known: new Map([
      ['ao-1', [conversation()]],
      ['ao-2', [conversation({ id: 'c2', nativeId: '1f8a3c1e-1111-4222-8333-944455556666' })]],
      ['shell', []],
    ]),
  });
  assert.deepEqual(
    t.r.observe(list([stats({ id: 'ao-1' }), stats({ id: 'ao-2' }), stats({ id: 'shell' })])),
    [],
  );
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-1', 'ao-2'],
  );
  // Written once; the same list again writes nothing.
  const writes = (t.file as unknown as { writes: number }).writes;
  t.r.observe(list([stats({ id: 'ao-1' }), stats({ id: 'ao-2' }), stats({ id: 'shell' })]));
  assert.equal((t.file as unknown as { writes: number }).writes, writes);
  // The person ended ao-2 (or it slept, or was handed over): never restored.
  t.r.forget('ao-2');
  // The daemon goes away; after the restart none runs yet.
  const added = t.r.observe(null);
  assert.deepEqual(
    added.map((r) => [r.id, r.restored]),
    [['ao-1', { daemon: OLD }]],
  );
  assert.deepEqual(
    t.store.list().map((r) => r.id),
    ['ao-1'],
  );
  assert.equal(t.r.current(), null);
  // Seen again (and a new daemon later): nothing twice.
  assert.deepEqual(t.r.observe(null), []);
  assert.deepEqual(t.r.observe(list([], NEW)), []);
  // Its row says so.
  assert.deepEqual(asleepRow(t.store.list()[0]).asleep, { at: NOW, restored: true });
});

test('the snapshot survives an app restart with the daemon still running', () => {
  const first = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  first.r.observe(list([stats({ id: 'ao-1' })]));
  // A new app: it knows nothing of ao-1's conversation yet, the daemon is the same.
  const second = restorer({ file: first.file.text! });
  second.r.observe(list([stats({ id: 'ao-1' })]));
  assert.deepEqual(
    second.r.current()!.sessions.map((e) => e.id),
    ['ao-1'],
  );
  // Then the daemon is replaced (a crash): restored.
  assert.equal(second.r.observe(list([], NEW)).length, 1);
});

test('not restored: a handover’s records, a conversation already running anew, a failed list', () => {
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  t.r.observe(list([stats({ id: 'ao-1' })]));
  // A failed look changes nothing.
  assert.deepEqual(t.r.observe(new Error('timeout')), []);
  assert.equal(t.r.current()!.sessions.length, 1);
  // The new daemon already runs the conversation (resumed some other way).
  t.know(new Map([['new-1', [conversation()]]]));
  assert.deepEqual(t.r.observe(list([stats({ id: 'new-1' })], NEW)), []);
  assert.equal(t.store.list().length, 0);
  // Its own snapshot now is the new daemon's.
  assert.deepEqual(t.r.current()!.daemon, NEW);

  const h = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  h.r.observe(list([stats({ id: 'ao-1' })]));
  // A handover recorded it (#458) before the old daemon stopped.
  h.store.add({ ...entry(), at: NOW, handover: { window: true } } as SleptSession);
  assert.deepEqual(h.r.observe(list([], NEW)), []);
  assert.deepEqual(
    h.store.list().map((r) => [r.id, !!r.handover, !!r.restored]),
    [['ao-1', true, false]],
  );
});

test('off: nothing is kept or restored, and turning it on later brings back nothing old', () => {
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  t.r.observe(list([stats({ id: 'ao-1' })]));
  t.enable(false);
  assert.deepEqual(t.r.observe(list([stats({ id: 'ao-1' })])), []);
  assert.equal(t.r.current(), null);
  t.enable(true);
  assert.deepEqual(t.r.observe(list([], NEW)), []);
  assert.equal(t.store.list().length, 0);
});

test('restored records are ordinary asleep ones in the store’s limit', () => {
  const store = new SleepStore(memoryFile());
  for (let i = 0; i < SLEPT_MAX; i++) store.add({ ...entry({ id: `n${i}` }), at: i });
  store.add({ ...entry({ id: 'r' }), at: NOW, restored: { daemon: OLD } });
  assert.equal(store.list().length, SLEPT_MAX);
  assert.ok(store.get('r')?.restored);
  // Read back from its file with the marker.
  const file = memoryFile();
  new SleepStore(file).add({ ...entry({ id: 'r' }), at: NOW, restored: { daemon: OLD } });
  assert.deepEqual(new SleepStore(file).get('r')?.restored, { daemon: OLD });
});
