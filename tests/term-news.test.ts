import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseRecords } from '../server/adapters/normalize.js';
import { OfficeStore } from '../server/store.js';
import { demoSnapshot } from '../src/lib/demo.js';
import {
  builtinListing,
  hideListing,
  ManagerListed,
  managerReads,
  officeListing,
  withOfficeNews,
  TERM_REPLIES_MAX,
} from '../desktop/term-list.js';
import type { ListResult } from '../desktop/term-host/protocol.js';
import {
  foldGroups,
  groupRows,
  newsCounts,
  nextCalling,
  rowNews,
  rowPlace,
  twinFolders,
  type BuiltinSessionRow,
  type TermNews,
} from '../src/shared/term-list.js';
import { officeZone } from '../src/shared/office.js';
import { buildOfficeModel, waitsForPerson } from '../src/shared/office-model.js';
import { isTodoGroup } from '../src/shared/triage.js';
import type { OfficeNotice, Preferences, Session, Snapshot } from '../src/shared/types.js';

/** What waits for the person in the terminal list (#572): the office's own rule, per row. */

const now = Date.now();
const session = (id: string, patch: Partial<Session> = {}): Session => ({
  ...demoSnapshot().sessions[0],
  id,
  nativeId: id,
  status: 'idle',
  updatedAt: now - 10 * 60_000,
  events: [],
  activity: undefined,
  taskStartedAt: undefined,
  resident: undefined,
  remote: undefined,
  archived: false,
  branch: null,
  workspace: undefined,
  zone: undefined,
  pinned: false,
  hiddenAt: undefined,
  returnedAt: undefined,
  relation: undefined,
  parentId: null,
  origin: undefined,
  runtime: undefined,
  observedStatus: undefined,
  ...patch,
});
/** The office as it stands: what main reads from its latest snapshot. */
const officeOf = (
  sessions: Session[],
  notices: OfficeNotice[] = [],
  preferences: Partial<Preferences> = {},
): Snapshot => {
  const prefs = { ...demoSnapshot().preferences, ...preferences };
  return {
    ...demoSnapshot(),
    noticeStats: undefined,
    // Zones as the store gives them: by the person's own hours.
    sessions: sessions.map((s) => ({ ...s, zone: officeZone(s, prefs, now) })),
    notices,
    preferences: prefs,
  };
};
const notice = (
  sessionId: string,
  id: string,
  patch: Partial<OfficeNotice> = {},
): OfficeNotice => ({
  id,
  sessionId,
  eventId: id,
  kind: 'reply',
  phase: 'final',
  text: '결과 본문',
  at: now,
  receivedAt: now,
  version: 'v1',
  seenAt: null,
  viewedAt: null,
  dismissedAt: null,
  resolvedAt: null,
  bootstrap: false,
  ...patch,
});
const row = (id: string, agents: string[], over: Partial<BuiltinSessionRow> = {}) =>
  ({
    id,
    program: 'claude',
    cwd: '/work/app',
    agents: agents.map((a) => ({ id: a, name: a, provider: 'claude' })),
    startedAt: 1,
    windowOpen: false,
    attached: 0,
    project: { key: 'p', name: 'p' },
    ...over,
  }) as BuiltinSessionRow;
const withNews = (id: string, news: TermNews | null, over: Partial<BuiltinSessionRow> = {}) =>
  row(id, [], {
    agents: [{ id, name: id, provider: 'claude', ...(news && { news }) }],
    ...over,
  });

test('a conversation carries the office’s own state: calling, a new result, or neither', () => {
  const office = officeOf(
    [
      session('calls', { status: 'call' }),
      session('fails'),
      session('done'),
      session('seen'),
      session('works', { status: 'work', updatedAt: now - 1_000 }),
    ],
    [
      notice('fails', 'f', { kind: 'error', phase: undefined }),
      notice('done', 'd'),
      notice('seen', 's', { seenAt: now }),
      // Interim words are no result.
      notice('works', 'w', { phase: 'commentary' }),
    ],
  );
  const rows = withOfficeNews(
    ['calls', 'fails', 'done', 'seen', 'works', 'gone'].map((id) => row(id, [id])),
    office,
    { now },
  );
  assert.deepEqual(
    rows.map((r) => [r.id, rowNews(r)]),
    [
      ['calls', 'calling'],
      ['fails', 'calling'],
      ['done', 'result'],
      ['seen', null],
      ['works', null],
      ['gone', null],
    ],
  );
  // Asleep and ended rows the same.
  const [sleeps, ended] = withOfficeNews(
    [
      row('1', ['done'], { asleep: { at: 1 } }),
      row('2', ['calls'], { exit: { code: 0, signal: null, at: 1 } }),
    ],
    office,
    { now },
  );
  assert.deepEqual([rowNews(sleeps), rowNews(ended)], ['result', 'calling']);
});

