import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ListResult, SessionStats } from '../desktop/term-host/protocol.js';
import { AGENT_TIMERS, agentTimers, claudeDue, dueNow } from '../desktop/agent-timers.js';
import { planHandover } from '../desktop/term-handover.js';
import {
  SleepError,
  SleepNotice,
  sleepBlock,
  sleepNoticeDue,
  SleepStore,
  TermSleeper,
  type SleepCandidate,
  type SleepConversation,
  type SleepFile,
} from '../desktop/term-sleep.js';

// #535 review: sleeping is on by default now, so a session whose agent waits on a clock of its
// own (a /loop, a scheduled wakeup, a cron job, background work in its own process) never sleeps:
// sleeping would silently drop that work. Each agent's adapter reads its own records.

const MIN = 60_000;
const NOW = Date.parse('2026-12-16T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const use = (at: number, id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: iso(at),
    message: { content: [{ type: 'tool_use', id, name, input }] },
  });
const result = (at: number, id: string, text: string, isError = false) =>
  JSON.stringify({
    type: 'user',
    timestamp: iso(at),
    message: {
      content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }],
    },
  });
const said = (at: number, text: string) =>
  JSON.stringify({ type: 'user', timestamp: iso(at), message: { content: text } });
const filler = (at: number) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: iso(at),
    message: { content: [{ type: 'text', text: 'done' }] },
  });
