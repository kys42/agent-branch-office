import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ListResult, SessionStats } from '../desktop/term-host/protocol.js';
import { builtinListing } from '../desktop/term-list.js';
import { livenessProvesAbsence } from '../desktop/launch-guard.js';
import {
  asleepRow,
  RESTORED_MAX,
  SLEPT_MAX,
  SleepStore,
  type SleepConversation,
  type SleepFile,
  type SleptSession,
} from '../desktop/term-sleep.js';
import {
  LOCATE_EVERY_MS,
  LOCATE_MAX,
  LOCATE_MISS_MAX,
  LOCATE_RECHECK_MS,
  locateDue,
  locateResult,
  nextSnapshot,
  parseSnapshot,
  replacedRecords,
  shownAsleep,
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
  const none = { asleep: [], running: [] };
  assert.deepEqual(restoredRecords(snapshot, { ...OLD }, none, NOW), []);
  assert.deepEqual(restoredRecords(null, NEW, none, NOW), []);
  const records = restoredRecords(
    snapshot,
    NEW,
    {
      // `b` was handed over (#458): its record is there already, by id. `c3` asleep elsewhere.
      asleep: [
        { id: 'b', officeId: 'c2' },
        { id: 'zz', officeId: 'c3' },
      ],
      // `c4` runs in a live session of the new daemon.
      running: ['c4'],
    },
    NOW,
  );
  assert.deepEqual(records, [{ ...entry({ id: 'a' }), at: NOW, restored: { daemon: OLD } }]);
  // No daemon runs (after a Mac restart, before any launch): restored all the same.
  assert.equal(restoredRecords(snapshot, null, none, NOW).length, 4);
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
  over: {
    enabled?: boolean | null;
    known?: Map<string, SleepConversation[]>;
    file?: string;
    /** What `locate` finds (absent: no locate at all). */
    locate?: Map<string, SleepConversation[]>;
    /** The file of the snapshot (default: in memory, never failing). */
    snapshotFile?: SleepFile & { text: string | null };
    excluded?: (e: RestoreEntry) => boolean | null;
    storeFile?: SleepFile;
  } = {},
) {
  let enabled = over.enabled === undefined ? true : over.enabled;
  let known = over.known ?? new Map<string, SleepConversation[]>();
  let now = NOW;
  const file = over.snapshotFile ?? memoryFile(over.file ?? null);
  const store = new SleepStore(over.storeFile ?? memoryFile());
  const located: string[][] = [];
  let knownAt = NOW;
  const r = new TermRestorer({
    enabled: () => enabled,
    conversations: (sessions) =>
      new Map(
        [...known]
          .filter(([id]) => sessions.some((s) => s.id === id))
          .map(([id, conversations]) => [id, { conversations, at: knownAt }]),
      ),
    ...(over.locate && {
      locate: async (sessions: SessionStats[]) => {
        located.push(sessions.map((s) => s.id));
        return new Map([...over.locate!].filter(([id]) => sessions.some((s) => s.id === id)));
      },
    }),
    ...(over.excluded && { excluded: over.excluded }),
    store,
    file,
    now: () => now,
  });
  return {
    r,
    file,
    store,
    located,
    enable: (on: boolean | null) => void (enabled = on),
    know: (next: Map<string, SleepConversation[]>) => void (known = next),
    advance: (ms: number) => void (now += ms),
    /** When main saw what it knows (epoch ms). */
    seenAt: (at: number) => void (knownAt = at),
    now: () => now,
  };
}

/** Lets the restorer's lookups (`locate`) settle. */
const settle = () => new Promise((r) => setImmediate(r));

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

test('restored records are read back from the file with their marker', () => {
  const file = memoryFile();
  new SleepStore(file).add({ ...entry({ id: 'r' }), at: NOW, restored: { daemon: OLD } });
  assert.deepEqual(new SleepStore(file).get('r')?.restored, { daemon: OLD });
});

// ---- Review fixes (#495) ---------------------------------------------------------------------