test('a row takes the strongest of its conversations', () => {
  const office = officeOf(
    [session('done'), session('calls', { status: 'call' })],
    [notice('done', 'd')],
  );
  const [both] = withOfficeNews([row('1', ['done', 'calls'])], office, { now });
  assert.equal(rowNews(both), 'calling');
  assert.equal(rowNews({ agents: [] }), null);
});

test('replies to read come without their text; what was told before is not kept', () => {
  const [told] = withOfficeNews(
    [row('1', ['a'])],
    officeOf(
      [session('a', { branch: 'feat/x' })],
      [
        notice('a', 'old', { seenAt: now, at: now - 5 }),
        notice('a', 'new'),
        notice('a', 'call', { kind: 'attention', phase: undefined }),
      ],
    ),
    { now, selected: '1' },
  );
  // Final replies only, the unread first: a call is never among what looking reads.
  assert.deepEqual(
    told.agents[0].replies?.map((r) => [r.id, r.version, !!r.seenAt]),
    [
      ['new', 'v1', false],
      ['old', 'v1', true],
    ],
  );
  assert.equal(JSON.stringify(told).includes('결과 본문'), false);
  assert.equal(told.agents[0].branch, 'feat/x');
  // An ended row keeps its conversation, not the state it had: here the office let go of it.
  const [later] = withOfficeNews([told], officeOf([]), { now, selected: '1' });
  assert.equal(rowNews(later), null);
  assert.equal(later.agents[0].replies, undefined);
  assert.equal(later.agents[0].branch, undefined);
  const many = Array.from({ length: TERM_REPLIES_MAX + 20 }, (_, i) =>
    notice('a', `n${i}`, { seenAt: now }),
  );
  const [bounded] = withOfficeNews(
    [row('1', ['a'])],
    officeOf([session('a')], [...many, notice('a', 'unread', { at: 1 })]),
    { now, selected: '1' },
  );
  assert.equal(bounded.agents[0].replies?.length, TERM_REPLIES_MAX);
  assert.equal(bounded.agents[0].replies?.[0].id, 'unread');
});

test('only the session the manager shows carries its replies, and only while it runs', () => {
  const office = officeOf([session('a'), session('b')], [notice('a', 'ra'), notice('b', 'rb')]);
  const carried = (rows: BuiltinSessionRow[], selected?: string | null) =>
    withOfficeNews(rows, office, { now, selected }).map((r) =>
      r.agents.flatMap((a) => (a.replies ?? []).map((n) => n.id)),
    );
  const rows = [row('1', ['a']), row('2', ['b'])];
  assert.deepEqual(carried(rows, '1'), [['ra'], []]);
  // Settings' list, or nothing chosen yet.
  assert.deepEqual(carried(rows), [[], []]);
  // Ended: what the conversation said may be on another screen by now. Asleep: there is none.
  const exit = { code: 0, signal: null, at: now };
  assert.deepEqual(carried([row('1', ['a'], { exit })], '1'), [[]]);
  assert.deepEqual(carried([row('1', ['a'], { asleep: { at: now } })], '1'), [[]]);
  // Their marks stay all the same: the result is still unread.
  const [ended] = withOfficeNews([row('1', ['a'], { exit })], office, { now, selected: '1' });
  assert.equal(rowNews(ended), 'result');
});

