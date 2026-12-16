import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LaunchAttentionError, LaunchWithdrawnError } from '../desktop/launch/attention.js';
import { SleepError, type SleepFile, type SleptSession } from '../desktop/term-sleep.js';
import {
  ALWAYS_ASK_OVER,
  ASKED_MAX,
  batchKey,
  goesOn,
  OFFER_MAX_AGE_MS,
  parseAsked,
  pendingBatch,
  RestoreOffer,
  type RestoreBatch,
  type RestoreStep,
  type ResumeResult,
  restoreStep,
  resumeBatch,
  wakeOutcome,
  withAsked,
} from '../desktop/term-restore-resume.js';
import { restoreResumeMode } from '../src/shared/term-list.js';

/** Resuming the sessions open before a restart all at once (#528). */

const NOW = 50_000_000;
const OLD = { pid: 9, startedAt: 500 };
const OLDER = { pid: 4, startedAt: 100 };

const record = (over: Partial<SleptSession> = {}): SleptSession => ({
  id: 'ao-1',
  provider: 'claude',
  nativeId: 'n-1',
  cwd: '/work/app',
  program: 'claude',
  startedAt: 1_000,
  // Restored in this run (after the offer was set up).
  at: NOW + 10,
  officeId: 'c1',
  name: 'Ada',
  restored: { daemon: OLD },
  ...over,
});

const memoryFile = (text: string | null = '[]') => {
  const file = { text, writes: 0, fail: false } as {
    text: string | null;
    writes: number;
    fail: boolean;
  } & SleepFile;
  file.read = () => file.text;
  file.write = (t: string) => {
    if (file.fail) throw new Error('disk full');
    file.writes++;
    file.text = t;
  };
  return file;
};

test('the mode: ask unless always or never', () => {
  assert.equal(restoreResumeMode(undefined), 'ask');
  assert.equal(restoreResumeMode('always'), 'always');
  assert.equal(restoreResumeMode('never'), 'never');
  assert.equal(restoreResumeMode('sometimes'), 'ask');
});

test('the step follows the settings: unknown, off or hidden waits', () => {
  const on = { builtinTerminal: true } as const;
  assert.equal(restoreStep(null), 'wait');
  assert.equal(restoreStep({}), 'wait');
  assert.equal(restoreStep({ builtinTerminal: false }), 'wait');
  assert.equal(restoreStep({ ...on, builtinTerminalRestoreAfterRestart: false }), 'wait');
  assert.equal(restoreStep({ ...on, privacy: true }), 'wait');
  assert.equal(restoreStep(on), 'ask');
  assert.equal(restoreStep({ ...on, builtinTerminalRestoreResume: 'ask' }), 'ask');
  assert.equal(restoreStep({ ...on, builtinTerminalRestoreResume: 'always' }), 'resume');
  assert.equal(restoreStep({ ...on, builtinTerminalRestoreResume: 'never' }), 'leave');
});

test('goes on: a yes until set to leave them asleep; always only while always', () => {
  assert.equal(goesOn(true, 'ask'), true);
  assert.equal(goesOn(true, 'resume'), true);
  assert.equal(goesOn(true, 'leave'), false);
  assert.equal(goesOn(true, 'wait'), false);
  assert.equal(goesOn(false, 'resume'), true);
  assert.equal(goesOn(false, 'ask'), false);
  assert.equal(goesOn(false, 'leave'), false);
  assert.equal(goesOn(false, 'wait'), false);
});

