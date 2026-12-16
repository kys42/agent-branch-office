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
  afterLooking,
  fallbackTarget,
  sendGate,
  sendRoute,
  throughLastWord,
  wakeAndSend,
  WAKE_SEND_POLL_MS,
  WAKE_SEND_READY_MS,
  WAKE_SEND_UNATTENDED_MS,
  WakeSendError,
  WOKEN_HOLD_MS,
  type WakeSendDeps,
} from '../desktop/wake-send.js';
import { LaunchWithdrawnError } from '../desktop/launch/attention.js';
import { shownAsleep } from '../desktop/term-restore.js';
import type { TerminalTarget } from '../src/shared/types.js';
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
    stillAsleep: () => true,
    coming: () => true,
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
  return {
    deps,
    events,
    elapsed: () => now - 1_000_000,
    /** Moves the clock (a look or a wake that takes time). */
    pass: (ms: number) => void (now += ms),
  };
}

const refused =
  (code: string, withdrawn = false) =>
  (e: unknown) =>
    e instanceof WakeSendError && e.code === code && e.withdrawn === withdrawn && e.nothingSent;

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
  assert.deepEqual(result, SENT);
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
    [{ cancelled: () => true }, 'cancelled'],
  ] as const) {
    const w = world(over);
    await assert.rejects(wakeAndSend(record(), w.deps), refused(code));
    assert.deepEqual(w.events, [], code);
  }
});

test('the wake is told to stop when it is no longer wanted (#535 review: hidden, off, forgotten, given up)', async () => {
  let wanted: (() => boolean) | null = null;
  let hidden = false;
  let enabled = true;
  let asleep = true;
  let cancelled = false;
  const w = world({
    hidden: () => hidden,
    enabled: () => enabled,
    stillAsleep: () => asleep,
    cancelled: () => cancelled,
    wake: async (_r, stillWanted) => {
      wanted = stillWanted;
      return 'ao-9';
    },
  });
  await wakeAndSend(record(), w.deps);
  const still = wanted as unknown as () => boolean;
  assert.equal(still(), true);
  hidden = true;
  assert.equal(still(), false, 'hidden');
  hidden = false;
  enabled = false;
  assert.equal(still(), false, 'off');
  enabled = true;
  asleep = false;
  assert.equal(still(), false, 'its row went away');
  asleep = true;
  cancelled = true;
  assert.equal(still(), false, 'the request ended');
});

test('a wake called off in the queue: "not woken" with why, nothing sent', async () => {
  for (const why of ['hidden', 'off', 'gone', 'cancelled'] as const) {
    // Fine when it starts; the change lands while the wake waits its turn.
    let calls = 0;
    const later = () => calls++ > 0;
    const w = world({
      ...(why === 'hidden' && { hidden: later }),
      ...(why === 'off' && { enabled: () => !later() }),
      ...(why === 'cancelled' && { cancelled: later }),
      wake: async () => {
        throw new LaunchWithdrawnError('no longer wanted');
      },
    });
    await assert.rejects(wakeAndSend(record(), w.deps), refused(why, true), why);
    assert.equal(w.events.includes('deliver'), false, why);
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
    assert.deepEqual(await wakeAndSend(record(), w.deps), SENT, code);
    assert.deepEqual(w.events, ['look', `wait:${WAKE_SEND_POLL_MS}`, 'look', 'deliver']);
  }
});

test('woken by someone else but nothing on its way any more: ends at once, no minute of waiting (#535 review)', async () => {
  for (const code of ['waking', 'gone'] as const) {
    const w = world({
      readyAfter: Number.POSITIVE_INFINITY,
      coming: () => false,
      wake: async () => {
        throw new SleepError(code);
      },
    });
    await assert.rejects(wakeAndSend(record(), w.deps), refused('gone'), code);
    assert.deepEqual(w.events, ['look'], code);
    assert.equal(w.elapsed(), 0);
  }
});

