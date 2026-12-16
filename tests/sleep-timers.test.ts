import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ListResult, SessionStats } from '../desktop/term-host/protocol.js';
import {
  AGENT_TIMERS,
  agentTimers,
  claudeDue,
  dueNow,
  delaySeconds,
} from '../desktop/agent-timers.js';
import { planHandover } from '../desktop/term-handover.js';
import { confirmShown } from '../desktop/notice-shown.js';
import {
  SleepError,
  SleepNotice,
  processTree,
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
  // A delay it cannot read: not known when it fires, so held until another replaces it.
  const unreadable = [
    use(NOW - MIN, 'tu5', 'ScheduleWakeup', { delaySeconds: 'soon' }),
    result(NOW - MIN, 'tu5', 'Scheduled'),
  ];
  assert.equal(dueNow(claudeDue(unreadable), NOW), true);
  assert.equal(dueNow(claudeDue(unreadable), NOW + 30 * 24 * 60 * MIN), true);
  const replaced = [
    ...unreadable,
    use(NOW, 'tu6', 'ScheduleWakeup', { stop: true }),
    result(NOW, 'tu6', 'Loop stopped'),
  ];
  assert.equal(dueNow(claudeDue(replaced), NOW), false);
});

test('claude: not known is held for every kind (an unanswered call, an unread id) (#536 review 3)', () => {
  // Each kind asked for with no answer yet: held.
  for (const [name, input] of [
    ['ScheduleWakeup', { delaySeconds: 300 }],
    ['CronCreate', { cron: '*/5 * * * *' }],
    ['Agent', { prompt: 'x', run_in_background: true }],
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

test('claude: a recurring cron job holds it until a deletion that worked; no 7-day limit (#536 review 4)', () => {
  const made = [
    use(NOW - 60 * MIN, 'tu1', 'CronCreate', { cron: '*/30 * * * *', prompt: 'check CI' }),
    result(NOW - 60 * MIN, 'tu1', 'Scheduled recurring job 5a1b2c3d (every 30 minutes).'),
  ];
  assert.equal(dueNow(claudeDue(made), NOW), true);
  assert.equal(dueNow(claudeDue(made), NOW + 8 * 24 * 60 * MIN), true, 'not ended by a guess');
  // Its prompt said again (it fired): a recurring one goes on.
  assert.equal(dueNow(claudeDue([...made, said(NOW - 30 * MIN, 'check CI')]), NOW), true);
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
  // A cron call that failed never made a job.
  const failed = [
    use(NOW - 60 * MIN, 'tu4', 'CronCreate', { cron: 'bad' }),
    result(NOW - 60 * MIN, 'tu4', 'Invalid cron expression', true),
  ];
  assert.equal(dueNow(claudeDue(failed), NOW), false);
});

test('claude: a one-shot cron job holds it until a deletion that worked, whatever its time (#536 review 6)', () => {
  // Due in three hours: still due long after (it may have fired and gone; not guessed).
  const once = [
    use(NOW - 60 * MIN, 'tu3', 'CronCreate', {
      cron: '0 13 16 12 *',
      recurring: false,
      prompt: 'deploy',
    }),
    result(NOW - 60 * MIN, 'tu3', 'Scheduled one-shot job 77aa88bb.'),
  ];
  assert.equal(dueNow(claudeDue(once), NOW), true);
  assert.equal(dueNow(claudeDue(once), NOW + 3 * 24 * 60 * MIN), true, 'past its time: still');
  const deleted = [
    ...once,
    use(NOW, 'tu4', 'CronDelete', { id: '77aa88bb' }),
    result(NOW, 'tu4', 'Deleted.'),
  ];
  assert.equal(dueNow(claudeDue(deleted), NOW), false);
});

test('claude: a one-shot job in a form not read waits for its deletion only (#536 review 4, 5)', () => {
  const once = [
    use(NOW - 60 * MIN, 'tu3', 'CronCreate', {
      cron: '0 9 * JAN MON',
      recurring: false,
      prompt: 'send the weekly note',
    }),
    result(NOW - 60 * MIN, 'tu3', 'Scheduled one-shot job 77aa88bb.'),
  ];
  assert.equal(dueNow(claudeDue(once), NOW), true);
  assert.equal(dueNow(claudeDue(once), NOW + 30 * 24 * 60 * MIN), true, 'no day limit');
  // Its prompt said again is not a firing (the person may just be asking about it).
  assert.equal(
    dueNow(claudeDue([...once, said(NOW - 5 * MIN, 'send the weekly note')]), NOW),
    true,
  );
  // Deleted (and the deletion worked): over.
  const deleted = [
    ...once,
    use(NOW - 5 * MIN, 'tu4', 'CronDelete', { id: '77aa88bb' }),
    result(NOW - 5 * MIN, 'tu4', 'Deleted.'),
  ];
  assert.equal(dueNow(claudeDue(deleted), NOW), false);
});

test("claude: a deploy set for tomorrow, then the person asks 'when will you deploy?': still due (#536 review 5)", () => {
  const tomorrow = new Date(NOW + 24 * 60 * MIN);
  tomorrow.setHours(9, 0, 0, 0);
  const expr = `0 9 ${tomorrow.getDate()} ${tomorrow.getMonth() + 1} *`;
  const lines = [
    use(NOW - 10 * MIN, 'tc1', 'CronCreate', { cron: expr, recurring: false, prompt: 'deploy' }),
    result(NOW - 10 * MIN, 'tc1', 'Scheduled one-shot job 3f3f3f3f.'),
    said(NOW - 5 * MIN, 'when will you deploy?'),
    said(NOW - 4 * MIN, 'deploy'),
    filler(NOW - 3 * MIN),
  ];
  assert.equal(dueNow(claudeDue(lines), NOW), true);
  assert.equal(dueNow(claudeDue(lines), tomorrow.getTime() - MIN), true, 'right before it');
  // After its time too (#536 review 6): only a deletion that worked ends it.
  assert.equal(dueNow(claudeDue(lines), tomorrow.getTime() + 10 * MIN), true);
});

test('claude: a 60-minute wakeup approved 40 minutes late counts from its approval (#536 review 5)', () => {
  const asked = NOW - 50 * MIN;
  const approved = asked + 40 * MIN; // NOW - 10 min
  const lines = [
    use(asked, 'tw', 'ScheduleWakeup', { delaySeconds: 3600 }),
    result(approved, 'tw', 'Scheduled wakeup in 3600s'),
  ];
  // Counted from the ask it would be over at NOW + 15 min; from the approval, NOW + 55 min.
  assert.equal(dueNow(claudeDue(lines), NOW + 30 * MIN), true);
  assert.equal(dueNow(claudeDue(lines), NOW + 54 * MIN), true);
  assert.equal(dueNow(claudeDue(lines), NOW + 56 * MIN), false);
  // A result with no time: when it fires is not known, so due until another replaces it.
  const timeless = [
    use(asked, 'tw', 'ScheduleWakeup', { delaySeconds: 3600 }),
    JSON.stringify({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'tw', content: 'Scheduled' }] },
    }),
  ];
  assert.equal(dueNow(claudeDue(timeless), NOW + 30 * 24 * 60 * MIN), true);
  // Not answered yet: may be set, from a time not known.
  assert.equal(
    dueNow(claudeDue([use(asked, 'tw', 'ScheduleWakeup', { delaySeconds: 60 })]), NOW + 60 * MIN),
    true,
  );
});

test('claude: a line about these tools that cannot be read: not known (null), never asleep (#536 review 4)', () => {
  const made = [
    use(NOW - 10 * MIN, 'tu1', 'ScheduleWakeup', { delaySeconds: 60 }),
    result(NOW - 10 * MIN, 'tu1', 'Scheduled'),
  ];
  assert.equal(dueNow(claudeDue(made), NOW), false);
  // Cut short (a write still under way, or broken).
  const cut = use(NOW - MIN, 'tu2', 'ScheduleWakeup', { stop: true }).slice(0, -12);
  assert.equal(dueNow(claudeDue([...made, cut]), NOW), null);
  // A call with no time on it.
  const timeless = JSON.stringify({
    type: 'assistant',
    message: {
      content: [{ type: 'tool_use', id: 'tu3', name: 'CronCreate', input: { cron: '* * * * *' } }],
    },
  });
  assert.equal(dueNow(claudeDue([...made, timeless]), NOW), null);
  // Other unreadable lines (nothing of these tools in them) change nothing.
  assert.equal(dueNow(claudeDue([...made, 'not json', '{"type":"summary"']), NOW), false);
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
      [
        filler(NOW - 40 * MIN),
        use(NOW - 5 * MIN, 'tu1', 'ScheduleWakeup', { delaySeconds: 600 }),
        result(NOW - 5 * MIN, 'tu1', 'Scheduled'),
      ]
        .map((l) => l + '\n')
        .join(''),
    );
    const claude = agentTimers('claude');
    assert.equal(await claude.pending({ nativeId: 'x', sourcePaths: [file] }, NOW), true);
    assert.equal(
      await claude.pending({ nativeId: 'x', sourcePaths: [file] }, NOW + 60 * MIN),
      false,
    );
    assert.equal(await claude.pending({ nativeId: 'x' }, NOW), null, 'no record: not known');
    assert.equal(
      await claude.pending({ nativeId: 'x', sourcePaths: [path.join(dir, 'missing.jsonl')] }, NOW),
      null,
      'unreadable: not known',
    );
    // Changed on disk: read again.
    await writeFile(file, filler(NOW) + '\n');
    assert.equal(await claude.pending({ nativeId: 'x', sourcePaths: [file] }, NOW), false);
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
  // Notifications off: not put up, so still due (the manager says it when it opens).
  assert.equal(
    notice.offer(prefs, () => false),
    false,
  );
  assert.equal(file.text, null);
  // Put up, but not known to have shown yet: not said, and not put up twice meanwhile.
  let seen!: (shown: boolean) => void;
  let shown = 0;
  assert.equal(
    notice.offer(prefs, (s) => {
      seen = s;
      return ++shown > 0;
    }),
    true,
  );
  assert.equal(file.text, null, 'not said until it showed');
  assert.equal(
    notice.offer(prefs, () => ++shown > 0),
    false,
  );
  assert.equal(shown, 1);
  // It showed: said, once.
  seen(true);
  assert.notEqual(file.text, null);
  assert.equal(
    notice.offer(prefs, () => ++shown > 0),
    false,
  );
  assert.equal(notice.say(prefs), false, 'the manager does not say it again');
  // Kept across a restart of the app.
  assert.equal(
    new SleepNotice(file).offer(prefs, () => true),
    false,
  );
});