test('the manager marks read only final replies of the session it shows', () => {
  const office = officeOf(
    [session('a'), session('b')],
    [
      notice('a', 'ra'),
      notice('a', 'call', { kind: 'attention', phase: undefined }),
      notice('b', 'rb'),
    ],
  );
  const listed = withOfficeNews([row('1', ['a']), row('2', ['b'])], office, { now, selected: '1' });
  const receipt = (id: string) => ({ id, version: 'v1' });
  const all = ['ra', 'call', 'rb', 'unknown'].map(receipt);
  assert.deepEqual(managerReads([receipt('ra')], listed, '1'), [receipt('ra')]);
  // One that is no such reply refuses them all: the page would think that one read as well.
  for (const other of all.slice(1))
    assert.deepEqual(managerReads([receipt('ra'), other], listed, '1'), [], other.id);
  // The reply went on since that list: another version is another reply.
  assert.deepEqual(managerReads([{ id: 'ra', version: 'v2' }], listed, '1'), []);
  // It moved to another session meanwhile, or shows none.
  assert.deepEqual(managerReads([receipt('ra')], listed, '2'), []);
  assert.deepEqual(managerReads([receipt('ra')], listed, null), []);
  // Nothing but a receipt's own two fields goes on; what is none is dropped.
  assert.deepEqual(managerReads([{ ...receipt('ra'), more: 1 }], listed, '1'), [receipt('ra')]);
  for (const bad of [null, 'ra', {}, [null, 'ra', { id: 'ra' }, { id: 1, version: 'v1' }]])
    assert.deepEqual(managerReads(bad, listed, '1'), []);
  // By the settings as they are now, not as the page last heard them.
  const by = (patch: Partial<Preferences>) =>
    managerReads([receipt('ra')], listed, '1', { ...demoSnapshot().preferences, ...patch }).length;
  assert.deepEqual(
    [by({}), by({ readOnOpen: true }), by({ readOnOpen: false }), by({ privacy: true })],
    [1, 1, 0, 0],
  );
});

test('lists answered out of order: what the manager may read is the newest one’s', async () => {
  const receipt = { id: 'ra', version: 'v2' };
  const listing = (version: string) =>
    officeListing(
      { supported: true, hidden: false, daemon: null, sessions: [row('1', ['a'])] },
      officeOf([session('a')], [notice('a', 'ra', { version })]),
      { now, selected: '1' },
    );
  const listed = new ManagerListed();
  assert.deepEqual(listed.reads([receipt], '1'), []);
  let late = (_: ReturnType<typeof listing>) => {};
  const older = listed.tell(() => new Promise((done) => (late = done)));
  await listed.tell(async () => listing('v2'));
  assert.deepEqual(listed.reads([receipt], '1'), [receipt]);
  // The older question's answer still goes to whoever asked, and changes nothing here.
  late(listing('v1'));
  assert.equal((await older).sessions[0].agents[0].replies?.[0].version, 'v1');
  assert.deepEqual(listed.reads([receipt], '1'), [receipt]);
  // One that failed says nothing; the next counts.
  await assert.rejects(listed.tell(() => Promise.reject(new Error('busy'))));
  await listed.tell(async () => listing('v3'));
  assert.deepEqual(listed.reads([receipt], '1'), []);
});

/** One colleague per case, each with a terminal of its own (its helpers have none). */
const HOUR = 3_600_000;
const askUser = {
  type: 'tool_use',
  id: 'toolu-ask',
  name: 'AskUserQuestion',
  input: { questions: [{ question: '어느 색?', options: [{ label: '빨강' }] }] },
};
const helperOf = (host: string, id: string, patch: Partial<Session> = {}) =>
  session(id, {
    parentId: host,
    relation: { kind: 'subagent', parentNativeId: host } as Session['relation'],
    status: 'call',
    updatedAt: now - 60_000,
    ...patch,
  });
const call = (id: string, patch: Partial<OfficeNotice> = {}) =>
  notice(id, `call:${id}`, { kind: 'attention', phase: undefined, ...patch });