test('a batch: the restored records not asked about, oldest first, across daemons', () => {
  const records = [
    record({ id: 'a', at: NOW + 30 }),
    record({ id: 'slept', restored: undefined }),
    record({ id: 'moved', handover: {} }),
    record({ id: 'b', at: NOW + 10, restored: { daemon: OLDER } }),
    record({ id: 'c', at: NOW + 20 }),
  ];
  const batch = pendingBatch(records, new Set(), NOW + 100);
  assert.deepEqual(
    batch?.records.map((r) => r.id),
    ['b', 'c', 'a'],
  );
  assert.deepEqual(batch?.keys, [batchKey(OLD), batchKey(OLDER)]);
  // An asked daemon's records are never asked about again.
  const later = pendingBatch(records, new Set([batchKey(OLD)]), NOW + 100);
  assert.deepEqual(
    later?.records.map((r) => r.id),
    ['b'],
  );
  assert.equal(pendingBatch(records, new Set([batchKey(OLD), batchKey(OLDER)]), NOW), null);
  assert.equal(pendingBatch([record({ restored: undefined })], new Set(), NOW), null);
});

test('a batch restored longer ago than the limit is never offered', () => {
  const r = record({ at: NOW });
  assert.ok(pendingBatch([r], new Set(), NOW + OFFER_MAX_AGE_MS));
  assert.equal(pendingBatch([r], new Set(), NOW + OFFER_MAX_AGE_MS + 1), null);
});

test('asked batches: parsed leniently; past ASKED_MAX the oldest go unless still listed', () => {
  assert.deepEqual(parseAsked(null), []);
  assert.deepEqual(parseAsked('not json'), []);
  assert.deepEqual(parseAsked('{"a":1}'), []);
  assert.deepEqual(parseAsked('["1:2", 3, "4:5"]'), ['1:2', '4:5']);
  assert.deepEqual(withAsked(['a', 'b'], ['b', 'c']), ['a', 'b', 'c']);
  const many = Array.from({ length: ASKED_MAX }, (_, i) => `k${i}`);
  const next = withAsked(many, ['new']);
  assert.equal(next.length, ASKED_MAX);
  assert.equal(next.at(-1), 'new');
  assert.equal(next[0], 'k1');
  // k0 and k1 still have records listed: kept; the oldest others go instead.
  const kept = withAsked(many, ['n1', 'n2'], new Set(['k0', 'k1']));
  assert.equal(kept.length, ASKED_MAX);
  assert.deepEqual(kept.slice(0, 3), ['k0', 'k1', 'k4']);
  assert.deepEqual(kept.slice(-2), ['n1', 'n2']);
  // All of them still listed: none dropped (it never asks again about a listed batch).
  assert.equal(withAsked(many, ['n'], new Set(many)).length, ASKED_MAX + 1);
});

test('a thrown wake counts: woken or closed meanwhile is skipped, a launch needing the person apart', () => {
  assert.equal(wakeOutcome(new SleepError('waking')), 'skipped');
  assert.equal(wakeOutcome(new SleepError('gone')), 'skipped');
  assert.equal(wakeOutcome(new SleepError('busy')), 'failed');
  assert.equal(wakeOutcome(new LaunchAttentionError('open in Orca')), 'attention');
  assert.equal(wakeOutcome(new LaunchWithdrawnError('gone')), 'withdrawn');
  assert.equal(wakeOutcome(new Error('no conversation')), 'failed');
  assert.equal(wakeOutcome('odd'), 'failed');
});

const deps = (over: Partial<Parameters<typeof resumeBatch>[1]> = {}) => {
  const pauses: number[] = [];
  return {
    pauses,
    deps: {
      still: () => true,
      allowed: () => true,
      wake: async (id: string) => `new-${id}`,
      pause: async (ms: number) => void pauses.push(ms),
      gapMs: 5,
      ...over,
    },
  };
};

