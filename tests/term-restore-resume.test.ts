import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SleepFile, SleptSession } from '../desktop/term-sleep.js';
import {
  ASKED_MAX,
  batchKey,
  parseAsked,
  pendingBatch,
  RestoreOffer,
  type RestoreBatch,
  type RestoreStep,
  type ResumeResult,
  restoreStep,
  resumeBatch,
  withAsked,
} from '../desktop/term-restore-resume.js';
import { restoreResumeMode } from '../src/shared/term-list.js';

/** Resuming the sessions open before a restart all at once (#528). */

const OLD = { pid: 9, startedAt: 500 };
const OLDER = { pid: 4, startedAt: 100 };

const record = (over: Partial<SleptSession> = {}): SleptSession => ({
  id: 'ao-1',
  provider: 'claude',
  nativeId: 'n-1',
  cwd: '/work/app',
  program: 'claude',
  startedAt: 1_000,
  at: 2_000,
  officeId: 'c1',
  name: 'Ada',
  restored: { daemon: OLD },
  ...over,
});

const memoryFile = (text: string | null = null) => {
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

test('a batch: the restored records not asked about, oldest first, across daemons', () => {
  const records = [
    record({ id: 'a', at: 30 }),
    record({ id: 'slept', restored: undefined }),
    record({ id: 'moved', handover: {} }),
    record({ id: 'b', at: 10, restored: { daemon: OLDER } }),
    record({ id: 'c', at: 20 }),
  ];
  const batch = pendingBatch(records, new Set());
  assert.deepEqual(
    batch?.records.map((r) => r.id),
    ['b', 'c', 'a'],
  );
  assert.deepEqual(batch?.keys, [batchKey(OLD), batchKey(OLDER)]);
  // An asked daemon's records are never asked about again.
  const later = pendingBatch(records, new Set([batchKey(OLD)]));
  assert.deepEqual(
    later?.records.map((r) => r.id),
    ['b'],
  );
  assert.equal(pendingBatch(records, new Set([batchKey(OLD), batchKey(OLDER)])), null);
  assert.equal(pendingBatch([record({ restored: undefined })], new Set()), null);
});

test('asked batches: parsed leniently, kept to the last ASKED_MAX', () => {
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

test('resumeBatch wakes one after another with a gap, and goes on after a failure', async () => {
  const order: string[] = [];
  const { deps: d, pauses } = deps({
    wake: async (id) => {
      order.push(id);
      if (id === 'b') throw new Error('runs elsewhere');
      if (id === 'c') return null;
      return `new-${id}`;
    },
  });
  const result = await resumeBatch(['a', 'b', 'c', 'd'], d);
  assert.deepEqual(order, ['a', 'b', 'c', 'd']);
  assert.deepEqual(pauses, [5, 5, 5]);
  assert.deepEqual(result, {
    woke: ['new-a', 'new-d'],
    uncertain: 1,
    failed: 1,
    errors: ['runs elsewhere'],
    skipped: 0,
    stopped: false,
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
  const result = await resumeBatch(['a', 'b', 'c'], d);
  assert.deepEqual(woken, ['a']);
  assert.equal(result.skipped, 1);
  assert.equal(result.stopped, true);
});

const offer = (
  over: {
    records?: SleptSession[];
    step?: RestoreStep;
    answer?: boolean | null;
    file?: ReturnType<typeof memoryFile>;
    fail?: Set<string>;
  } = {},
) => {
  const state = {
    records: over.records ?? [record({ id: 'a' }), record({ id: 'b', officeId: 'c2' })],
    step: over.step ?? ('ask' as RestoreStep),
    asked: [] as RestoreBatch[],
    woken: [] as string[],
    reports: [] as ResumeResult[],
    answer: over.answer === undefined ? true : over.answer,
  };
  const file = over.file ?? memoryFile();
  const o = new RestoreOffer({
    records: () => state.records,
    step: () => state.step,
    ask: async (batch) => {
      state.asked.push(batch);
      return state.answer;
    },
    wake: async (id) => {
      if (over.fail?.has(id)) throw new Error(`no ${id}`);
      state.woken.push(id);
      // The usual wake forgets the record once it started.
      state.records = state.records.filter((r) => r.id !== id);
      return `new-${id}`;
    },
    report: (result) => state.reports.push(result),
    file,
    pause: async () => {},
  });
  return { o, state, file };
};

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
  const again = offer({ answer: true, file });
  assert.equal(await again.o.check(), null);
  assert.equal(again.state.asked.length, 0);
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

test('a failure is reported and left asleep; the rest still wake', async () => {
  const { o, state } = offer({
    records: [
      record({ id: 'a' }),
      record({ id: 'b', officeId: 'c2' }),
      record({ id: 'c', officeId: 'c3' }),
    ],
    fail: new Set(['b']),
  });
  const result = await o.check();
  assert.deepEqual(state.woken, ['a', 'c']);
  assert.equal(result?.failed, 1);
  assert.deepEqual(result?.errors, ['no b']);
  assert.deepEqual(
    state.records.map((r) => r.id),
    ['b'],
  );
  assert.equal(state.reports.length, 1);
  // The failed one is not offered again (its batch was asked).
  assert.equal(await o.check(), null);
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