test('settings not read yet (cold start): the snapshot is neither cleared nor restored', () => {
  const first = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  first.r.observe(list([stats({ id: 'ao-1' })]));
  const kept = first.file.text;
  // After a Mac restart: no daemon, and the office's settings not delivered yet.
  const cold = restorer({ file: kept!, enabled: null });
  assert.deepEqual(cold.r.observe(null), []);
  assert.equal(cold.file.text, kept);
  assert.equal(cold.store.list().length, 0);
  // Once the settings arrive, the next look restores it.
  cold.enable(true);
  assert.equal(cold.r.observe(null).length, 1);
});

test('turned off, the snapshot is cleared on the change itself, without any daemon list', () => {
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  t.r.observe(list([stats({ id: 'ao-1' })]));
  t.r.prefsChanged();
  assert.ok(t.r.current());
  t.enable(null);
  t.r.prefsChanged();
  assert.ok(t.r.current(), 'unknown settings change nothing');
  t.enable(false);
  t.r.prefsChanged();
  assert.equal(t.r.current(), null);
  assert.equal(t.file.text, 'null');
});

test('a session asked to end stays out while a list still shows it live; back if the end failed', () => {
  const t = restorer({
    known: new Map([
      ['ao-1', [conversation()]],
      ['ao-2', [conversation({ id: 'c2', nativeId: '1f8a3c1e-1111-4222-8333-944455556666' })]],
    ]),
  });
  const both = list([stats({ id: 'ao-1' }), stats({ id: 'ao-2' })]);
  t.r.observe(both);
  t.r.forget('ao-1');
  // The kill only signalled: a list right after (or one in flight) still has it live.
  t.r.observe(both);
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-2'],
  );
  // Seen ended: no longer held out (and not in the snapshot either).
  t.r.observe(
    list([stats({ id: 'ao-1', exit: { code: 0, signal: 1, at: 9 } }), stats({ id: 'ao-2' })]),
  );
  t.r.observe(both);
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-1', 'ao-2'],
  );
  // A failed end: listed again at once, even when main no longer knows its conversation.
  t.know(new Map());
  t.r.forget('ao-2');
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-1'],
  );
  t.r.keep('ao-2');
  t.r.observe(both);
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-1', 'ao-2'],
  );
});

test('a live agent session main does not know is located, a few at a time, now and then', async () => {
  const agents = Array.from({ length: LOCATE_MAX + 2 }, (_, i) =>
    stats({ id: `a${i}`, argv: ['/usr/local/bin/claude'] }),
  );
  const shell = stats({ id: 'sh', argv: ['/bin/zsh'] });
  const t = restorer({ locate: new Map([['a0', [conversation()]]]) });
  t.r.observe(list([...agents, shell]));
  await settle();
  // Bounded, and never a shell.
  assert.equal(t.located.length, 1);
  assert.equal(t.located[0].length, LOCATE_MAX);
  assert.ok(!t.located[0].includes('sh'));
  // What it found reached the snapshot as soon as the look finished (no other list needed).
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['a0'],
  );
  // Not again before the next pass; then the never-looked ones first, then the misses due.
  t.r.observe(list([...agents, shell]));
  assert.equal(t.located.length, 1);
  t.advance(LOCATE_EVERY_MS);
  t.r.observe(list([...agents, shell]));
  await settle();
  assert.deepEqual(t.located[1].slice(0, 2), [`a${LOCATE_MAX}`, `a${LOCATE_MAX + 1}`]);
  assert.equal(t.located[1].length, LOCATE_MAX);
  // One found in is not looked at again so soon.
  assert.ok(!t.located[1].includes('a0'));
});