test('resumeBatch wakes one after another with a gap, and goes on after failures', async () => {
  const order: string[] = [];
  const { deps: d, pauses } = deps({
    wake: async (id) => {
      order.push(id);
      if (id === 'b') throw new Error('runs elsewhere');
      if (id === 'c') return null;
      if (id === 'e') throw new LaunchAttentionError('protected folder');
      if (id === 'f') throw new SleepError('waking');
      return `new-${id}`;
    },
  });
  const result = await resumeBatch(['a', 'b', 'c', 'd', 'e', 'f'], d);
  assert.deepEqual(order, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(pauses, [5, 5, 5, 5, 5]);
  assert.deepEqual(result, {
    woke: ['new-a', 'new-d'],
    uncertain: 1,
    failed: 1,
    attention: 1,
    skipped: 1,
    stopped: false,
    left: 0,
  });
});

test('resumeBatch skips one gone meanwhile and stops once no longer allowed', async () => {
  const gone = new Set(['b']);
  let allowed = true;
  const woken: string[] = [];
  const { deps: d } = deps({
    still: (id) => !gone.has(id),
    allowed: () => allowed,
    wake: async (id) => {
      woken.push(id);
      // Screen content hidden right after the first wake.
      allowed = false;
      return `new-${id}`;
    },
  });
  const result = await resumeBatch(['a', 'b', 'c', 'd'], d);
  assert.deepEqual(woken, ['a']);
  assert.equal(result.skipped, 1);
  assert.equal(result.stopped, true);
  assert.equal(result.left, 2);
});

test('resumeBatch hands each wake a check for right before it starts; withdrawn ones stop or skip', async () => {
  const gone = new Set<string>();
  let allowed = true;
  const checks: boolean[] = [];
  const { deps: d } = deps({
    still: (id) => !gone.has(id),
    allowed: () => allowed,
    wake: async (id, stillWanted) => {
      // Waiting in the launch queue: the person closes b's row, then hides screen content.
      if (id === 'b') gone.add('b');
      if (id === 'c') allowed = false;
      checks.push(stillWanted());
      if (!stillWanted()) throw new LaunchWithdrawnError('gone');
      return `new-${id}`;
    },
  });
  const result = await resumeBatch(['a', 'b', 'c', 'd'], d);
  assert.deepEqual(checks, [true, false, false]);
  assert.deepEqual(result.woke, ['new-a']);
  // b: its row closed (skipped, not a failure); c: settings changed (stopped, c and d left).
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
  assert.equal(result.stopped, true);
  assert.equal(result.left, 2);
});

test('refused before starting while it waited: looked at again, stopped or skipped, not failed', async () => {
  let allowed = true;
  const hidden = new Set<string>();
  const { deps: d } = deps({
    still: (id) => !hidden.has(id),
    allowed: () => allowed,
    wake: async (id) => {
      // Its destination refuses before starting (the built-in terminal turned off, the row
      // hidden): a plain error, not a withdrawal.
      if (id === 'a') hidden.add('a');
      if (id === 'b') allowed = false;
      throw new Error('설정에서 ‘내장 터미널(실험)’을 먼저 켜 주세요.');
    },
  });
  const result = await resumeBatch(['a', 'b', 'c'], d);
  assert.equal(result.failed, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.stopped, true);
  assert.equal(result.left, 2);
  // Still allowed and listed: a refusal is a failure as before.
  const plain = deps({
    wake: async () => {
      throw new Error('no conversation');
    },
  });
  const failed = await resumeBatch(['x'], plain.deps);
  assert.equal(failed.failed, 1);
  assert.equal(failed.stopped, false);
});

const offer = (
  over: {
    records?: SleptSession[];
    step?: RestoreStep;
    answer?: boolean | null;
    file?: ReturnType<typeof memoryFile>;
    fail?: Map<string, unknown>;
    hidden?: (r: SleptSession) => boolean;
    now?: number;
  } = {},
) => {
  const state = {
    records: over.records ?? [record({ id: 'a' }), record({ id: 'b', officeId: 'c2' })],
    step: over.step ?? ('ask' as RestoreStep),
    asked: [] as RestoreBatch[],
    woken: [] as string[],
    reports: [] as ResumeResult[],
    answer: over.answer === undefined ? true : over.answer,
    now: over.now ?? NOW,
    /** Runs while a wake waits in the launch queue (a setting changed meanwhile). */
    beforeWake: undefined as undefined | ((id: string) => void),
    /** Runs once a wake started (a setting changed before the next one). */
    afterWake: undefined as undefined | ((id: string) => void),
    /** Runs while the question shows. */
    whileAsking: undefined as undefined | (() => void),
  };
  const file = over.file ?? memoryFile();
  const o = new RestoreOffer({
    records: () => state.records,
    ...(over.hidden && { hidden: over.hidden }),
    step: () => state.step,
    ask: async (batch) => {
      state.asked.push(batch);
      state.whileAsking?.();
      return state.answer;
    },
    wake: async (id, stillWanted) => {
      state.beforeWake?.(id);
      const error = over.fail?.get(id);
      if (error) throw error;
      // As the launch does right before its session starts.
      if (!stillWanted()) throw new LaunchWithdrawnError('gone');
      state.woken.push(id);
      // The usual wake forgets the record once it started.
      state.records = state.records.filter((r) => r.id !== id);
      state.afterWake?.(id);
      return `new-${id}`;
    },
    report: (result) => state.reports.push(result),
    file,
    now: () => state.now,
    pause: async () => {},
  });
  return { o, state, file };
};

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => record({ id: `s${i}`, officeId: `c${i}` }));

