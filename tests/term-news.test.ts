import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import {
  builtinListing,
  hideListing,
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
  type BuiltinSessionRow,
  type TermNews,
} from '../src/shared/term-list.js';
import type { OfficeNotice, Session } from '../src/shared/types.js';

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
  ...patch,
});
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
  const office = {
    sessions: [
      session('calls', { status: 'call' }),
      session('fails'),
      session('done'),
      session('seen'),
      session('works', { status: 'work', updatedAt: now - 1_000 }),
    ],
    notices: [
      notice('fails', 'f', { kind: 'error', phase: undefined }),
      notice('done', 'd'),
      notice('seen', 's', { seenAt: now }),
      // Interim words are no result.
      notice('works', 'w', { phase: 'commentary' }),
    ],
  };
  const rows = withOfficeNews(
    ['calls', 'fails', 'done', 'seen', 'works', 'gone'].map((id) => row(id, [id])),
    office,
    now,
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
    now,
  );
  assert.deepEqual([rowNews(sleeps), rowNews(ended)], ['result', 'calling']);
});

test('a row takes the strongest of its conversations', () => {
  const office = {
    sessions: [session('done'), session('calls', { status: 'call' })],
    notices: [notice('done', 'd')],
  };
  const [both] = withOfficeNews([row('1', ['done', 'calls'])], office, now);
  assert.equal(rowNews(both), 'calling');
  assert.equal(rowNews({ agents: [] }), null);
});

test('replies to read come without their text; what was told before is not kept', () => {
  const [told] = withOfficeNews(
    [row('1', ['a'])],
    {
      sessions: [session('a', { branch: 'feat/x' })],
      notices: [
        notice('a', 'old', { seenAt: now, at: now - 5 }),
        notice('a', 'new'),
        notice('a', 'call', { kind: 'attention', phase: undefined }),
      ],
    },
    now,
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
  const [later] = withOfficeNews([told], { sessions: [], notices: [] }, now);
  assert.equal(rowNews(later), null);
  assert.equal(later.agents[0].replies, undefined);
  assert.equal(later.agents[0].branch, undefined);
  const many = Array.from({ length: TERM_REPLIES_MAX + 20 }, (_, i) =>
    notice('a', `n${i}`, { seenAt: now }),
  );
  const [bounded] = withOfficeNews(
    [row('1', ['a'])],
    { sessions: [session('a')], notices: [...many, notice('a', 'unread', { at: 1 })] },
    now,
  );
  assert.equal(bounded.agents[0].replies?.length, TERM_REPLIES_MAX);
  assert.equal(bounded.agents[0].replies?.[0].id, 'unread');
});

test('an ended row reads only what its own screen can show', () => {
  const office = {
    sessions: [session('a')],
    notices: [
      notice('a', 'before', { at: 1_000 }),
      // Said later, where the conversation was resumed.
      notice('a', 'after', { at: 3_000 }),
    ],
  };
  const read = (r: BuiltinSessionRow, ranAt?: number) =>
    withOfficeNews([r], office, now, () => ranAt)[0].agents[0].replies?.map((x) => x.id);
  const exit = { code: 0, signal: null, at: 2_000 };
  assert.deepEqual(read(row('1', ['a'], { agent: true })), ['after', 'before']);
  assert.deepEqual(read(row('1', ['a'], { agent: true, exit })), ['before']);
  // Its news stays: the office still has an unread result.
  const [ended] = withOfficeNews([row('1', ['a'], { agent: true, exit })], office, now);
  assert.equal(rowNews(ended), 'result');
  // An agent started by hand in a shell can leave long before the shell ends: until it was last
  // seen there, and nothing when that is not known.
  const shell = row('1', ['a'], { program: 'zsh', exit: { ...exit, at: 9_000 } });
  assert.deepEqual(read(shell, 2_000), ['before']);
  assert.equal(read(shell), undefined);
  assert.deepEqual(read({ ...shell, exit }, 8_000), ['before'], 'never past the exit');
  // Asleep: it has no screen.
  assert.equal(read(row('1', ['a'], { agent: true, asleep: { at: 5_000 } })), undefined);
});

test('a conversation resumed in another session waits once, where it runs now', () => {
  const office = {
    sessions: [session('a', { status: 'call', branch: 'feat/x' })],
    notices: [notice('a', 'r', { at: 1 })],
  };
  const exit = { code: 0, signal: null, at: 5 };
  // As main lists them: running, asleep, ended (the latest first).
  for (const at of [{}, { asleep: { at: 1 } }, { exit: { ...exit, at: 9 } }]) {
    const [now1, old] = withOfficeNews(
      [row('new', ['a'], at), row('old', ['a'], { agent: true, exit })],
      office,
      now,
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
    {
      sessions: [session('a', { status: 'call', remote: { officeId: 'p' } as Session['remote'] })],
      notices: [],
    },
    now,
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

test('a detached checkout is no branch; a commit label is not a name', () => {
  const branchOf = (patch: Partial<Session>) =>
    withOfficeNews([row('1', ['a'])], { sessions: [session('a', patch)], notices: [] }, now)[0]
      .agents[0].branch;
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