test('a session found nothing in is tried again, later each time, a few times at most', async () => {
  // The pure schedule.
  const miss1 = locateResult(undefined, undefined, 0);
  assert.equal(miss1.misses, 1);
  assert.equal(locateDue(miss1, LOCATE_EVERY_MS - 1), false);
  assert.equal(locateDue(miss1, LOCATE_EVERY_MS), true);
  const miss2 = locateResult(miss1, undefined, 0);
  assert.equal(locateDue(miss2, LOCATE_EVERY_MS), false);
  assert.equal(locateDue(miss2, 2 * LOCATE_EVERY_MS), true);
  let state = miss2;
  for (let i = 2; i < LOCATE_MISS_MAX; i++) state = locateResult(state, undefined, 0);
  assert.equal(state.misses, LOCATE_MISS_MAX);
  assert.equal(locateDue(state, 1e12), false, 'given up after a few');
  const hit = locateResult(state, [conversation()], 0);
  assert.deepEqual([hit.misses, locateDue(hit, LOCATE_RECHECK_MS - 1)], [0, false]);
  assert.equal(locateDue(hit, LOCATE_RECHECK_MS), true);
  // A new conversation the office collects only later (a fresh Codex): found on a retry.
  const found = new Map<string, SleepConversation[]>();
  const t = restorer({ locate: found });
  const one = list([stats({ id: 'new', argv: ['/usr/local/bin/claude'] })]);
  t.r.observe(one);
  await settle();
  assert.equal(t.r.current()?.sessions.length ?? 0, 0);
  found.set('new', [conversation()]);
  t.advance(LOCATE_EVERY_MS);
  t.r.observe(one);
  await settle();
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['new'],
  );
});

test('what a launch started gives way to a newer look; a newer list gives way to nothing older', async () => {
  const c2 = conversation({ id: 'c2', nativeId: '1f8a3c1e-1111-4222-8333-944455556666' });
  const found = new Map([['ao-1', [c2]]]);
  // Main remembers the conversation its launch started, long ago.
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]), locate: found });
  t.seenAt(NOW - LOCATE_RECHECK_MS);
  const one = list([stats({ id: 'ao-1' })]);
  t.r.observe(one);
  await settle();
  // The agent switched (`/resume`): the look found the other conversation, and it wins.
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.officeId),
    ['c2'],
  );
  // A list found the first one again since the look: the newer evidence wins.
  t.advance(1);
  t.seenAt(t.now());
  t.r.observe(one);
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.officeId),
    ['c1'],
  );
  // Seen recently by main: no look of the restore's own.
  const fresh = restorer({ known: new Map([['ao-1', [conversation()]]]), locate: found });
  fresh.r.observe(one);
  await settle();
  assert.equal(fresh.located.length, 0);
});

test('a daemon that says it is stopping changes nothing; its absence afterwards restores', () => {
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]) });
  t.r.observe(list([stats({ id: 'ao-1' })]));
  // SIGTERM: the sessions end with the daemon, seen one by one in its last lists.
  const stopping = list([stats({ id: 'ao-1', exit: { code: null, signal: 1, at: 9 } })]);
  stopping.daemon.stopping = true;
  assert.deepEqual(t.r.observe(stopping), []);
  assert.equal(t.r.current()!.sessions.length, 1);
  assert.equal(t.r.observe(null).length, 1);
});

test('a restore not written is taken back and tried again: the snapshot stays', () => {
  let failing = true;
  const storeFile: SleepFile = {
    read: () => null,
    write: () => {
      if (failing) throw new Error('disk full');
    },
  };
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]), storeFile });
  t.r.observe(list([stats({ id: 'ao-1' })]));
  assert.deepEqual(t.r.observe(null), []);
  assert.equal(t.store.list().length, 0);
  assert.equal(t.r.current()!.sessions.length, 1);
  failing = false;
  assert.equal(t.r.observe(null).length, 1);
  assert.equal(t.r.current(), null);
});

test('a conversation excluded from the office is neither kept nor restored', () => {
  let excludedNow = false;
  const t = restorer({
    known: new Map([
      ['ao-1', [conversation({ officeProject: 'secret' })]],
      ['ao-2', [conversation({ id: 'c2', nativeId: '1f8a3c1e-1111-4222-8333-944455556666' })]],
    ]),
    excluded: (e) => (e.officeProject === 'secret' ? excludedNow : false),
  });
  const both = list([stats({ id: 'ao-1' }), stats({ id: 'ao-2' })]);
  t.r.observe(both);
  assert.equal(t.r.current()!.sessions[0].officeProject, 'secret');
  // Excluded meanwhile, though main no longer knows it (its earlier entry): dropped.
  excludedNow = true;
  t.know(new Map());
  t.r.observe(both);
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-2'],
  );
  // And at the restore itself.
  assert.deepEqual(
    restoredRecords(
      { daemon: OLD, sessions: [entry({ officeProject: 'secret' })] },
      NEW,
      { asleep: [], running: [], excluded: () => true },
      NOW,
    ),
    [],
  );
});