test('asks once; yes wakes every record of the batch and reports', async () => {
  const { o, state, file } = offer();
  const result = await o.check();
  assert.equal(state.asked.length, 1);
  assert.equal(state.asked[0]!.records.length, 2);
  assert.deepEqual(state.woken, ['a', 'b']);
  assert.deepEqual(result?.woke, ['new-a', 'new-b']);
  assert.equal(state.reports.length, 1);
  assert.deepEqual(parseAsked(file.text), [batchKey(OLD)]);
  // Nothing left, nothing asked again.
  assert.equal(await o.check(), null);
  assert.equal(state.asked.length, 1);
});

test('later: asked once, records stay asleep, never asked again (relaunch included)', async () => {
  const { o, state, file } = offer({ answer: false });
  assert.equal(await o.check(), null);
  assert.equal(await o.check(), null);
  assert.equal(state.asked.length, 1);
  assert.deepEqual(state.woken, []);
  assert.equal(state.records.length, 2);
  // A relaunch reads what was asked from the file.
  const again = offer({ answer: true, file, now: NOW + 1_000 });
  assert.equal(await again.o.check(), null);
  assert.equal(again.state.asked.length, 0);
});

test('the first run with it settles batches restored before it started, not later ones', async () => {
  const file = memoryFile(null);
  const { o, state } = offer({
    file,
    records: [record({ id: 'before', at: NOW - 60_000, restored: { daemon: OLDER } })],
  });
  assert.equal(await o.check(), null);
  assert.equal(state.asked.length, 0);
  assert.deepEqual(parseAsked(file.text), [batchKey(OLDER)]);
  // A restart's batch restored in this run is asked about.
  state.records = [...state.records, record({ id: 'now', officeId: 'c9' })];
  await o.check();
  assert.deepEqual(
    state.asked[0]!.records.map((r) => r.id),
    ['now'],
  );
});

test('the first run with nothing restored writes an empty list (the next run is not a first)', async () => {
  const file = memoryFile(null);
  const { o } = offer({ file, records: [] });
  assert.equal(await o.check(), null);
  assert.deepEqual(parseAsked(file.text), []);
  assert.equal(file.text, '[]');
});

test('the first run sets its boundary while waiting: a batch restored meanwhile is asked next run', async () => {
  const file = memoryFile(null);
  // Screen content hidden: nothing asked, but the boundary is set (no earlier batch).
  const first = offer({ file, step: 'wait', records: [] });
  assert.equal(await first.o.check(), null);
  assert.equal(file.text, '[]');
  // Restored in this run while still hidden, then the app quits; the next run asks about it.
  first.state.records = [record({ id: 'meanwhile' })];
  assert.equal(await first.o.check(), null);
  const next = offer({ file, records: first.state.records, now: NOW + 60_000 });
  await next.o.check();
  assert.deepEqual(
    next.state.asked[0]!.records.map((r) => r.id),
    ['meanwhile'],
  );
});

