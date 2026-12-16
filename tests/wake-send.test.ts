import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SendResult } from '../src/shared/types.js';
import {
  SleepError,
  SleepStore,
  TermSleeper,
  type SleepFile,
  type SleptSession,
  type WakeOptions,
} from '../desktop/term-sleep.js';
import {
  asleepFor,
  asleepTarget,
  composerReady,
  wakeAndSend,
  WAKE_SEND_POLL_MS,
  WAKE_SEND_READY_MS,
  WakeSendError,
  type WakeSendDeps,
} from '../desktop/wake-send.js';
import { previewsTarget } from '../src/lib/terminalDraft.js';
import { renameBlock, sessionRenameFor } from '../src/shared/session-rename.js';

// #535: a send to a conversation asleep in the built-in terminal wakes it, waits for its agent
// to take input, then sends the usual way. No daemon, agent or terminal: every look is a fake.

const record = (over: Partial<SleptSession> = {}): SleptSession => ({
  id: 'ao-1',
  provider: 'claude',
  nativeId: '0f8a3c1e-1111-4222-8333-944455556666',
  cwd: '/work/app',
  program: 'claude',
  startedAt: 1_000,
  at: 5_000,
  officeId: 's1',
  name: '버터',
  skipPermissions: false,
  ...over,
});

const SENT: SendResult = { status: 'sent', message: 'Claude에 보냈어요' };

/** A fake world: a clock that moves only when waited on, and the agent ready after `readyAfter` looks. */
function world(over: Partial<WakeSendDeps> & { readyAfter?: number } = {}) {
  let now = 1_000_000;
  const events: string[] = [];
  let looks = 0;
  const deps: WakeSendDeps = {
    hidden: () => false,
    enabled: () => true,
    wake: async (r) => {
      events.push(`wake:${r.id}`);
      return 'ao-9';
    },
    ready: async () => {
      looks++;
      events.push('look');
      return looks > (over.readyAfter ?? 0);
    },
    deliver: async () => {
      events.push('deliver');
      return SENT;
    },
    wait: async (ms) => {
      events.push(`wait:${ms}`);
      now += ms;
    },
    now: () => now,
    ...over,
  };
  return { deps, events, elapsed: () => now - 1_000_000 };
}

test('asleepFor: the newest asleep record of that office conversation, restored ones too', () => {
  const records = [
    record({ id: 'ao-1', officeId: 's1', at: 5_000 }),
    record({ id: 'ao-2', officeId: 's2', at: 9_000 }),
    record({
      id: 'ao-3',
      officeId: 's1',
      at: 7_000,
      restored: { daemon: { pid: 1, startedAt: 1 } },
    }),
  ];
  assert.equal(asleepFor(records, 's1')?.id, 'ao-3');
  assert.equal(asleepFor(records, 's2')?.id, 'ao-2');
  assert.equal(asleepFor(records, 's9'), undefined);
  assert.equal(asleepFor([], 's1'), undefined);
});

test('composerReady: the box shows (empty, a suggestion, or text the send asks about)', () => {
  assert.equal(composerReady({ kind: 'empty' }), true);
  assert.equal(
    composerReady({ kind: 'suggestion', text: 'go on', agent: 'Claude', submittable: true }),
    true,
  );
  assert.equal(
    composerReady({ kind: 'draft', text: 'half', agent: 'Claude', submittable: true }),
    true,
  );
  for (const reason of [
    'off',
    'unsupported',
    'no-terminal',
    'not-ready',
    'closed',
    'cut',
    'unreadable',
    'sending',
  ] as const)
    assert.equal(composerReady({ kind: 'unknown', reason }), false, reason);
});

test('asleepTarget: sendable, never focused or previewed, no rename; images as its agent takes them', () => {
  const target = asleepTarget('attach');
  assert.deepEqual(target, {
    kind: 'builtin',
    label: '',
    status: 'asleep',
    canSend: true,
    canFocus: false,
    asleep: true,
    images: 'attach',
  });
  assert.equal('images' in asleepTarget(), false);
  // No screen to read: the card's box preview stays off.
  assert.equal(previewsTarget(target), false);
  assert.equal(
    renameBlock({ command: sessionRenameFor('claude'), target, sendOn: true, privacy: false }),
    'noTerminal',
  );
});

test('wake, wait until its agent takes input, then the usual send', async () => {
  const w = world({ readyAfter: 2 });
  const result = await wakeAndSend(record(), w.deps);
  assert.deepEqual(result, { ...SENT, woke: true });
  assert.deepEqual(w.events, [
    'wake:ao-1',
    'look',
    `wait:${WAKE_SEND_POLL_MS}`,
    'look',
    `wait:${WAKE_SEND_POLL_MS}`,
    'look',
    'deliver',
  ]);
});

test('ready at once: sent with no wait', async () => {
  const w = world();
  assert.equal((await wakeAndSend(record(), w.deps)).status, 'sent');
  assert.deepEqual(w.events, ['wake:ao-1', 'look', 'deliver']);
});

test('screen content hidden or the built-in terminal off: refused, nothing woken or sent', async () => {
  for (const [over, code] of [
    [{ hidden: () => true }, 'hidden'],
    [{ enabled: () => false }, 'off'],
  ] as const) {
    const w = world(over);
    await assert.rejects(
      wakeAndSend(record(), w.deps),
      (e: unknown) => e instanceof WakeSendError && e.code === code,
    );
    assert.deepEqual(w.events, [], code);
  }
});