test('the list that restored them shows them at once', async () => {
  const added: SleptSession[] = [];
  const result = await builtinListing({
    supported: true,
    // The daemon's answer is what restores (`TermBuiltin.seen` runs before the list goes on).
    listing: async () => {
      added.push({ ...entry({ id: 'back' }), at: NOW, restored: { daemon: OLD } });
      return list([], NEW);
    },
    hidden: () => false,
    windowOpen: () => false,
    agents: async () => new Map(),
    asleep: () => added.map((r) => asleepRow(r)),
  });
  assert.deepEqual(
    result.sessions.map((r) => [r.id, r.asleep?.restored]),
    [['back', true]],
  );
});

test('a conversation already resumed in the new daemon is not restored twice', async () => {
  // Main remembers nothing (the app restarted with the new daemon): located before the restore.
  const t = restorer({
    file: JSON.stringify({ daemon: OLD, sessions: [entry({ id: 'old' })] }),
    locate: new Map([['new-1', [conversation()]]]),
  });
  const fresh = list([stats({ id: 'new-1', argv: ['/usr/local/bin/claude'] })], NEW);
  assert.deepEqual(t.r.observe(fresh), []);
  // Waiting for the lookup: the snapshot is not given up meanwhile.
  assert.deepEqual(t.r.current()!.daemon, OLD);
  await settle();
  assert.equal(t.store.list().length, 0);
  assert.deepEqual(t.r.current()!.daemon, NEW);
});

test('a fork of the conversation in the new daemon does not count as it running', async () => {
  // `codex fork <old>` names the old conversation in its command line, but runs another one.
  const t = restorer({
    file: JSON.stringify({ daemon: OLD, sessions: [entry({ id: 'old' })] }),
    locate: new Map([['fork', [conversation({ id: 'c9', nativeId: 'f' })]]]),
  });
  t.r.observe(
    list(
      [
        stats({
          id: 'fork',
          argv: ['/usr/local/bin/claude', '--fork-session', '--resume', entry().nativeId],
        }),
      ],
      NEW,
    ),
  );
  await settle();
  assert.deepEqual(
    t.store.list().map((r) => r.id),
    ['old'],
  );
});

test('every unknown session of the new daemon is located, in batches, before the restore', async () => {
  const many = Array.from({ length: LOCATE_MAX * 2 + 3 }, (_, i) =>
    stats({ id: `n${i}`, argv: ['/usr/local/bin/claude'] }),
  );
  const last = many.at(-1)!.id;
  const t = restorer({
    file: JSON.stringify({ daemon: OLD, sessions: [entry({ id: 'old' })] }),
    // The very last one runs the snapshot's conversation again.
    locate: new Map([[last, [conversation()]]]),
  });
  t.r.observe(list(many, NEW));
  await settle();
  await settle();
  assert.deepEqual(
    t.located.map((b) => b.length),
    [LOCATE_MAX, LOCATE_MAX, 3],
  );
  assert.equal(t.store.list().length, 0, 'found running in the last batch: not restored');
});

test('a batch of restored records is written once, and a failed write loses nothing', () => {
  let writes = 0;
  let failing = false;
  let text: string | null = null;
  const store = new SleepStore({
    read: () => text,
    write: (t) => {
      writes++;
      if (failing) throw new Error('disk full');
      text = t;
    },
  });
  for (let i = 0; i < RESTORED_MAX; i++)
    store.add({ ...entry({ id: `r${i}` }), at: i, restored: { daemon: OLD } });
  writes = 0;
  const batch = [1, 2, 3].map((i) => ({
    ...entry({ id: `b${i}` }),
    at: NOW + i,
    restored: { daemon: OLD },
  }));
  failing = true;
  assert.equal(store.addAll(batch), false);
  assert.equal(writes, 1);
  // Nothing it would have pushed out is gone, and nothing of the batch is in.
  assert.equal(store.list().length, RESTORED_MAX);
  assert.ok(store.get('r0'));
  assert.equal(store.get('b1'), undefined);
  failing = false;
  writes = 0;
  assert.equal(store.addAll(batch), true);
  assert.equal(writes, 1);
  assert.ok(store.get('b3'));
  assert.equal(store.get('r0'), undefined);
});