const CASES: Record<string, { sessions: Session[]; notices?: OfficeNotice[] }> = {
  'waiting now': { sessions: [session('now', { status: 'call' })] },
  // Gone home the store says `sleep`, never `call`: what still waits is the unread question.
  'a question unread past the off-work time': {
    sessions: [session('old', { status: 'sleep', updatedAt: now - 5 * HOUR })],
    notices: [call('old', { at: now - 5 * HOUR })],
  },
  'one gone home with nothing unread': {
    sessions: [session('home', { status: 'sleep', updatedAt: now - 5 * HOUR })],
    notices: [call('home', { at: now - 5 * HOUR, seenAt: now })],
  },
  'waiting that long, pinned to its desk': {
    sessions: [session('pin', { status: 'call', updatedAt: now - 5 * HOUR, pinned: true })],
  },
  'an unread result past the off-work time': {
    sessions: [session('late', { status: 'sleep', updatedAt: now - 5 * HOUR })],
    notices: [notice('late', 'rl', { at: now - 5 * HOUR })],
  },
  'resting in the office with an unread result': {
    sessions: [session('rest', { updatedAt: now - 3 * HOUR })],
    notices: [notice('rest', 'rr', { at: now - 3 * HOUR })],
  },
  'hidden with a call already waiting': {
    sessions: [session('hid', { status: 'call', updatedAt: now - HOUR, hiddenAt: now - HOUR / 2 })],
    notices: [call('hid', { at: now - HOUR })],
  },
  'hidden with a result from before': {
    sessions: [session('hidr', { updatedAt: now - HOUR, hiddenAt: now - HOUR / 2 })],
    notices: [notice('hidr', 'rh', { at: now - HOUR })],
  },
  'hidden, then asked something new': {
    sessions: [session('back', { status: 'call', updatedAt: now - 60_000, hiddenAt: now - HOUR })],
    notices: [call('back', { at: now - 60_000 })],
  },
  'archived with an unread question': {
    sessions: [session('arch', { status: 'leave', archived: true })],
    notices: [call('arch')],
  },
  'a helper waiting in its colleague’s terminal': {
    sessions: [session('host'), helperOf('host', 'help')],
  },
  'a helper waiting while its colleague is off work': {
    sessions: [
      session('hostz', { status: 'sleep', updatedAt: now - 5 * HOUR }),
      helperOf('hostz', 'helpz'),
    ],
  },
  'a helper hidden on its own': {
    sessions: [
      session('host2'),
      helperOf('host2', 'help2', { updatedAt: now - HOUR, hiddenAt: now - HOUR / 2 }),
    ],
  },
  'a hidden colleague’s helper, waiting since before': {
    sessions: [
      session('host3', { updatedAt: now - HOUR, hiddenAt: now - HOUR / 2 }),
      helperOf('host3', 'help3', { updatedAt: now - HOUR }),
    ],
  },
  'a scheduled run’s result': {
    sessions: [session('cron', { origin: { kind: 'scheduled' } as Session['origin'] })],
    notices: [notice('cron', 'rc', { background: true })],
  },
};

/** The marked rows with a terminal for each of these conversations. */
const marks = (office: Snapshot, sessions = office.sessions) =>
  withOfficeNews(
    sessions.map((s) => row(`t-${s.id}`, [s.id])),
    office,
    { now },
  ).flatMap((r) => (rowNews(r) ? [[r.agents[0].id, rowNews(r)!] as const] : []));
/** Who waits by the office's own model (`waitsForPerson`), for something of its own. */
const waiting = (office: Snapshot) => {
  const model = buildOfficeModel(office, now);
  return office.sessions.flatMap((s) => {
    const v = model.view(s.id);
    if (!v || !waitsForPerson(v) || !isTodoGroup(v.group)) return [];
    return [[s.id, v.group === 'attention' ? 'calling' : 'result'] as const];
  });
};

test('the marks are the office model’s own, whatever the case, each at one row', () => {
  const same = (name: string, office: Snapshot) => {
    const told = marks(office);
    assert.deepEqual(told, waiting(office), name);
    // Its helpers without a terminal: as many marks, theirs at the colleague's.
    const mains = marks(
      office,
      office.sessions.filter((s) => !s.relation),
    );
    assert.equal(mains.length, told.length, name);
    return { told: told.map(([id]) => id), mains: mains.map(([id]) => id) };
  };
  const alone = Object.entries(CASES).map(([name, { sessions, notices }]) =>
    same(name, officeOf(sessions, notices)),
  );
  const everyone = officeOf(
    Object.values(CASES).flatMap((c) => c.sessions),
    Object.values(CASES).flatMap((c) => c.notices ?? []),
  );
  const all = same('all of them together', everyone);
  assert.deepEqual(
    all.told,
    alone.flatMap((a) => a.told),
  );
  // Who that is: those gone home too, nobody hidden or archived; a helper's call at the helper.
  const own = ['now', 'old', 'pin', 'late', 'rest', 'back'];
  assert.deepEqual(all.told, [...own, 'help', 'helpz']);
  assert.deepEqual(all.mains, [...own, 'host', 'hostz']);
  // More than the office's own numbers, which leave the lounge out (STATUS-POLICY §3).
  const { attention, results } = buildOfficeModel(everyone, now).counts;
  assert.ok(all.told.length > attention + results);
});