test('no record (a wake of it under way): waits for that one, never wakes again', async () => {
  const w = world({ readyAfter: 2 });
  assert.deepEqual(await wakeAndSend(null, w.deps), SENT);
  assert.equal(
    w.events.some((e) => e.startsWith('wake:')),
    false,
  );
  assert.equal(w.events.at(-1), 'deliver');
  // And once that wake is over without a session (failed, forgotten): gone, not a minute's wait.
  let coming = true;
  const lost = world({
    readyAfter: Number.POSITIVE_INFINITY,
    coming: () => coming,
    wait: async () => void (coming = false),
  });
  await assert.rejects(wakeAndSend(null, lost.deps), refused('gone'));
});

test('never ready in time: nothing sent, not-ready (the card keeps the text)', async () => {
  const w = world({ readyAfter: Number.POSITIVE_INFINITY });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.equal(w.events.includes('deliver'), false);
  assert.equal(w.elapsed(), WAKE_SEND_READY_MS);
  // A shorter limit is kept by the same clock.
  const quick = world({ readyAfter: Number.POSITIVE_INFINITY, readyMs: 3_000, pollMs: 500 });
  await assert.rejects(wakeAndSend(record(), quick.deps), WakeSendError);
  assert.equal(quick.elapsed(), 3_000);
});