test('the one-time notice: a notification that never showed leaves it to the manager (#536 review 4)', () => {
  const prefs = { builtinTerminal: true };
  const file = memory();
  const notice = new SleepNotice(file);
  let seen!: (shown: boolean) => void;
  let shown = 0;
  assert.equal(
    notice.offer(prefs, (s) => {
      seen = s;
      return ++shown > 0;
    }),
    true,
  );
  // Failed, or no show event in time.
  seen(false);
  assert.equal(file.text, null);
  // Not tried again this run (no notification every few minutes)…
  assert.equal(
    notice.offer(prefs, () => ++shown > 0),
    false,
  );
  assert.equal(shown, 1);
  // …the manager's own line says it when it opens, once.
  assert.equal(notice.say(prefs), true);
  assert.notEqual(file.text, null);
  assert.equal(notice.say(prefs), false);
});

test('confirmShown: its show event says shown; failed, a close first, or none in time say not (#536 review 4)', () => {
  const emitter = () => {
    const on = new Map<string, () => void>();
    return {
      once: (event: string, fn: () => void) => void on.set(event, fn),
      fire: (event: string) => on.get(event)?.(),
    };
  };
  const timer = () => {
    let fn: (() => void) | null = null;
    return {
      set: (f: () => void) => ((fn = f), 1),
      clear: () => void (fn = null),
      run: () => fn?.(),
    };
  };
  for (const [events, expected] of [
    [['show'], [true]],
    [['failed'], [false]],
    [['close', 'show'], [false]],
    [['timeout'], [false]],
    [['show', 'timeout', 'failed'], [true]],
  ] as const) {
    const n = emitter();
    const t = timer();
    const told: boolean[] = [];
    confirmShown(n, (s) => told.push(s), 10_000, t);
    for (const e of events) e === 'timeout' ? t.run() : n.fire(e);
    assert.deepEqual(told, expected, events.join(','));
  }
});