test('withdrawn once its turn came: settings changed while queued stop the batch, said once', async () => {
  const { o, state } = offer({ records: many(3) });
  // Changed while s1 waits in the launch queue (after the check before it).
  state.beforeWake = (id) => {
    if (id === 's1') state.step = 'leave';
  };
  const result = await o.check();
  assert.deepEqual(state.woken, ['s0']);
  assert.equal(result?.stopped, true);
  assert.equal(result?.left, 2);
  assert.equal(result?.failed, 0);
  assert.equal(state.reports.length, 1);
});

test('hidden while it waits (its project excluded): skipped, the rest still wake', async () => {
  const gone = new Set<string>();
  const { o, state } = offer({ records: many(3), hidden: (r) => gone.has(r.id) });
  state.beforeWake = (id) => {
    if (id === 's1') gone.add('s1');
  };
  const result = await o.check();
  assert.deepEqual(state.woken, ['s0', 's2']);
  assert.equal(result?.skipped, 1);
  assert.equal(result?.failed, 0);
  assert.equal(result?.stopped, false);
});

test('a newer restart is a new batch: asked about only its own records', async () => {
  const file = memoryFile(JSON.stringify([batchKey(OLDER)]));
  const { o, state } = offer({
    file,
    records: [
      record({ id: 'old', restored: { daemon: OLDER } }),
      record({ id: 'new', officeId: 'c3' }),
    ],
  });
  await o.check();
  assert.deepEqual(
    state.asked[0]!.records.map((r) => r.id),
    ['new'],
  );
  assert.deepEqual(state.woken, ['new']);
  assert.deepEqual(parseAsked(file.text), [batchKey(OLDER), batchKey(OLD)]);
});

test('a hidden record (excluded from the office) is not offered', async () => {
  const { o, state } = offer({ hidden: (r) => r.id === 'b' });
  await o.check();
  assert.deepEqual(
    state.asked[0]!.records.map((r) => r.id),
    ['a'],
  );
  assert.deepEqual(state.woken, ['a']);
});

test('always resumes without asking; never settles without asking or waking', async () => {
  const always = offer({ step: 'resume' });
  await always.o.check();
  assert.equal(always.state.asked.length, 0);
  assert.deepEqual(always.state.woken, ['a', 'b']);

  const never = offer({ step: 'leave' });
  assert.equal(await never.o.check(), null);
  assert.equal(never.state.asked.length, 0);
  assert.deepEqual(never.state.woken, []);
  assert.deepEqual(parseAsked(never.file.text), [batchKey(OLD)]);
  // Switched to ask later: that batch is settled already.
  never.state.step = 'ask';
  assert.equal(await never.o.check(), null);
  assert.equal(never.state.asked.length, 0);
});

test(`always still asks about a batch larger than ${ALWAYS_ASK_OVER}`, async () => {
  const exactly = offer({ step: 'resume', records: many(ALWAYS_ASK_OVER) });
  await exactly.o.check();
  assert.equal(exactly.state.asked.length, 0);
  assert.equal(exactly.state.woken.length, ALWAYS_ASK_OVER);

  const larger = offer({ step: 'resume', records: many(ALWAYS_ASK_OVER + 1), answer: false });
  await larger.o.check();
  assert.equal(larger.state.asked.length, 1);
  assert.deepEqual(larger.state.woken, []);
});

test('set to leave them asleep meanwhile: the batch said yes to stops and says so', async () => {
  const { o, state } = offer({ records: many(4) });
  state.afterWake = (id) => {
    if (id === 's1') state.step = 'leave';
  };
  const result = await o.check();
  assert.deepEqual(state.woken, ['s0', 's1']);
  assert.equal(result?.stopped, true);
  assert.equal(result?.left, 2);
  assert.equal(state.reports.length, 1);
});