test('a helper’s call is told where the helper runs, else at its colleague: one question, one row', () => {
  const told = (office: Snapshot, rows: BuiltinSessionRow[]) => {
    const listed = withOfficeNews(rows, office, { now });
    return [listed.map(rowNews), newsCounts(listed).calling];
  };
  const [host, help] = [row('1', ['host']), row('2', ['help'])];
  const office = officeOf([session('host'), helperOf('host', 'help')]);
  // The colleague waits by the office's rule, but its terminal has no question to answer.
  assert.equal(waitsForPerson(buildOfficeModel(office, now).view('host')!), true);
  assert.deepEqual(told(office, [host, help]), [[null, 'calling'], 1]);
  assert.deepEqual(told(office, [host]), [['calling'], 1]);
  // A result of the colleague's own stays its own; without the helper's row the call is stronger.
  const both = officeOf([session('host'), helperOf('host', 'help')], [notice('host', 'r')]);
  assert.deepEqual(told(both, [host, help]), [['result', 'calling'], 1]);
  assert.deepEqual(told(both, [host]), [['calling'], 1]);
  // Whichever of the two the office lists first.
  const turned = { ...both, sessions: [...both.sessions].reverse() };
  assert.deepEqual(told(turned, [host]), [['calling'], 1]);
  // A helper's helper: at the nearest one listed.
  const deep = officeOf([
    session('host'),
    helperOf('host', 'help', { status: 'work' }),
    helperOf('help', 'deep'),
  ]);
  assert.deepEqual(told(deep, [host, help]), [[null, 'calling'], 1]);
  assert.deepEqual(told(deep, [host]), [['calling'], 1]);
});

test('a colleague of several runs is told at the run that says it', () => {
  const actor = { id: 'fox', name: '여우' } as Session['actor'];
  const rows = [row('1', ['one']), row('2', ['two'])];
  const told = (office: Snapshot) => withOfficeNews(rows, office, { now }).map(rowNews);
  const runs = [session('one', { actor }), session('two', { actor, updatedAt: now - 60_000 })];
  assert.deepEqual(told(officeOf(runs, [notice('one', 'r')])), ['result', null]);
  assert.deepEqual(told(officeOf(runs, [call('one')])), ['calling', null]);
});

test('the off-work time changes no mark, by the real store’s own clock', async () => {
  const start = Date.now();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-term-news-'));
  mock.timers.enable({ apis: ['Date'], now: start });
  const store = new OfficeStore(dir);
  try {
    const line = (id: string, n: number, type: string, message: object) => ({
      sessionId: id,
      cwd: '/tmp/term-news',
      uuid: `${id}-${n}`,
      timestamp: new Date(start - 3_000 + n * 1_000).toISOString(),
      type,
      message: { ...message, id: `m-${id}-${n}` },
    });
    const parsed = [
      ['asks', 'tool_use', askUser],
      ['done', 'end_turn', { type: 'text', text: '끝' }],
    ].map(([id, stop_reason, content]) =>
      parseRecords(
        [
          line(id as string, 0, 'user', { role: 'user', content: '색을 골라 주세요' }),
          line(id as string, 1, 'assistant', {
            role: 'assistant',
            stop_reason,
            content: [content],
          }),
        ],
        {
          provider: 'claude',
          sourcePath: `/tmp/term-news/${id}.jsonl`,
          mtime: start,
          now: start,
        },
      ),
    );
    store.upsert(parsed, 'claude');
    const [asks, done] = parsed.map((s) => s.id);
    const at = (age: number) => {
      mock.timers.setTime(Math.max(...parsed.map((s) => s.updatedAt)) + age);
      const office: Snapshot = {
        ...demoSnapshot(),
        noticeStats: undefined,
        sessions: store.list(),
        notices: store.noticeView().notices,
        preferences: store.preferences() as Preferences,
      };
      const rows = withOfficeNews([row('1', [asks]), row('2', [done])], office, {
        now: Date.now(),
      });
      return {
        zones: [asks, done].map((id) => office.sessions.find((s) => s.id === id)?.zone),
        news: rows.map(rowNews),
      };
    };
    for (const hours of [4, 1]) {
      store.preferences({ standbyHours: hours });
      assert.deepEqual(at(hours * HOUR - 5_000), {
        zones: ['office', 'office'],
        news: ['calling', 'result'],
      });
      assert.deepEqual(at(hours * HOUR + 5_000), {
        zones: ['waiting', 'waiting'],
        news: ['calling', 'result'],
      });
    }
    // Archived by age: nobody waits there any more.
    assert.deepEqual(at(7 * 24 * HOUR + 5_000), {
      zones: ['archive', 'archive'],
      news: [null, null],
    });
  } finally {
    store.close();
    mock.timers.reset();
    await rm(dir, { recursive: true, force: true });
  }
});