test('a clear that could not be written is tried again', () => {
  let failing = false;
  const snapshotFile = {
    text: null as string | null,
    read: () => snapshotFile.text,
    write: (t: string) => {
      if (failing) throw new Error('disk full');
      snapshotFile.text = t;
    },
  };
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]), snapshotFile });
  t.r.observe(list([stats({ id: 'ao-1' })]));
  assert.ok(snapshotFile.text && snapshotFile.text !== 'null');
  failing = true;
  t.enable(false);
  t.r.prefsChanged();
  assert.notEqual(snapshotFile.text, 'null');
  failing = false;
  t.r.observe(list([stats({ id: 'ao-1' })]));
  assert.equal(snapshotFile.text, 'null');
});

test('restored records never push out conversations put to sleep', () => {
  const store = new SleepStore(memoryFile());
  for (let i = 0; i < SLEPT_MAX; i++) store.add({ ...entry({ id: `n${i}` }), at: i });
  for (let i = 0; i < RESTORED_MAX + 3; i++)
    store.add({ ...entry({ id: `r${i}` }), at: NOW + i, restored: { daemon: OLD } });
  assert.equal(store.list().filter((r) => !r.restored).length, SLEPT_MAX);
  assert.equal(store.list().filter((r) => r.restored).length, RESTORED_MAX);
  assert.ok(store.get('n0'));
  assert.equal(store.get('r0'), undefined);
});

// ---- Review fixes, round 3 -------------------------------------------------------------------

test('a newer snapshot of a conversation replaces its older restored record; a run retires it', () => {
  const old = { ...entry({ id: 'first', cwd: '/old' }), at: 1, restored: { daemon: OLD } };
  // Restored once, then resumed from its card in another folder with prompts (lists closed).
  const t = restorer({
    file: JSON.stringify({ daemon: NEW, sessions: [entry({ id: 'second', cwd: '/new' })] }),
  });
  t.store.add(old);
  const third = { pid: 5, startedAt: 45_000_000 };
  const added = t.r.observe(list([], third));
  assert.deepEqual(
    added.map((r) => [r.id, r.cwd]),
    [['second', '/new']],
  );
  assert.deepEqual(
    t.store.list().map((r) => r.id),
    ['second'],
  );
  // A sleep's record (not restored) of the conversation still wins over the snapshot.
  assert.deepEqual(
    restoredRecords(
      { daemon: OLD, sessions: [entry({ id: 'x' })] },
      NEW,
      { asleep: [{ id: 'nap', officeId: 'c1' }], running: [] },
      NOW,
    ),
    [],
  );
  assert.deepEqual(replacedRecords([old, { ...old, id: 'nap', restored: undefined }], [entry()]), [
    'first',
  ]);
  // Seen running in a live session: an older restored record is retired at once.
  const r = restorer({ known: new Map([['live', [conversation()]]]) });
  r.store.add(old);
  r.r.observe(list([stats({ id: 'live' })]));
  assert.equal(r.store.list().length, 0);
});

test('a miss keeps the last success: a newer look still beats an older launch', async () => {
  const hit = locateResult(undefined, [conversation({ id: 'c2' })], 100);
  const miss = locateResult(hit, undefined, 200);
  assert.deepEqual([miss.found?.[0].id, miss.foundAt, miss.misses, miss.at], ['c2', 100, 1, 200]);
  const c2 = conversation({ id: 'c2', nativeId: '1f8a3c1e-1111-4222-8333-944455556666' });
  const found = new Map([['ao-1', [c2]]]);
  const t = restorer({ known: new Map([['ao-1', [conversation()]]]), locate: found });
  t.seenAt(NOW - LOCATE_RECHECK_MS);
  const one = list([stats({ id: 'ao-1' })]);
  t.r.observe(one);
  await settle();
  // The next look finds nothing (a lookup hiccup): the earlier success still stands.
  found.clear();
  t.advance(LOCATE_RECHECK_MS);
  t.r.observe(one);
  await settle();
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.officeId),
    ['c2'],
  );
});