test('the Claude adapter reads every part of a conversation: one not done, or not readable, holds it (#536 review 6)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ao-timers-parts-'));
  try {
    const write = (name: string, lines: string[]) =>
      writeFile(path.join(dir, name), lines.map((l) => l + '\n').join('')).then(() =>
        path.join(dir, name),
      );
    // The earlier part made a cron job (never deleted); the last part is an ordinary talk.
    const cronPart = await write('a.jsonl', [
      use(NOW - 3 * 60 * MIN, 'tc', 'CronCreate', { cron: '*/30 * * * *', prompt: 'check' }),
      result(NOW - 3 * 60 * MIN, 'tc', 'Scheduled recurring job 5a1b2c3d.'),
    ]);
    const taskPart = await write('b.jsonl', [
      use(NOW - 2 * 60 * MIN, 'tb', 'Agent', { prompt: 'review', run_in_background: true }),
      result(NOW - 2 * 60 * MIN, 'tb', 'Async agent launched successfully. agentId: a1b2c3'),
    ]);
    const talk = await write('c.jsonl', [said(NOW - MIN, 'hi'), filler(NOW)]);
    const claude = agentTimers('claude');
    const pending = (paths: string[]) =>
      claude.pending({ nativeId: 'x', sourcePaths: paths, helperDone: () => false }, NOW);
    assert.equal(await pending([talk]), false);
    assert.equal(await pending([cronPart, talk]), true, 'a cron job in an earlier part');
    assert.equal(await pending([taskPart, talk]), true, 'a background helper in an earlier part');
    // One part not readable (gone, or a line about these tools cut short): not known.
    assert.equal(await pending([path.join(dir, 'missing.jsonl'), talk]), null);
    const cut = await write('d.jsonl', [
      use(NOW - MIN, 'tw', 'ScheduleWakeup', { delaySeconds: 60 }).slice(0, -12),
    ]);
    assert.equal(await pending([talk, cut]), null);
    assert.equal(await pending([]), null, 'no part: not known');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ScheduleWakeup delaySeconds: a positive number, or digits alone; anything else not known (#536 review 6)', () => {
  assert.equal(delaySeconds(1200), 1200);
  assert.equal(delaySeconds('600'), 600);
  assert.equal(delaySeconds('90.5'), 90.5);
  for (const bad of [
    null,
    undefined,
    '',
    ' ',
    false,
    true,
    -5,
    0,
    '0',
    NaN,
    Infinity,
    '10s',
    '1e3',
    '-1',
    {},
  ])
    assert.ok(Number.isNaN(delaySeconds(bad)), String(bad));
  // In a record: a wakeup taken with such a delay is due until another replaces it.
  for (const bad of [null, '', false, -60, 'soon']) {
    const lines = [
      use(NOW - MIN, 'tw', 'ScheduleWakeup', { delaySeconds: bad }),
      result(NOW - MIN, 'tw', 'Scheduled'),
    ];
    assert.equal(dueNow(claudeDue(lines), NOW + 30 * 24 * 60 * MIN), true, String(bad));
  }
  // A digits-only string counts like the number.
  const text = [
    use(NOW - 10 * MIN, 'tw', 'ScheduleWakeup', { delaySeconds: '60' }),
    result(NOW - 10 * MIN, 'tw', 'Scheduled'),
  ];
  assert.equal(dueNow(claudeDue(text), NOW), false, '1 min + grace: over');
  assert.equal(dueNow(claudeDue(text), NOW - 8 * MIN), true);
});