test('the finished list: hidden, before the office answered, or with its news', () => {
  const listing = {
    supported: true,
    hidden: false,
    daemon: null,
    sessions: [row('1', ['a'], { project: { key: '/work/app', name: 'app' } })],
  };
  const office = officeOf([session('a', { status: 'call' })]);
  const told = officeListing(listing, office, { now });
  assert.equal(rowNews(told.sessions[0]), 'calling');
  assert.equal(told.early, undefined);
  const early = officeListing(listing, null, { now });
  assert.equal(early.early, true);
  assert.equal(early.sessions[0].cwd, '/work/app');
  // Hiding turned on while the list was read, or before it.
  const masked = officeListing(listing, officeOf(office.sessions, [], { privacy: true }), { now });
  assert.equal(masked.hidden, true);
  assert.deepEqual([masked.sessions[0].cwd, masked.sessions[0].agents], ['', []]);
  assert.equal(officeListing({ ...listing, hidden: true }, office, { now }).sessions[0].cwd, '');
});

test('a conversation resumed in another session waits once, where it runs now', () => {
  const office = officeOf(
    [session('a', { status: 'call', branch: 'feat/x' })],
    [notice('a', 'r', { at: 1 })],
  );
  const exit = { code: 0, signal: null, at: 5 };
  // As main lists them: running, asleep, ended (the latest first).
  for (const at of [{}, { asleep: { at: 1 } }, { exit: { ...exit, at: 9 } }]) {
    const [now1, old] = withOfficeNews(
      [row('new', ['a'], at), row('old', ['a'], { agent: true, exit })],
      office,
      { now, selected: 'old' },
    );
    assert.equal(rowNews(now1), 'calling');
    assert.equal(rowNews(old), null);
    assert.equal(old.agents[0].replies, undefined);
    // It still names the conversation and its branch.
    assert.equal(old.agents[0].branch, 'feat/x');
    assert.deepEqual(newsCounts([now1, old]), { calling: 1, result: 0 });
  }
});

test('hidden screen content: only the named fields of a row leave, whatever it gains later', () => {
  const secret = '비밀';
  const full = {
    ...row('1', ['a'], {
      agent: true,
      program: secret,
      cwd: `/work/${secret}`,
      project: { key: secret, name: secret },
      rss: 5,
      output: 7,
      reopen: true,
      restart: true,
      failed: 'generic',
      exit: { code: 0, signal: null, at: 1 },
      asleep: { at: 1, restored: true },
    }),
    later: secret,
  };
  full.agents[0].name = secret;
  const [masked] = hideListing({
    supported: true,
    hidden: false,
    daemon: null,
    sessions: [full],
  }).sessions;
  assert.deepEqual(masked, {
    id: '1',
    program: '',
    cwd: '',
    agents: [],
    startedAt: 1,
    pid: undefined,
    rss: 5,
    output: 7,
    windowOpen: false,
    attached: 0,
    failed: 'generic',
    exit: { code: 0, signal: null, at: 1 },
    asleep: { at: 1, restored: true },
  });
  assert.equal(JSON.stringify(masked).includes(secret), false);
});

test('another office’s session of the same id tells nothing here', () => {
  const [r] = withOfficeNews(
    [row('1', ['a'])],
    officeOf([session('a', { status: 'call', remote: { officeId: 'p' } as Session['remote'] })]),
    { now },
  );
  assert.equal(rowNews(r), null);
});

test('counts, and the next one waiting: list order, folded rows included, wrapping', () => {
  const rows = [
    withNews('a', null),
    withNews('b', 'calling'),
    withNews('c', 'result'),
    withNews('d', 'calling', { asleep: { at: 1 } }),
    withNews('e', 'calling', { project: { key: 'q', name: 'q' } }),
  ];
  assert.deepEqual(newsCounts(rows), { calling: 3, result: 1 });
  const groups = foldGroups(groupRows(rows), { fold: true });
  assert.deepEqual(
    groups[0].folded.map((r) => r.id),
    ['d'],
  );
  const from = (id: string | null) => nextCalling(groups, id)?.id;
  assert.deepEqual(
    [from(null), from('a'), from('b'), from('d'), from('e')],
    ['b', 'b', 'd', 'e', 'b'],
  );
  // One waiting and it is the one shown: itself; none waiting: nothing.
  const one = foldGroups(groupRows([withNews('a', 'calling')]), { fold: true });
  assert.equal(nextCalling(one, 'a')?.id, 'a');
  assert.equal(
    nextCalling(foldGroups(groupRows([withNews('a', 'result')]), { fold: true }), null),
    null,
  );
});