test('the deadline is looked at after a slow look and right before the send (#535 review)', async () => {
  // Ready, but the look itself took past the deadline: nothing sent.
  let w = world();
  w = world({
    ready: async () => {
      w.pass(WAKE_SEND_READY_MS + 1);
      return true;
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.equal(w.events.includes('deliver'), false);
  // A look that starts after the deadline (a wait ran long) is not even made.
  let looks = 0;
  const late = world({
    ready: async () => {
      looks++;
      return false;
    },
    wait: async () => late.pass(WAKE_SEND_READY_MS),
  });
  await assert.rejects(wakeAndSend(record(), late.deps), refused('not-ready'));
  assert.equal(looks, 1);
});

test('unattended (another device): the wake and the wait end within its request (#535 review)', async () => {
  // The wake itself takes 30 s: only 15 s are left to get ready, not a whole minute.
  const w = world({
    readyAfter: Number.POSITIVE_INFINITY,
    totalMs: WAKE_SEND_UNATTENDED_MS,
    wake: async () => {
      w.pass(30_000);
      return 'ao-9';
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.equal(w.elapsed(), WAKE_SEND_UNATTENDED_MS);
  assert.ok(WAKE_SEND_UNATTENDED_MS < 60_000, 'under the mobile page’s own 60 s');
});

test('given up meanwhile (the request ended): nothing sent after it', async () => {
  let cancelled = false;
  const w = world({
    readyAfter: 2,
    cancelled: () => cancelled,
    wait: async () => void (cancelled = true),
  });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('cancelled'));
  assert.equal(w.events.includes('deliver'), false);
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
  assert.deepEqual(await wakeAndSend(record(), w.deps), asks);
});

test('sendRoute: where it runs now, else asleep (woken), else being woken (waited for), else none', () => {
  const look = (over: Partial<Parameters<typeof sendRoute>[0]>) =>
    sendRoute({ live: false, canWake: true, asleep: () => false, coming: () => false, ...over });
  const never = () => assert.fail('not asked while live');
  assert.equal(look({ live: true, asleep: never, coming: never }), 'live');
  assert.equal(look({ asleep: () => true }), 'wake');
  assert.equal(look({ coming: () => true }), 'wait');
  assert.equal(look({}), 'none');
  // A second send (or a retry) never wakes: only the first one may.
  assert.equal(look({ canWake: false, asleep: () => true, coming: () => true }), 'none');
});

test('fallbackTarget: an Orca tab to jump to first, then asleep, only while waking is possible', () => {
  const tab = { kind: 'orca', label: 'tab', canFocus: true } as unknown as TerminalTarget;
  const asleep = asleepTarget();
  const pick = (over: Partial<Parameters<typeof fallbackTarget<TerminalTarget>>[0]>) =>
    fallbackTarget<TerminalTarget>({
      tab: null,
      canWake: true,
      asleep: () => true,
      asleepTarget: () => asleep,
      ...over,
    });
  // The tab keeps its 'Orca로 이동' (canFocus) even when the conversation is also asleep.
  assert.equal(pick({ tab }), tab);
  assert.equal(pick({}), asleep);
  assert.equal(pick({ asleep: () => false }), null);
  // Off, or screen content hidden: no asleep target (the card says nothing can be sent).
  assert.equal(pick({ canWake: false }), null);
});

function sleeperWith(records: SleptSession[], resume: TermSleeperResume, now = () => clock) {
  const file: SleepFile & { text: string | null } = {
    text: null,
    read: () => file.text,
    write: (t) => void (file.text = t),
  };
  const store = new SleepStore(file);
  for (const r of records) store.add(r);
  return new TermSleeper({
    prefs: () => ({ enabled: true, minutes: 30 }),
    listing: async () => null,
    conversationsIn: async () => new Map(),
    shown: () => false,
    trees: async () => new Map(),
    kill: async () => true,
    resume,
    store,
    now,
  });
}
type TermSleeperResume = (r: SleptSession, options?: WakeOptions) => Promise<string | null>;
let clock = 10_000_000;

test('with the real sleeper: a 깨우기 under way is waited for, never started twice', async () => {
  const resumed: (WakeOptions | undefined)[] = [];
  let finish: (id: string) => void = () => {};
  const sleeper = sleeperWith([record()], (_r, options) => {
    resumed.push(options);
    return new Promise((done) => (finish = done));
  });
  // The person pressed 깨우기 in the manager; it has not started yet.
  const manual = sleeper.wake('ao-1');
  let awake = false;
  let woke = false;
  const w = world({
    wake: (r, stillWanted) =>
      sleeper.wake(r.id, { unattended: true, stillWanted }).then((id) => {
        woke = true;
        return id;
      }),
    coming: () => sleeper.coming('s1', WOKEN_HOLD_MS),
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
  assert.equal(woke, false, 'this send started no wake');
  assert.equal(resumed.length, 1, 'resumed once, by the manual wake');
  assert.equal(resumed[0], undefined, 'the manual wake ran as the person asked it');
  assert.equal(sleeper.has('ao-1'), false, 'no longer asleep');
});

test('with the real sleeper: a send-started wake resumes once with its options and forgets it', async () => {
  const resumed: { id: string; options?: WakeOptions }[] = [];
  const sleeper = sleeperWith([record({ id: 'ao-2', officeId: 's2' })], async (r, options) => {
    resumed.push({ id: r.id, options });
    return 'ao-10';
  });
  const found = asleepFor(sleeper.asleep(), 's2');
  assert.ok(found);
  const w = world({
    wake: (r, stillWanted) => sleeper.wake(r.id, { unattended: true, stillWanted }),
  });
  assert.equal((await wakeAndSend(found, w.deps)).status, 'sent');
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].id, 'ao-2');
  assert.equal(resumed[0].options?.unattended, true);
  assert.equal(typeof resumed[0].options?.stillWanted, 'function');
  assert.equal(asleepFor(sleeper.asleep(), 's2'), undefined);
});

test('coming: asleep, or woken a moment ago (until live or the hold ends) — a second send waits for it (#535 review)', async () => {
  clock = 10_000_000;
  const sleeper = sleeperWith([record({ id: 'ao-3', officeId: 's3' })], async () => 'ao-11');
  assert.equal(sleeper.coming('s3', WOKEN_HOLD_MS), true, 'asleep');
  assert.equal(sleeper.coming('s4', WOKEN_HOLD_MS), false);
  await sleeper.wake('ao-3');
  // Its record is gone and its session is not live yet: still on its way.
  assert.equal(asleepFor(sleeper.asleep(), 's3'), undefined);
  assert.equal(sleeper.coming('s3', WOKEN_HOLD_MS), true, 'woken a moment ago');
  // A second send now (no live terminal yet): the route is to wait for it, not "no terminal".
  assert.equal(
    sendRoute({
      live: false,
      canWake: true,
      asleep: () => !!asleepFor(sleeper.asleep(), 's3'),
      coming: () => sleeper.coming('s3', WOKEN_HOLD_MS),
    }),
    'wait',
  );
  let live = false;
  const w = world({
    coming: () => sleeper.coming('s3', WOKEN_HOLD_MS),
    ready: async () => live,
    wait: async (ms) => {
      clock += ms;
      w.pass(ms);
      live = true;
    },
  });
  assert.equal((await wakeAndSend(null, w.deps)).status, 'sent');
  clock += WOKEN_HOLD_MS;
  assert.equal(sleeper.coming('s3', WOKEN_HOLD_MS), false, 'the hold ended');
});

test('a wake that fails leaves no hold: a send after it is not kept waiting', async () => {
  const sleeper = sleeperWith([record({ id: 'ao-4', officeId: 's5' })], async () => {
    throw new Error('Orca에 이미 열려 있어요');
  });
  await assert.rejects(sleeper.wake('ao-4'));
  // Still asleep (it failed), so a send would wake it; nothing pretends it is on its way.
  assert.equal(sleeper.has('ao-4'), true);
  sleeper.forget('ao-4');
  assert.equal(sleeper.coming('s5', WOKEN_HOLD_MS), false);
});

test('unattended: the deadline is fixed before the wake; a wake still queued past it starts nothing (#536 review 2)', async () => {
  let wanted: (() => boolean) | null = null;
  const w = world({
    totalMs: WAKE_SEND_UNATTENDED_MS,
    wake: async (_r, stillWanted) => {
      wanted = stillWanted;
      // It waited its turn in the launch queue past the request's time.
      assert.equal(stillWanted(), true, 'wanted while there is time');
      w.pass(WAKE_SEND_UNATTENDED_MS);
      if (!stillWanted()) throw new LaunchWithdrawnError('no longer wanted');
      return 'ao-9';
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready', true));
  assert.equal(w.events.includes('deliver'), false);
  assert.equal((wanted as unknown as () => boolean)(), false);
  // Attended (this Mac): no such limit on the wake itself.
  let attended: (() => boolean) | null = null;
  const mac = world({
    wake: async (_r, stillWanted) => {
      mac.pass(10 * 60_000);
      attended = stillWanted;
      return 'ao-9';
    },
  });
  assert.equal((await wakeAndSend(record(), mac.deps)).status, 'sent');
  assert.equal((attended as unknown as () => boolean)(), true);
});

test('sendGate: the request ended after the last look: nothing typed, blocked (#536 review 2)', async () => {
  const page = new AbortController();
  const checks: string[] = [];
  const gate = sendGate(
    async () => void checks.push('authorized'),
    page.signal,
    () => new Error('보내기 요청이 끊겨 보내지 않았어요.'),
  );
  await gate();
  assert.deepEqual(checks, ['authorized']);
  page.abort();
  await assert.rejects(
    gate(),
    (e: unknown) => (e as { nothingSent?: boolean }).nothingSent === true,
  );
  // Through the whole flow: ready, then the page gives up before the send types anything.
  let typed = false;
  const late = new AbortController();
  const w = world({
    cancelled: () => late.signal.aborted,
    ready: async () => {
      late.abort();
      return true;
    },
    deliver: async () => {
      await sendGate(undefined, late.signal, () => new Error('cancelled'))();
      typed = true;
      return SENT;
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps));
  assert.equal(typed, false);
  // A send from this Mac (no signal) is never held by it.
  await sendGate(undefined, undefined, () => new Error('x'))();
});

test('the guard reaches the send: ready at 44 s, its lookups end past 45 s: nothing typed (#536 review 3)', async () => {
  let typed = false;
  const w = world({
    totalMs: WAKE_SEND_UNATTENDED_MS,
    ready: async () => {
      // Ready just before the request's time is up.
      if (w.elapsed() < 44_000) return false;
      return true;
    },
    wait: async (ms) => w.pass(ms * 4),
    deliver: async (guard) => {
      // The send's own lookups (its terminal, its composer) take two seconds.
      w.pass(2_000);
      guard();
      typed = true;
      return SENT;
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.equal(typed, false);
  assert.ok(w.elapsed() >= WAKE_SEND_UNATTENDED_MS);
});

test('the guard reaches the send: screen content hidden while it looks: nothing typed (#536 review 3)', async () => {
  let hidden = false;
  let typed = false;
  const w = world({
    hidden: () => hidden,
    deliver: async (guard) => {
      guard();
      // Hidden while the send looks for its terminal, before it types.
      hidden = true;
      guard();
      typed = true;
      return SENT;
    },
  });
  await assert.rejects(wakeAndSend(record(), w.deps), refused('hidden'));
  assert.equal(typed, false);
  // And the same for the built-in terminal turned off, or the request given up.
  for (const [over, code] of [
    ['enabled', 'off'],
    ['cancelled', 'cancelled'],
  ] as const) {
    let changed = false;
    const v = world({
      ...(over === 'enabled' ? { enabled: () => !changed } : { cancelled: () => changed }),
      deliver: async (guard) => {
        changed = true;
        guard();
        return SENT;
      },
    });
    await assert.rejects(wakeAndSend(record(), v.deps), refused(code), code);
  }
});

test('coming, as a send sees it: an excluded restored record is not on its way; one woken a moment ago is (#536 review 3)', async () => {
  clock = 20_000_000;
  const restored = record({
    id: 'ao-7',
    officeId: 's7',
    restored: { daemon: { pid: 1, startedAt: 1 } },
  });
  const sleeper = sleeperWith([restored], async () => 'ao-12');
  // Excluded from the office now (its project, its agent off): not listed, so not on its way.
  const excluded = () => true;
  const coming = (officeId: string) =>
    !!asleepFor(shownAsleep(sleeper.asleep(), excluded), officeId) ||
    sleeper.wokenWithin(officeId, WOKEN_HOLD_MS);
  assert.equal(coming('s7'), false);
  assert.equal(sleeper.coming('s7', WOKEN_HOLD_MS), true, 'the raw store still has it');
  // Not excluded: listed, on its way.
  assert.equal(
    !!asleepFor(
      shownAsleep(sleeper.asleep(), () => false),
      's7',
    ),
    true,
  );
  // Woken a moment ago: on its way whatever the filter says, until the hold ends.
  await sleeper.wake('ao-7');
  assert.equal(coming('s7'), true);
  clock += WOKEN_HOLD_MS;
  assert.equal(coming('s7'), false);
});

test('afterLooking (Codex): the slow look first, then the last word: a change meanwhile gets nothing through (#536 review 4)', async () => {
  const page = new AbortController();
  const order: string[] = [];
  const check = afterLooking(
    async () => {
      order.push('enabled?');
      // The page gives up while this looks.
      page.abort();
      return true;
    },
    () => new Error('enable first'),
    sendGate(
      async () => void order.push('authorized'),
      page.signal,
      () => new Error('cancelled'),
    ),
  );
  await assert.rejects(
    check(),
    (e: unknown) => (e as { nothingSent?: boolean }).nothingSent === true,
  );
  assert.deepEqual(order, ['enabled?', 'authorized']);
  // Off: refused as off, the rest not asked.
  const off = afterLooking(
    async () => false,
    () => new Error('enable first'),
    async () => assert.fail('not asked'),
  );
  await assert.rejects(off(), /enable first/);
});

test('sends that come during a wake share it: its failure ends them at once, with its reason (#536 review 6)', async () => {
  clock = 30_000_000;
  let fail!: (error: Error) => void;
  let resumes = 0;
  const sleeper = sleeperWith([record({ id: 'ao-7', officeId: 's7' })], () => {
    resumes++;
    return new Promise((_ok, no) => (fail = no));
  });
  // Tracked apart from the asleep record: under way now.
  assert.equal(sleeper.wakingFor('s7'), undefined);
  const sendWith = (r: SleptSession | null) => {
    const w = world({
      wake: (rec, stillWanted) => sleeper.wake(rec.id, { stillWanted }),
      waking: () => sleeper.wakingFor('s7'),
      // Never ready (a joined send must not wait its whole minute out).
      ready: async () => false,
    });
    return { w, run: wakeAndSend(r, w.deps) };
  };
  const first = sendWith(record({ id: 'ao-7', officeId: 's7' }));
  await new Promise((r) => setImmediate(r));
  assert.ok(sleeper.wakingFor('s7'), 'under way');
  // A second send with the record (SleepError waking), a third with none (route 'wait').
  const second = sendWith(record({ id: 'ao-7', officeId: 's7' }));
  const third = sendWith(null);
  await new Promise((r) => setImmediate(r));
  fail(new Error('claude --resume failed'));
  const why = (e: unknown) =>
    e instanceof WakeSendError && e.code === 'failed' && /claude --resume failed/.test(e.message);
  await assert.rejects(first.run, why);
  await assert.rejects(second.run, why);
  await assert.rejects(third.run, why);
  // None of them waited a poll out; one session was asked for.
  for (const s of [first, second, third]) assert.equal(s.w.events.includes('wait:1000'), false);
  assert.equal(resumes, 1);
  assert.equal(sleeper.wakingFor('s7'), undefined, 'over');
});

test('sends that come during a wake share it: started, they go on to the readiness wait (#536 review 6)', async () => {
  clock = 31_000_000;
  let finish!: (id: string) => void;
  const sleeper = sleeperWith(
    [record({ id: 'ao-8', officeId: 's8' })],
    () => new Promise((ok) => (finish = ok)),
  );
  const make = (r: SleptSession | null) =>
    world({
      wake: (rec, stillWanted) => sleeper.wake(rec.id, { stillWanted }),
      waking: () => sleeper.wakingFor('s8'),
      // Nothing listed asleep any more once it started: only its own wake counts.
      coming: () => false,
    });
  const a = make(record({ id: 'ao-8', officeId: 's8' }));
  const b = make(null);
  const first = wakeAndSend(record({ id: 'ao-8', officeId: 's8' }), a.deps);
  await new Promise((r) => setImmediate(r));
  const second = wakeAndSend(null, b.deps);
  await new Promise((r) => setImmediate(r));
  finish('ao-12');
  assert.equal((await first).status, 'sent');
  // Joined, it counts as woken by it: not given up as 'gone' though nothing is coming any more.
  assert.equal((await second).status, 'sent');
  assert.deepEqual(
    b.events.filter((e) => e === 'deliver'),
    ['deliver'],
  );
});

/** A watch whose ticks run at once, moving the world's clock by their interval. */
const tickingIn = (w: { pass: (ms: number) => void }) => (ms: number, fn: () => void) => {
  let cancelled = false;
  setImmediate(() => {
    if (cancelled) return;
    w.pass(ms);
    fn();
  });
  return { cancel: () => void (cancelled = true) };
};

test("mobile: waiting on another send's wake ends at its 45 s, that wake left to go on (#536 review 7)", async () => {
  let otherSettled = false;
  const other = new Promise<string>(() => {}); // a wake that never finishes in time
  other.finally(() => (otherSettled = true));
  const w = world({
    totalMs: WAKE_SEND_UNATTENDED_MS,
    wake: async () => {
      throw new SleepError('waking');
    },
    waking: () => other,
  });
  w.deps.tick = tickingIn(w);
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.ok(
    w.elapsed() >= WAKE_SEND_UNATTENDED_MS && w.elapsed() < WAKE_SEND_UNATTENDED_MS + 2_000,
  );
  assert.equal(otherSettled, false, 'the other wake is never called off');
  assert.equal(w.events.includes('deliver'), false);
});

test("mobile: the page gives up while another send's wake runs: blocked at once (#536 review 7)", async () => {
  const page = new AbortController();
  const w = world({
    totalMs: WAKE_SEND_UNATTENDED_MS,
    cancelled: () => page.signal.aborted,
    wake: async () => {
      throw new SleepError('waking');
    },
    waking: () => new Promise(() => {}),
  });
  w.deps.tick = (ms, fn) => {
    // The second look: the page has given up by then.
    setImmediate(() => {
      page.abort();
      fn();
    });
    return { cancel: () => {} };
  };
  await assert.rejects(wakeAndSend(record(), w.deps), refused('cancelled'));
  assert.ok(w.elapsed() < 2_000);
});

test('a look for readiness that hangs ends at the deadline, and on a cancel (#536 review 7)', async () => {
  const hang = () => new Promise<boolean>(() => {});
  const w = world({ totalMs: WAKE_SEND_UNATTENDED_MS, ready: hang });
  w.deps.tick = tickingIn(w);
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.ok(w.elapsed() >= WAKE_SEND_UNATTENDED_MS);
  let gaveUp = false;
  const c = world({ cancelled: () => gaveUp, ready: hang });
  c.deps.tick = (ms, fn) => {
    setImmediate(() => {
      gaveUp = true;
      fn();
    });
    return { cancel: () => {} };
  };
  await assert.rejects(wakeAndSend(record(), c.deps), refused('cancelled'));
});

test("the transport's own check runs before anything is woken (#536 review 7)", async () => {
  const tooLong = world({
    validate: () => {
      throw new Error('4,000자까지 보낼 수 있어요.');
    },
  });
  await assert.rejects(
    wakeAndSend(record(), tooLong.deps),
    (e: unknown) =>
      /4,000자/.test((e as Error).message) && (e as { nothingSent?: boolean }).nothingSent === true,
  );
  assert.deepEqual(tooLong.events, [], 'nothing woken, nothing looked at');
  // Images alone pass (the check allows them): woken and sent.
  const images = world({ validate: () => {} });
  assert.equal((await wakeAndSend(record(), images.deps)).status, 'sent');
});

test('mobile: its own wake held in the launch queue (a confirmation open): not-ready at 45 s, and it starts nothing after (#536 review 8)', async () => {
  let release!: () => void;
  let started = false;
  let withdrawn = false;
  const w = world({
    totalMs: WAKE_SEND_UNATTENDED_MS,
    // The launch queue holds it until a confirmation elsewhere is answered.
    wake: (_r, stillWanted) =>
      new Promise((ok, no) => {
        release = () => {
          if (stillWanted()) {
            started = true;
            ok('ao-9');
          } else {
            withdrawn = true;
            no(new LaunchWithdrawnError('no longer wanted'));
          }
        };
      }),
  });
  w.deps.tick = tickingIn(w);
  await assert.rejects(wakeAndSend(record(), w.deps), refused('not-ready'));
  assert.ok(w.elapsed() < WAKE_SEND_UNATTENDED_MS + 2_000, 'within its time (the server frees it)');
  // The confirmation is answered; the queue moves on: nothing starts.
  release();
  assert.equal(started, false);
  assert.equal(withdrawn, true);
});

test('a wake given up on starts nothing later, even once the reason went away (#536 review 8)', async () => {
  let release!: () => void;
  let started = false;
  let hidden = false;
  const w = world({
    hidden: () => hidden,
    wake: (_r, stillWanted) =>
      new Promise((ok, no) => {
        release = () => {
          if (stillWanted()) {
            started = true;
            ok('ao-9');
          } else no(new LaunchWithdrawnError('no longer wanted'));
        };
      }),
  });
  w.deps.tick = (ms, fn) => {
    // Screen content hidden for a moment while it waits: this send gives up.
    setImmediate(() => {
      hidden = true;
      fn();
    });
    return { cancel: () => {} };
  };
  await assert.rejects(wakeAndSend(record(), w.deps), refused('hidden'));
  // Shown again before the queue moves: still, this send gave up, so nothing starts for it.
  hidden = false;
  release();
  assert.equal(started, false);
});

test('remote send: the request given up before the other office dispatches: nothing sent, blocked (#536 review 9)', async () => {
  const page = new AbortController();
  const order: string[] = [];
  let dispatched = false;
  // The other office's process calls the last word right before it dispatches; a refusal comes
  // back as its own error (the bridge keeps only a message).
  const bridge = async (lastWord: () => Promise<void>) => {
    try {
      await lastWord();
    } catch {
      throw new Error('Remote send failed');
    }
    dispatched = true;
    return { status: 'sent' as const, message: 'ok' };
  };
  const lastWord = afterLooking(
    async () => {
      order.push('enabled?');
      return true;
    },
    () => new Error('enable first'),
    sendGate(
      async () => void order.push('authorized'),
      page.signal,
      () => new Error('보내기 요청이 끊겨 보내지 않았어요.'),
    ),
  );
  page.abort();
  await assert.rejects(
    throughLastWord(lastWord, bridge),
    (e: unknown) =>
      /요청이 끊겨/.test((e as Error).message) &&
      (e as { nothingSent?: boolean }).nothingSent === true,
  );
  assert.equal(dispatched, false);
  assert.deepEqual(order, ['enabled?', 'authorized']);
  // Still open: it goes; a failure of the dispatch itself comes back as it is.
  const open = sendGate(undefined, new AbortController().signal, () => new Error('x'));
  assert.equal((await throughLastWord(open, bridge)).status, 'sent');
  await assert.rejects(
    throughLastWord(open, async (word) => {
      await word();
      throw new Error('peer unreachable');
    }),
    /peer unreachable/,
  );
});

test('a second send right after a wake: its process is seen but its box is not ready yet: it waits, never wakes again (#536 review 9)', async () => {
  const look = (over: Partial<Parameters<typeof sendRoute>[0]>) =>
    sendRoute({ live: true, canWake: true, asleep: () => false, coming: () => false, ...over });
  assert.equal(look({ settling: () => true }), 'wait');
  assert.equal(look({ settling: () => false }), 'live');
  assert.equal(look({}), 'live');
  // A send that may not wake (a retry, waking not possible now): sent as usual, not asked.
  assert.equal(look({ canWake: false, settling: () => assert.fail('not asked') }), 'live');
  // The wait itself (no record: nothing to wake): ready on the third look, then sent once.
  let wakes = 0;
  const w = world({
    readyAfter: 2,
    wake: async () => {
      wakes++;
      return 'ao-9';
    },
  });
  assert.equal((await wakeAndSend(null, w.deps)).status, 'sent');
  assert.equal(wakes, 0, 'no new session');
  assert.deepEqual(
    w.events.filter((e) => e === 'look' || e === 'deliver'),
    ['look', 'look', 'look', 'deliver'],
  );
});

test('settling: only a wake under way or one that ended a moment ago; an asleep record left beside a live session is sent to at once (#536 review 10)', async () => {
  clock = 40_000_000;
  let finish!: (id: string) => void;
  const sleeper = sleeperWith(
    [record({ id: 'ao-5', officeId: 's5' })],
    () => new Promise((ok) => (finish = ok)),
  );
  const settling = () => !!sleeper.wakingFor('s5') || sleeper.wokenWithin('s5', WOKEN_HOLD_MS);
  const route = () =>
    sendRoute({
      live: true,
      canWake: true,
      asleep: () => !!asleepFor(sleeper.asleep(), 's5'),
      coming: () => sleeper.coming('s5', WOKEN_HOLD_MS),
      settling,
    });
  // Its conversation was resumed in another terminal by hand: the record is still listed (it
  // is on its way, as `coming` has it), but nothing is being woken: straight to the live one.
  assert.equal(sleeper.coming('s5', WOKEN_HOLD_MS), true);
  assert.equal(route(), 'live');
  // Being woken now: waited for.
  const waking = sleeper.wake('ao-5');
  assert.equal(route(), 'wait');
  finish('ao-12');
  await waking;
  // Woken a moment ago: still waited for, until the hold ends.
  assert.equal(route(), 'wait');
  clock += WOKEN_HOLD_MS;
  assert.equal(route(), 'live');
});

test('the time an unattended send has left reaches its transport (#536 review 10)', async () => {
  const lefts: number[] = [];
  const w = world({
    totalMs: WAKE_SEND_UNATTENDED_MS,
    readyAfter: 3,
    deliver: async (_guard, left) => {
      lefts.push(left());
      return SENT;
    },
  });
  await wakeAndSend(record(), w.deps);
  assert.equal(lefts[0], WAKE_SEND_UNATTENDED_MS - w.elapsed());
  assert.ok(lefts[0] < WAKE_SEND_UNATTENDED_MS && lefts[0] > 0);
  // Attended (this Mac): no end of its own.
  const mac = world({
    deliver: async (_guard, left) => {
      lefts.push(left());
      return SENT;
    },
  });
  await wakeAndSend(record(), mac.deps);
  assert.equal(lefts[1], Infinity);
});