test('claude: a background helper is over only once the office sees it done (its ✓); not collected: not known (#536 review 7)', async () => {
  const lines = [
    use(NOW - 30 * MIN, 'ta', 'Agent', { prompt: 'review', run_in_background: true }),
    result(NOW - 30 * MIN, 'ta', 'Async agent launched successfully. agentId: a1b2c3'),
  ];
  const items = claudeDue(lines);
  assert.deepEqual(items.helpers, ['a1b2c3']);
  assert.equal(
    dueNow(items, NOW, () => false),
    true,
    'still at it',
  );
  assert.equal(
    dueNow(items, NOW, () => true),
    false,
    'its ✓',
  );
  assert.equal(
    dueNow(items, NOW, () => null),
    null,
    'not collected',
  );
  assert.equal(dueNow(items, NOW), null, 'no one to ask');
  // Through the adapter: asked by its agent id and the record that started it.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ao-timers-helper-'));
  try {
    const file = path.join(dir, '11111111-2222-3333-4444-555555555555.jsonl');
    await writeFile(file, lines.map((l) => l + '\n').join(''));
    const asked: string[] = [];
    const done = await agentTimers('claude').pending(
      {
        nativeId: 'x',
        sourcePaths: [file],
        helperDone: (agent, from) => {
          asked.push(`${agent}@${path.basename(from)}`);
          return true;
        },
      },
      NOW,
    );
    assert.equal(done, false);
    assert.deepEqual(asked, ['a1b2c3@11111111-2222-3333-4444-555555555555.jsonl']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  // No agent id in its result, or no result yet: due. An error: it never started.
  const unnamed = [
    use(NOW - MIN, 'tb', 'Agent', { prompt: 'x', run_in_background: true }),
    result(NOW - MIN, 'tb', 'launched'),
  ];
  assert.equal(
    dueNow(claudeDue(unnamed), NOW + 30 * 24 * 60 * MIN, () => true),
    true,
  );
  assert.equal(
    dueNow(
      claudeDue([use(NOW - MIN, 'tc', 'Agent', { prompt: 'x', run_in_background: true })]),
      NOW,
      () => true,
    ),
    true,
  );
  const failed = [
    use(NOW - MIN, 'td', 'Agent', { prompt: 'x', run_in_background: true }),
    result(NOW - MIN, 'td', 'denied', true),
  ];
  assert.equal(dueNow(claudeDue(failed), NOW), false);
  // A helper in the foreground (no run_in_background): over with its own call, never held.
  const foreground = [
    use(NOW - MIN, 'te', 'Agent', { prompt: 'x' }),
    result(NOW - MIN, 'te', 'done. agentId: zz9'),
  ];
  assert.equal(dueNow(claudeDue(foreground), NOW), false);
});

test('claude: a completed notification the person pasted (and asked about) ends nothing (#536 review 7)', () => {
  const pasted = `What does this mean?\n${notification('a1b2c3', 'completed')}`;
  const helper = [
    use(NOW - 30 * MIN, 'ta', 'Agent', { prompt: 'review', run_in_background: true }),
    result(NOW - 30 * MIN, 'ta', 'Async agent launched successfully. agentId: a1b2c3'),
    said(NOW - 5 * MIN, pasted),
  ];
  // The office does not see the helper done: still due, whatever the talk says.
  assert.equal(
    dueNow(claudeDue(helper), NOW, () => false),
    true,
  );
  // Background shells and monitors are not read from the record at all (child processes,
  // judged by processTree): a pasted notification cannot end those either.
  const shell = [
    use(NOW - 30 * MIN, 'tb', 'Bash', { command: 'npm test', run_in_background: true }),
    result(NOW - 30 * MIN, 'tb', 'Command running in background with ID: b7k2p.'),
    said(NOW - 5 * MIN, pasted.replace('a1b2c3', 'b7k2p')),
  ];
  assert.deepEqual(claudeDue(shell).until, []);
});

test('background shells and monitors are judged by the process tree: running, it stays awake; gone, so is their work (#536 review 7)', () => {
  const ROOT = 100;
  const table = (...rows: string[]) =>
    [`${ROOT} 1 ${ROOT} /usr/local/bin/claude --resume abc`, ...rows].join('\n');
  // A background shell (npm test) and a monitor (tail -f) are child processes of the agent.
  assert.equal(processTree(table(`201 ${ROOT} ${ROOT} /bin/zsh -c npm test`), ROOT), 'busy');
  assert.equal(processTree(table(`202 ${ROOT} ${ROOT} tail -f /tmp/log`), ROOT), 'busy');
  // Finished: no process left, nothing holds it.
  assert.equal(processTree(table(), ROOT), 'quiet');
});

test('claude: one of these calls with no id (or an empty one): not known, never asleep (#536 review 8)', () => {
  const noId = (name: string, input: Record<string, unknown>, id?: unknown) =>
    JSON.stringify({
      type: 'assistant',
      timestamp: iso(NOW - MIN),
      message: {
        content: [{ type: 'tool_use', ...(id !== undefined && { id }), name, input }],
      },
    });
  for (const [name, input] of [
    ['ScheduleWakeup', { delaySeconds: 60 }],
    ['CronCreate', { cron: '*/5 * * * *' }],
    ['CronDelete', { id: '5a1b2c3d' }],
    ['Agent', { prompt: 'x', run_in_background: true }],
  ] as const)
    for (const id of [undefined, '', '   ', 42, null])
      assert.equal(
        dueNow(claudeDue([noId(name, input as Record<string, unknown>, id)]), NOW),
        null,
        `${name} id=${JSON.stringify(id)}`,
      );
  // Other tools without an id change nothing.
  assert.equal(dueNow(claudeDue([noId('Read', { file_path: '/x' })]), NOW), false);
});

test('the one-time notice: the manager waits while the app notification is out, says it only if that failed (#536 review 9)', () => {
  const prefs = { builtinTerminal: true };
  const file = memory();
  const notice = new SleepNotice(file);
  let seen!: (shown: boolean) => void;
  assert.equal(
    notice.offer(prefs, (s) => {
      seen = s;
      return true;
    }),
    true,
  );
  // The manager opens while it waits to be seen: not said there (it may yet show).
  assert.equal(notice.say(prefs), false);
  seen(false);
  // It failed (or never showed): now the manager says it.
  assert.equal(notice.say(prefs), true);
  // Shown after all: never in the manager.
  const shown = new SleepNotice(memory());
  let told!: (shown: boolean) => void;
  shown.offer(prefs, (s) => {
    told = s;
    return true;
  });
  assert.equal(shown.say(prefs), false);
  told(true);
  assert.equal(shown.say(prefs), false);
});