test('the simple line: the branch, else the folder when nothing else says it', () => {
  const branch = row('1', [], {
    agents: [
      { id: 'n', name: 'n', provider: 'claude' },
      { id: 'o', name: 'o', provider: 'claude', branch: 'feat/x' },
    ],
  });
  assert.deepEqual(rowPlace(branch), { kind: 'branch', text: 'feat/x' });
  const plain = row('1', [], { cwd: '/work/app/web/' });
  assert.deepEqual(rowPlace(plain), { kind: 'folder', text: 'web' });
  assert.deepEqual(rowPlace(row('1', [], { cwd: 'C:\\work\\web' })), {
    kind: 'folder',
    text: 'web',
  });
  // The heading says it, or the title is the path itself.
  assert.equal(rowPlace(row('1', [], { cwd: '/x/p' })), null);
  assert.equal(rowPlace(plain, 'path'), null);
  assert.equal(rowPlace(row('1', [], { cwd: '' })), null);
});

test('rows of one project whose lines would read the same add their folders', () => {
  const on = (id: string, branch: string, cwd: string, program = 'claude') =>
    row(id, [], {
      program,
      cwd,
      agents: [{ id, name: id, provider: 'claude', ...(branch && { branch }) }],
    });
  const twins = (...rows: BuiltinSessionRow[]) => Object.fromEntries(twinFolders(rows));
  assert.deepEqual(twins(on('1', 'main', '/w/api'), on('2', 'main', '/w/web')), {
    1: 'api',
    2: 'web',
  });
  // Told apart already (another branch or program), the same folder, or no branch on the line.
  assert.deepEqual(twins(on('1', 'main', '/w/api'), on('2', 'x', '/w/web')), {});
  assert.deepEqual(twins(on('1', 'main', '/w/api'), on('2', 'main', '/w/web', 'codex')), {});
  assert.deepEqual(twins(on('1', 'main', '/w/api'), on('2', 'main', '/w/api')), {});
  assert.deepEqual(twins(on('1', '', '/w/api'), on('2', '', '/w/web')), {});
});

test('a detached checkout is no branch; a commit label is not a name', () => {
  const branchOf = (patch: Partial<Session>) =>
    withOfficeNews([row('1', ['a'])], officeOf([session('a', patch)]), { now })[0].agents[0].branch;
  assert.equal(branchOf({ branch: 'HEAD' }), undefined);
  assert.equal(branchOf({ branch: null }), undefined);
  assert.equal(branchOf({ branch: 'main' }), 'main');
});

test('the listing says which programs are agents, and nothing of it while hidden', async () => {
  const s = (id: string, argv: string[]) => ({
    id,
    pid: 1,
    argv,
    cwd: '/work/app',
    cols: 80,
    rows: 24,
    createdAt: 1,
    scrollbackLines: 0,
    approxBytes: 0,
    bytesIn: 0,
    bytesOut: 0,
    bytesWritten: 0,
    droppedBytes: 0,
    attached: 0,
  });
  const listing = async () =>
    ({
      daemon: { pid: 9, protocol: 2, startedAt: 5 },
      sessions: [s('a', ['/usr/local/bin/codex']), s('b', ['/bin/zsh', '-l'])],
      total: { rss: 1 },
    }) as unknown as ListResult;
  const deps = (hidden: boolean) => ({
    supported: true,
    listing,
    hidden: () => hidden,
    windowOpen: () => false,
    agents: async () => new Map(),
    rowLine: () => 'detail' as const,
    reading: () => ({ enabled: true, dwellMs: 1500 }),
  });
  const shown = await builtinListing(deps(false));
  assert.deepEqual(shown.sessions.map((r) => [r.id, !!r.agent]).sort(), [
    ['a', true],
    ['b', false],
  ]);
  assert.equal(shown.rowLine, 'detail');
  assert.deepEqual(shown.reading, { enabled: true, dwellMs: 1500 });
  const masked = await builtinListing(deps(true));
  assert.ok(masked.sessions.every((r) => !r.agent));
});