test('a yes goes on when switched to always meanwhile; always stops once switched to ask', async () => {
  const yes = offer({ records: many(3) });
  yes.state.afterWake = () => void (yes.state.step = 'resume');
  await yes.o.check();
  assert.equal(yes.state.woken.length, 3);

  const always = offer({ step: 'resume', records: many(3) });
  always.state.afterWake = () => void (always.state.step = 'ask');
  const result = await always.o.check();
  assert.deepEqual(always.state.woken, ['s0']);
  assert.equal(result?.stopped, true);
  assert.equal(result?.left, 2);
});

test('changed while the question shows: a yes after switching to never wakes nothing', async () => {
  const { o, state } = offer();
  state.whileAsking = () => void (state.step = 'leave');
  const result = await o.check();
  assert.deepEqual(state.woken, []);
  assert.equal(result?.stopped, true);
  assert.equal(result?.left, 2);
  // Said once, never asked again.
  assert.equal(state.reports.length, 1);
  state.step = 'ask';
  assert.equal(await o.check(), null);
});

test('waits unasked while off, hidden or unknown; asked once allowed', async () => {
  const { o, state, file } = offer({ step: 'wait' });
  assert.equal(await o.check(), null);
  assert.equal(state.asked.length, 0);
  assert.equal(file.writes, 0);
  state.step = 'ask';
  await o.check();
  assert.equal(state.asked.length, 1);
});

test('not asked now (null): nothing is marked, asked again later', async () => {
  const { o, state, file } = offer({ answer: null });
  assert.equal(await o.check(), null);
  assert.equal(file.writes, 0);
  state.answer = true;
  await o.check();
  assert.equal(state.asked.length, 2);
  assert.deepEqual(state.woken, ['a', 'b']);
});

test('failures and ones needing the person are counted; the rest still wake', async () => {
  const { o, state } = offer({
    records: many(5),
    fail: new Map<string, unknown>([
      ['s1', new Error('no conversation')],
      ['s2', new LaunchAttentionError('open in Orca: work')],
      ['s3', new SleepError('waking')],
    ]),
  });
  const result = await o.check();
  assert.deepEqual(state.woken, ['s0', 's4']);
  assert.equal(result?.failed, 1);
  assert.equal(result?.attention, 1);
  assert.equal(result?.skipped, 1);
  // Counts only: nothing of what the reasons said.
  assert.ok(!JSON.stringify(result).includes('Orca'));
  assert.equal(state.reports.length, 1);
  // The ones left are not offered again (their batch was asked).
  assert.equal(await o.check(), null);
});

test('quitting stops the batch before its next wake, without a report', async () => {
  const { o, state } = offer({ records: many(3) });
  state.afterWake = (id) => {
    if (id === 's0') o.abort();
  };
  const result = await o.check();
  assert.deepEqual(state.woken, ['s0']);
  assert.equal(result?.stopped, true);
  assert.equal(state.reports.length, 0);
  assert.equal(await o.check(), null);
});

test('quitting while a wake waits in the launch queue starts nothing', async () => {
  const { o, state } = offer({ records: many(2) });
  state.beforeWake = () => o.abort();
  const result = await o.check();
  assert.deepEqual(state.woken, []);
  assert.equal(result?.stopped, true);
  assert.equal(state.reports.length, 0);
});

test('one question at a time: a check while asking does nothing', async () => {
  let release!: (v: boolean) => void;
  const asked: RestoreBatch[] = [];
  const o = new RestoreOffer({
    records: () => [record()],
    step: () => 'ask',
    ask: (batch) => {
      asked.push(batch);
      return new Promise((r) => (release = r));
    },
    wake: async () => 'new',
    report: () => {},
    file: memoryFile(),
    now: () => NOW,
    pause: async () => {},
  });
  const first = o.check();
  assert.equal(await o.check(), null);
  release(false);
  await first;
  assert.equal(asked.length, 1);
});

test('a failed write still asks only once in this run', async () => {
  const file = memoryFile();
  file.fail = true;
  const { o, state } = offer({ file, answer: false });
  await o.check();
  await o.check();
  assert.equal(state.asked.length, 1);
  assert.deepEqual(o.current(), [batchKey(OLD)]);
});