test('a wake refused or failed (running elsewhere, no saved session): its reason, nothing sent', async () => {
  const w = world({
    wake: async () => {
      throw new Error('Orca에 이미 열려 있어요');
    },
  });
  await assert.rejects(
    wakeAndSend(record(), w.deps),
    (e: unknown) =>
      e instanceof WakeSendError && e.code === 'failed' && e.message === 'Orca에 이미 열려 있어요',
  );
  assert.deepEqual(w.events, []);
});

test('a failure of the send itself is not taken for a failed wake: it comes as is', async () => {
  const unconfirmed = new Error('내장 터미널에 보냈는지 확인하지 못했어요.');
  const w = world({
    deliver: async () => {
      throw unconfirmed;
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps), (e: unknown) => e === unconfirmed);
});

test('already being woken (깨우기 meanwhile, another send) or awake just now: waits for it, then sends', async () => {
  for (const code of ['waking', 'gone'] as const) {
    const w = world({
      readyAfter: 1,
      wake: async () => {
        throw new SleepError(code);
      },
    });
    const result = await wakeAndSend(record(), w.deps);
    assert.deepEqual(result, { ...SENT, woke: false }, code);
    assert.deepEqual(w.events, ['look', `wait:${WAKE_SEND_POLL_MS}`, 'look', 'deliver']);
  }
});

test('never ready in time: nothing sent, not-ready (the card keeps the text)', async () => {
  const w = world({ readyAfter: Number.POSITIVE_INFINITY });
  await assert.rejects(
    wakeAndSend(record(), w.deps),
    (e: unknown) => e instanceof WakeSendError && e.code === 'not-ready',
  );
  assert.equal(w.events.includes('deliver'), false);
  assert.equal(w.elapsed(), WAKE_SEND_READY_MS);
  // A shorter limit is kept by the same clock.
  const quick = world({ readyAfter: Number.POSITIVE_INFINITY, readyMs: 3_000, pollMs: 500 });
  await assert.rejects(wakeAndSend(record(), quick.deps), WakeSendError);
  assert.equal(quick.elapsed(), 3_000);
});

test('a look that fails counts as not ready yet; the next one decides', async () => {
  let n = 0;
  const w = world({
    ready: async () => {
      if (n++ === 0) throw new Error('screen unreadable');
      return true;
    },
  });
  assert.equal((await wakeAndSend(record(), w.deps)).status, 'sent');
  assert.deepEqual(w.events, ['wake:ao-1', `wait:${WAKE_SEND_POLL_MS}`, 'deliver']);
});

test('the usual send decides the rest: text in the agent box comes back to ask about', async () => {
  const asks: SendResult = { status: 'needs-confirm', draft: 'half typed', agent: 'Claude' };
  const w = world({ deliver: async () => asks });
  assert.deepEqual(await wakeAndSend(record(), w.deps), { ...asks, woke: true });
});

test('with the real sleeper: a 깨우기 under way is waited for, never started twice', async () => {
  const file: SleepFile & { text: string | null } = {
    text: null,
    read: () => file.text,
    write: (t) => void (file.text = t),
  };
  const store = new SleepStore(file);
  store.add(record());
  const resumed: (WakeOptions | undefined)[] = [];
  let finish: (id: string) => void = () => {};
  const sleeper = new TermSleeper({
    prefs: () => ({ enabled: true, minutes: 30 }),
    listing: async () => null,
    conversationsIn: async () => new Map(),
    shown: () => false,
    trees: async () => new Map(),
    kill: async () => true,
    resume: (_r, options) => {
      resumed.push(options);
      return new Promise((done) => (finish = done));
    },
    store,
  });
  // The person pressed 깨우기 in the manager; it has not started yet.
  const manual = sleeper.wake('ao-1');
  let awake = false;
  const w = world({
    wake: (r) => sleeper.wake(r.id, { unattended: true }),
    ready: async () => awake,
    wait: async () => {
      // That wake starts its session while the send waits.
      finish('ao-9');
      await manual;
      awake = true;
    },
  });
  const result = await wakeAndSend(record(), w.deps);
  assert.equal(result.status, 'sent');
  assert.equal(result.woke, false);
  assert.equal(resumed.length, 1, 'resumed once, by the manual wake');
  assert.equal(resumed[0], undefined, 'the manual wake ran as the person asked it');
  assert.equal(sleeper.has('ao-1'), false, 'no longer asleep');
});

test('with the real sleeper: a send-started wake resumes once with its options and forgets it', async () => {
  const file: SleepFile & { text: string | null } = {
    text: null,
    read: () => file.text,
    write: (t) => void (file.text = t),
  };
  const store = new SleepStore(file);
  store.add(record({ id: 'ao-2', officeId: 's2' }));
  const resumed: { id: string; options?: WakeOptions }[] = [];
  const sleeper = new TermSleeper({
    prefs: () => ({ enabled: true, minutes: 30 }),
    listing: async () => null,
    conversationsIn: async () => new Map(),
    shown: () => false,
    trees: async () => new Map(),
    kill: async () => true,
    resume: async (r, options) => {
      resumed.push({ id: r.id, options });
      return 'ao-10';
    },
    store,
  });
  const found = asleepFor(sleeper.asleep(), 's2');
  assert.ok(found);
  const w = world({ wake: (r) => sleeper.wake(r.id, { unattended: true }) });
  assert.equal((await wakeAndSend(found, w.deps)).woke, true);
  assert.deepEqual(resumed, [{ id: 'ao-2', options: { unattended: true } }]);
  assert.equal(asleepFor(sleeper.asleep(), 's2'), undefined);
});