// ─── Its project, its card, whether it rests (#573) ────────────────────────────────────────────

const inZone = (id: string, area?: string) =>
  session(id, {
    cwd: '/work/app',
    project: 'app',
    workspace: { key: 'repo:app', name: 'app' } as Session['workspace'],
    area: area ? { key: `area:${area}`, name: area, ruleId: 'r', match: 'path' } : undefined,
  });

test('an asleep or ended row stands under the project the office has its conversation in now', () => {
  const kept = { project: { key: 'repo:app', name: 'app' } };
  const rows = [
    row('live', ['a'], kept),
    row('asleep', ['b'], { ...kept, asleep: { at: now } }),
    row('ended', ['c'], { ...kept, exit: { code: 0, signal: null, at: now } }),
  ];
  const office = officeOf(['a', 'b', 'c'].map((id) => inZone(id, '결제')));
  const projects = withOfficeNews(rows, office, { now }).map((r) => r.project);
  assert.deepEqual(
    projects.map((p) => p?.name),
    ['결제', '결제', '결제'],
  );
  assert.equal(new Set(projects.map((p) => p?.key)).size, 1);
  // Out of the zone again.
  const back = withOfficeNews(rows, officeOf(['a', 'b', 'c'].map((id) => inZone(id))), { now });
  assert.equal(new Set(back.map((r) => r.project?.key)).size, 1);
  assert.notEqual(back[1].project?.key, projects[1]?.key);
});

test('its conversation gone from the office: as its folder is there now, else as it was', () => {
  const asleep = row('z', ['gone'], {
    project: { key: 'old', name: 'old' },
    asleep: { at: now },
  });
  const [there] = withOfficeNews([asleep], officeOf([inZone('a')]), { now });
  const [neighbour] = withOfficeNews([row('n', ['a'])], officeOf([inZone('a')]), { now });
  assert.equal(there.project?.key, neighbour.project?.key);
  const elsewhere = session('b', { cwd: '/other', project: 'other' });
  const [kept] = withOfficeNews([asleep], officeOf([elsewhere]), { now });
  assert.deepEqual(kept.project, { key: 'old', name: 'old' });
});

test('a session at work or waiting is told so, by the same rule that keeps it awake', () => {
  const states: Partial<Session>[] = [
    { status: 'idle' },
    { status: 'work' },
    { status: 'think' },
    { status: 'call' },
    { status: 'idle', runtime: { phase: 'needs-input' } as Session['runtime'] },
  ];
  const office = officeOf(states.map((patch, i) => session(`s${i}`, patch)));
  const rows = states.map((_, i) => row(`${i}`, [`s${i}`]));
  assert.deepEqual(
    withOfficeNews(rows, office, { now }).map((r) => !!r.agents[0].busy),
    [false, true, true, true, true],
  );
  // Not kept from an earlier list.
  const was = row('0', ['s0']);
  was.agents[0].busy = true;
  assert.equal(withOfficeNews([was], office, { now })[0].agents[0].busy, undefined);
});

test('a row opens the card of the colleague its conversation is, one for all its runs', async () => {
  const actor = { id: 'agent:worker', name: '일꾼' } as Session['actor'];
  const office = officeOf([
    session('first', { actor, updatedAt: now - HOUR }),
    session('latest', { actor, updatedAt: now }),
    session('host'),
    helperOf('host', 'help'),
    session('asks', { status: 'call' }),
  ]);
  const listed = new ManagerListed();
  const rows = [
    row('1', ['first']),
    row('2', ['latest']),
    row('3', ['help']),
    row('4', []),
    row('5', ['host', 'asks']),
  ];
  await listed.tell(async () =>
    officeListing({ supported: true, hidden: false, daemon: null, sessions: rows }, office, {
      now,
    }),
  );
  const card = (id: unknown, at = office) => listed.colleague(id, at);
  const model = buildOfficeModel(office);
  assert.equal(card('1'), model.ownerOf('first')?.id);
  assert.equal(card('1'), card('2'), 'one card for both runs');
  assert.equal(card('3'), 'help', 'a helper has its own');
  assert.equal(card('4'), null);
  // Several there: the one waiting for the person.
  assert.equal(card('5'), 'asks');
  assert.equal(card('nope'), null);
  assert.equal(card('1', officeOf(office.sessions, [], { privacy: true })), null);
});