const notification = (id: string, status: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n</task-notification>`;

test('claude: a scheduled wakeup is due until its delay has passed (plus a grace), not after', () => {
  const lines = [
    use(NOW - 10 * MIN, 'tu1', 'ScheduleWakeup', { delaySeconds: 1200 }),
    result(NOW - 10 * MIN, 'tu1', 'Scheduled wakeup in 1200s'),
  ];
  assert.equal(dueNow(claudeDue(lines), NOW), true, 'fires in 10 minutes');
  assert.equal(dueNow(claudeDue(lines), NOW + 14 * MIN), true, 'a little late: still due');
  assert.equal(dueNow(claudeDue(lines), NOW + 20 * MIN), false, 'long past: the loop ended');
  // The latest one taken decides: a loop told to stop holds nothing.
  const stopped = [
    ...lines,
    use(NOW - 5 * MIN, 'tu2', 'ScheduleWakeup', { stop: true }),
    result(NOW - 5 * MIN, 'tu2', 'Loop stopped'),
  ];
  assert.equal(dueNow(claudeDue(stopped), NOW), false);
});

test('claude: a wakeup change counts only once taken; refused or unanswered, the one before stays (#536 review 3)', () => {
  const set = [
    use(NOW - 10 * MIN, 'tu1', 'ScheduleWakeup', { delaySeconds: 1200 }),
    result(NOW - 10 * MIN, 'tu1', 'Scheduled'),
  ];
  // A stop asked for, no answer yet: the earlier wakeup still stands.
  const asked = [...set, use(NOW - 5 * MIN, 'tu2', 'ScheduleWakeup', { stop: true })];
  assert.equal(dueNow(claudeDue(asked), NOW), true);
  // Refused: still stands.
  assert.equal(
    dueNow(claudeDue([...asked, result(NOW - 5 * MIN, 'tu2', 'denied', true)]), NOW),
    true,
  );
  // A shorter delay refused does not cut the earlier one short.
  const shorter = [
    ...set,
    use(NOW - 5 * MIN, 'tu3', 'ScheduleWakeup', { delaySeconds: 60 }),
    result(NOW - 5 * MIN, 'tu3', 'denied', true),
  ];
  assert.equal(dueNow(claudeDue(shorter), NOW + 10 * MIN), true);
  // A first wakeup asked for and not answered yet: it may be set.
  const pending = [use(NOW - MIN, 'tu4', 'ScheduleWakeup', { delaySeconds: 600 })];
  assert.equal(dueNow(claudeDue(pending), NOW), true);
  // A delay it cannot read: not known when it fires, so held (for a day).
  const unreadable = [
    use(NOW - MIN, 'tu5', 'ScheduleWakeup', { delaySeconds: 'soon' }),
    result(NOW - MIN, 'tu5', 'Scheduled'),
  ];
  assert.equal(dueNow(claudeDue(unreadable), NOW), true);
  assert.equal(dueNow(claudeDue(unreadable), NOW + 24 * 60 * MIN), false);
});

test('claude: not known is held for every kind (an unanswered call, an unread id) (#536 review 3)', () => {
  // Each kind asked for with no answer yet: held.
  for (const [name, input] of [
    ['ScheduleWakeup', { delaySeconds: 300 }],
    ['CronCreate', { cron: '*/5 * * * *' }],
    ['Bash', { command: 'x', run_in_background: true }],
    ['Agent', { prompt: 'x', run_in_background: true }],
    ['Monitor', { command: 'tail -f log' }],
  ] as const)
    assert.equal(
      dueNow(claudeDue([use(NOW - MIN, 'tq', name, input as Record<string, unknown>)]), NOW),
      true,
      name,
    );
  // A cron job whose answer names no id: held for its time (nothing can delete it by id).
  const unnamedCron = [
    use(NOW - MIN, 'tc', 'CronCreate', { cron: '*/5 * * * *' }),
    result(NOW - MIN, 'tc', 'Scheduled.'),
  ];
  assert.equal(dueNow(claudeDue(unnamedCron), NOW), true);
  // A delete or a stop without an id it can read changes nothing.
  const cron = [
    use(NOW - MIN, 'td', 'CronCreate', { cron: '*/5 * * * *' }),
    result(NOW - MIN, 'td', 'Scheduled job 1234abcd.'),
    use(NOW, 'te', 'CronDelete', {}),
    result(NOW, 'te', 'Deleted'),
  ];
  assert.equal(dueNow(claudeDue(cron), NOW), true);
});

test('claude: a cron job holds it until deleted; a one-shot for a day, a recurring one for its 7 days', () => {
  const made = [
    use(NOW - 60 * MIN, 'tu1', 'CronCreate', { cron: '*/30 * * * *', prompt: 'check CI' }),
    result(NOW - 60 * MIN, 'tu1', 'Scheduled recurring job 5a1b2c3d (every 30 minutes).'),
  ];
  assert.equal(dueNow(claudeDue(made), NOW), true);
  assert.equal(dueNow(claudeDue(made), NOW + 6 * 24 * 60 * MIN), true);
  assert.equal(dueNow(claudeDue(made), NOW + 8 * 24 * 60 * MIN), false, 'expired by itself');
  // A deletion counts only once its own result says it worked (#536 review).
  const asked = [...made, use(NOW - 5 * MIN, 'tu2', 'CronDelete', { id: '5a1b2c3d' })];
  assert.equal(dueNow(claudeDue(asked), NOW), true, 'asked, no result yet: still there');
  assert.equal(
    dueNow(claudeDue([...asked, result(NOW - 5 * MIN, 'tu2', 'No such job', true)]), NOW),
    true,
    'refused: still there',
  );
  const deleted = [...asked, result(NOW - 5 * MIN, 'tu2', 'Deleted job 5a1b2c3d.')];
  assert.equal(dueNow(claudeDue(deleted), NOW), false);
  const once = [
    use(NOW - 60 * MIN, 'tu3', 'CronCreate', { cron: '0 9 * * *', recurring: false }),
    result(NOW - 60 * MIN, 'tu3', 'Scheduled one-shot job 77aa88bb.'),
  ];
  assert.equal(dueNow(claudeDue(once), NOW), true);
  assert.equal(dueNow(claudeDue(once), NOW + 24 * 60 * MIN), false);
  // A cron call that failed never made a job.
  const failed = [
    use(NOW - 60 * MIN, 'tu4', 'CronCreate', { cron: 'bad' }),
    result(NOW - 60 * MIN, 'tu4', 'Invalid cron expression', true),
  ];
  assert.equal(dueNow(claudeDue(failed), NOW), false);
});

test('claude: background work is due until its notification says it is over, or it is stopped', () => {
  const started = [
    use(NOW - 30 * MIN, 'tu1', 'Bash', { command: 'npm test', run_in_background: true }),
    result(NOW - 30 * MIN, 'tu1', 'Command running in background with ID: b7k2p. Output…'),
    filler(NOW - 29 * MIN),
  ];
  assert.equal(dueNow(claudeDue(started), NOW), true);
  assert.equal(
    dueNow(claudeDue([...started, said(NOW - 2 * MIN, notification('b7k2p', 'completed'))]), NOW),
    false,
  );
  const stopping = [...started, use(NOW - 2 * MIN, 'tu2', 'TaskStop', { task_id: 'b7k2p' })];
  assert.equal(dueNow(claudeDue(stopping), NOW), true, 'asked to stop, no result: still running');
  assert.equal(
    dueNow(claudeDue([...stopping, result(NOW - 2 * MIN, 'tu2', 'No task b7k2p', true)]), NOW),
    true,
    'the stop failed: still running',
  );
  assert.equal(
    dueNow(claudeDue([...stopping, result(NOW - 2 * MIN, 'tu2', 'Stopped task b7k2p')]), NOW),
    false,
  );
  // KillShell (older name) the same way.
  const killed = [
    ...started,
    use(NOW - 2 * MIN, 'tu3', 'KillShell', { shell_id: 'b7k2p' }),
    result(NOW - 2 * MIN, 'tu3', 'Killed'),
  ];
  assert.equal(dueNow(claudeDue(killed), NOW), false);
  // Another task's notification does not end this one.
  assert.equal(
    dueNow(claudeDue([...started, said(NOW, notification('zz9', 'completed'))]), NOW),
    true,
  );
  // A background agent and a monitor the same way.
  const agent = [
    use(NOW - 30 * MIN, 'tu3', 'Agent', { prompt: 'review', run_in_background: true }),
    result(NOW - 30 * MIN, 'tu3', 'Async agent launched successfully. agentId: a1b2c3'),
  ];
  assert.equal(dueNow(claudeDue(agent), NOW), true);
  assert.equal(
    dueNow(claudeDue([...agent, said(NOW, notification('a1b2c3', 'failed'))]), NOW),
    false,
  );
  const monitor = [
    use(NOW - 30 * MIN, 'tu4', 'Monitor', { command: 'tail -f log' }),
    result(NOW - 30 * MIN, 'tu4', 'Monitor started with ID: m55'),
  ];
  assert.equal(dueNow(claudeDue(monitor), NOW), true);
  // Its result names no id: held for a day, then let go. An error never started.
  const unnamed = [
    use(NOW - 30 * MIN, 'tu5', 'Bash', { command: 'x', run_in_background: true }),
    result(NOW - 30 * MIN, 'tu5', 'started'),
  ];
  assert.equal(dueNow(claudeDue(unnamed), NOW), true);
  assert.equal(dueNow(claudeDue(unnamed), NOW + 24 * 60 * MIN), false);
  const refused = [
    use(NOW - 30 * MIN, 'tu6', 'Bash', { command: 'x', run_in_background: true }),
    result(NOW - 30 * MIN, 'tu6', 'denied', true),
  ];
  assert.equal(dueNow(claudeDue(refused), NOW), false);
});

test('claude: nothing of the kind, or unreadable lines: nothing due', () => {
  assert.equal(dueNow(claudeDue([filler(NOW), 'not json', '']), NOW), false);
  assert.equal(dueNow(claudeDue([]), NOW), false);
});

test('the adapters: Claude reads its record file (not known without one); Codex has no clock of its own', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ao-timers-'));
  try {
    const file = path.join(dir, 'session.jsonl');
    await writeFile(
      file,
      [filler(NOW - 40 * MIN), use(NOW - 5 * MIN, 'tu1', 'ScheduleWakeup', { delaySeconds: 600 })]
        .map((l) => l + '\n')
        .join(''),
    );
    const claude = agentTimers('claude');
    assert.equal(await claude.pending({ nativeId: 'x', sourcePath: file }, NOW), true);
    assert.equal(await claude.pending({ nativeId: 'x', sourcePath: file }, NOW + 60 * MIN), false);
    assert.equal(await claude.pending({ nativeId: 'x' }, NOW), null, 'no record: not known');
    assert.equal(
      await claude.pending({ nativeId: 'x', sourcePath: path.join(dir, 'missing.jsonl') }, NOW),
      null,
      'unreadable: not known',
    );
    // Changed on disk: read again.
    await writeFile(file, filler(NOW) + '\n');
    assert.equal(await claude.pending({ nativeId: 'x', sourcePath: file }, NOW), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.equal(await agentTimers('codex').pending({ nativeId: 'x' }, NOW), false);
  assert.equal(await agentTimers('nobody').pending({ nativeId: 'x' }, NOW), null);
  assert.deepEqual(Object.keys(AGENT_TIMERS).sort(), [
    'antigravity',
    'claude',
    'codex',
    'openclaw',
  ]);
});

const conversation = (over: Partial<SleepConversation> = {}): SleepConversation => ({
  id: 's1',
  provider: 'claude',
  nativeId: '0f8a3c1e-1111-4222-8333-944455556666',
  status: 'ready',
  updatedAt: NOW - 60 * MIN,
  name: '버터',
  ...over,
});
const candidate = (over: Partial<SleepCandidate> = {}): SleepCandidate => ({
  id: 'ao-1',
  live: true,
  program: 'claude',
  command: '/usr/local/bin/claude',
  tree: 'quiet',
  attached: 0,
  shown: false,
  lastActivity: NOW - 45 * MIN,
  conversations: [conversation()],
  ...over,
});

test('sleepBlock: its own clock (or not known) holds it awake, even for 지금 재우기; none read: as before', () => {
  assert.equal(sleepBlock(candidate(), NOW, 30 * MIN), null);
  assert.equal(sleepBlock(candidate({ timers: false }), NOW, 30 * MIN), null);
  assert.equal(sleepBlock(candidate({ timers: true }), NOW, 30 * MIN), 'scheduled');
  assert.equal(sleepBlock(candidate({ timers: null }), NOW, 30 * MIN), 'scheduled');
  assert.equal(sleepBlock(candidate({ timers: true }), NOW, 0, true), 'scheduled');
  // A daemon update waits for it like work (moving it would drop the timer too).
  const plan = planHandover([candidate({ timers: true })], {
    now: NOW,
    quietMs: 0,
    canResume: true,
    name: () => '버터',
  });
  assert.deepEqual(
    plan.wait.map((x) => x.why),
    ['busy'],
  );
  assert.equal(plan.move.length, 0);
});

const stats = (over: Partial<SessionStats> = {}): SessionStats => ({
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
const list = (sessions: SessionStats[]): ListResult => ({
  daemon: { pid: 9, protocol: 2, startedAt: 500 },
  sessions,
  total: {
    sessions: sessions.length,
    live: sessions.length,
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
const memory = (): SleepFile & { text: string | null } => {
  const f = {
    text: null as string | null,
    read: () => f.text,
    write: (t: string) => void (f.text = t),
  };
  return f;
};

function sleeper(timers: (c: SleepConversation) => Promise<boolean | null>, status = 'ready') {
  let now = NOW;
  const killed: string[] = [];
  const asked: string[] = [];
  const s = new TermSleeper({
    prefs: () => ({ enabled: true, minutes: 30 }),
    listing: async () => list([stats()]),
    conversationsIn: async () => new Map([['ao-1', [conversation({ status })]]]),
    shown: () => false,
    trees: async () => new Map([[100, 'quiet']]),
    kill: async (id) => {
      killed.push(id);
      return true;
    },
    resume: async () => 'ao-9',
    timers: async (c) => {
      asked.push(c.id);
      return timers(c);
    },
    store: new SleepStore(memory()),
    now: () => now,
  });
  return { s, killed, asked, pass: (ms: number) => void (now += ms) };
}

test('the tick: a session with work due by its own clock stays awake; with none it sleeps', async () => {
  for (const [due, sleeps] of [
    [true, false],
    [null, false],
    [false, true],
  ] as const) {
    const w = sleeper(async () => due);
    await w.s.tick(); // first seen: counts as activity
    w.pass(31 * MIN);
    await w.s.tick();
    assert.deepEqual(w.killed, sleeps ? ['ao-1'] : [], String(due));
    assert.ok(w.asked.length > 0, 'its adapter was asked');
  }
  // A failed read is not known: awake.
  const failing = sleeper(async () => {
    throw new Error('unreadable');
  });
  await failing.s.tick();
  failing.pass(31 * MIN);
  await failing.s.tick();
  assert.deepEqual(failing.killed, []);
  // 지금 재우기 is refused with why.
  const now = sleeper(async () => true);
  await assert.rejects(
    now.s.sleep('ao-1'),
    (e: unknown) => e instanceof SleepError && e.code === 'scheduled',
  );
});

test('a conversation at work is never read (its records change all the time)', async () => {
  const w = sleeper(async () => false, 'work');
  await w.s.tick();
  w.pass(31 * MIN);
  await w.s.tick();
  assert.deepEqual(w.asked, []);
  assert.deepEqual(w.killed, []);
});

test('the one-time notice: due while built-in is on and sleeping was never chosen; said once', () => {
  assert.equal(sleepNoticeDue({ builtinTerminal: true }, false), true);
  assert.equal(sleepNoticeDue({ builtinTerminal: true }, true), false, 'said already');
  assert.equal(sleepNoticeDue({ builtinTerminal: true, builtinTerminalSleep: true }, false), false);
  assert.equal(
    sleepNoticeDue({ builtinTerminal: true, builtinTerminalSleep: false }, false),
    false,
  );
  assert.equal(sleepNoticeDue({ builtinTerminal: false }, false), false);
  assert.equal(sleepNoticeDue(undefined, false), false, 'settings not read yet');

  const file = memory();
  const notice = new SleepNotice(file);
  const prefs = { builtinTerminal: true };
  // Notifications off: not said, so still due (the manager says it when it opens).
  assert.equal(
    notice.offer(prefs, () => false),
    false,
  );
  assert.equal(file.text, null);
  let shown = 0;
  assert.equal(
    notice.offer(prefs, () => ++shown > 0),
    true,
  );
  assert.equal(
    notice.offer(prefs, () => ++shown > 0),
    false,
  );
  assert.equal(shown, 1);
  // Kept across a restart of the app.
  assert.equal(
    new SleepNotice(file).offer(prefs, () => true),
    false,
  );
});