test('what a list found after the daemon answered reaches the snapshot at once', () => {
  const t = restorer();
  t.r.observe(list([stats({ id: 'ao-1' })]));
  assert.equal(t.r.current()?.sessions.length ?? 0, 0);
  // builtinListing then finds the conversation (main remembers it): fed back, no new list.
  t.know(new Map([['ao-1', [conversation()]]]));
  t.r.refresh();
  assert.deepEqual(
    t.r.current()!.sessions.map((e) => e.id),
    ['ao-1'],
  );
  // Before any list, nothing happens.
  const none = restorer({ file: JSON.stringify({ daemon: OLD, sessions: [entry()] }) });
  none.r.refresh();
  assert.equal(none.store.list().length, 0);
});

test('restored rows of a conversation excluded from the office now are not shown', () => {
  const rows: SleptSession[] = [
    { ...entry({ id: 'a', officeProject: 'secret' }), at: 1, restored: { daemon: OLD } },
    { ...entry({ id: 'b', officeProject: 'secret' }), at: 2 },
    { ...entry({ id: 'c' }), at: 3, restored: { daemon: OLD } },
  ];
  const excluded = (r: SleptSession) => r.officeProject === 'secret';
  assert.deepEqual(
    shownAsleep(rows, excluded).map((r) => r.id),
    ['b', 'c'],
  );
  // Not known yet (settings not read): shown.
  assert.equal(shownAsleep(rows, () => null).length, 3);
});

test('no restored row whose wake could not succeed on this platform', () => {
  assert.equal(livenessProvesAbsence('claude', 'linux'), true);
  assert.equal(livenessProvesAbsence('codex', 'darwin'), true);
  assert.equal(livenessProvesAbsence('codex', 'linux'), false);
  assert.equal(livenessProvesAbsence('antigravity', 'linux'), false);
  const snapshot = {
    daemon: OLD,
    sessions: [entry({ id: 'cl' }), entry({ id: 'cx', provider: 'codex', officeId: 'c2' })],
  };
  const records = restoredRecords(
    snapshot,
    null,
    {
      asleep: [],
      running: [],
      wakeable: (e) => livenessProvesAbsence(e.provider as 'claude' | 'codex', 'linux'),
    },
    NOW,
  );
  assert.deepEqual(
    records.map((r) => r.id),
    ['cl'],
  );
});

test('a batch is merged into the file as it is now: another instance’s records stay', () => {
  const file = memoryFile();
  const mine = new SleepStore(file);
  mine.list();
  // Another instance of the app wrote a sleep meanwhile.
  new SleepStore(file).add({ ...entry({ id: 'theirs' }), at: 5 });
  assert.equal(
    mine.addAll([{ ...entry({ id: 'back', officeId: 'c2' }), at: 6, restored: { daemon: OLD } }]),
    true,
  );
  assert.deepEqual(
    new SleepStore(file).list().map((r) => r.id),
    ['theirs', 'back'],
  );
});

test('a session that appears during the lookup before a restore is looked at too', async () => {
  let sessions = [stats({ id: 'n1', argv: ['/usr/local/bin/claude'] })];
  const t = restorer({
    file: JSON.stringify({ daemon: OLD, sessions: [entry({ id: 'old' })] }),
    // The late one runs the snapshot's conversation again.
    locate: new Map([['late', [conversation()]]]),
  });
  t.r.observe(list(sessions, NEW));
  // Meanwhile another session starts, and a list shows it while the first lookup runs.
  sessions = [...sessions, stats({ id: 'late', argv: ['/usr/local/bin/claude'] })];
  t.r.observe(list(sessions, NEW));
  await settle();
  await settle();
  assert.deepEqual(t.located, [['n1'], ['late']]);
  assert.equal(t.store.list().length, 0, 'found running: not restored');
});
