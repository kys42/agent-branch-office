import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NotificationConstructorOptions } from 'electron';
import { LIVE_MAX, Notifier, type NotificationReplies } from '../desktop/notify.js';
import {
  isReplyNotification,
  NOTIFY_REPLY_QUIT_MS,
  NotifyReplies,
  replyAtLaunch,
  replyNotificationId,
} from '../desktop/notify-reply.js';
import type { SleptSession } from '../desktop/term-sleep.js';
import { wakeAndSend, type WakeSendDeps } from '../desktop/wake-send.js';
import { ReplyShelf, SHELF_KEEP_MS, SHELF_LEASE_MS } from '../desktop/reply-shelf.js';
import { sleepFile } from '../desktop/term-sleep.js';
import { TerminalInputError, UnconfirmedSendError } from '../desktop/terminals.js';
import { OfficeService } from '../server/service.js';
import { demoSnapshot } from '../src/lib/demo.js';
import { REPLY_MAX } from '../src/shared/bubble-share.js';
import { m, setLocale } from '../src/shared/i18n/index.js';
import { notifyPreferences, type NotifyItem } from '../src/shared/notify-plan.js';
import {
  mayReply,
  NOTIFY_REPLY_LOOK_MS,
  notifyReplySupported,
  replyCard,
  replyStop,
  takesKept,
} from '../src/shared/notify-reply.js';
import type {
  OfficeNotice,
  Preferences,
  SendResult,
  Session,
  Snapshot,
  TerminalTarget,
} from '../src/shared/types.js';

setLocale('ko');
const ID = 'demo:0';
const finals = { finals: true, calls: true, sound: false };

function office(
  prefs: Partial<Preferences> = {},
  session: Partial<Session> = {},
  notices: OfficeNotice[] = [],
): Snapshot {
  const base = demoSnapshot();
  return {
    ...base,
    // A collection pass that ended after the app started: news from here on.
    lastSync: Date.now() + 60_000,
    notices,
    preferences: { ...base.preferences, notifications: finals, ...prefs },
    sessions: base.sessions.map((s) => (s.id === ID ? { ...s, ...session } : s)),
  };
}
/** The office once a colleague's project is left out or its agent turned off. */
const without = (id: string, prefs: Partial<Preferences> = {}): Snapshot => {
  const all = office(prefs);
  return { ...all, sessions: all.sessions.filter((s) => s.id !== id) };
};
/** One colleague with an earlier run of its own (`OLD`), whose card shows the current one. */
const OLD = 'demo:0-before';
const twoRuns = (): Snapshot => {
  const all = office();
  const actor = { id: 'one', name: '동료', source: 'test' };
  return {
    ...all,
    sessions: all.sessions.flatMap((s) =>
      s.id === ID
        ? [
            { ...s, actor },
            { ...s, actor, id: OLD, nativeId: 'before', updatedAt: s.updatedAt - 60_000 },
          ]
        : [s],
    ),
  };
};
const item = (patch: Partial<NotifyItem> = {}): NotifyItem => ({
  key: 'final:e',
  kind: 'final',
  title: '동료',
  body: '끝났어요',
  sessionId: ID,
  silent: true,
  count: 1,
  finals: 1,
  ...patch,
});
const news = (id: string, patch: Partial<OfficeNotice> = {}): OfficeNotice => ({
  id,
  sessionId: ID,
  eventId: id,
  kind: 'reply',
  phase: 'final',
  text: '정리를 마쳤어요.',
  at: Date.now(),
  receivedAt: Date.now(),
  version: 'v1',
  seenAt: null,
  viewedAt: null,
  dismissedAt: null,
  resolvedAt: null,
  bootstrap: false,
  ...patch,
});
/** The colleague's agent waits on a dialog of its own. */
const asking: Partial<Session> = { status: 'call' };
const tick = () => new Promise((done) => setImmediate(done));

test('Only macOS notifications get a reply field for now', () => {
  assert.equal(notifyReplySupported('darwin'), true);
  assert.equal(notifyReplySupported('win32'), false);
  assert.equal(notifyReplySupported('linux'), false);
});

test('A reply field is only for a final of a colleague here whose card has a chat box', () => {
  assert.equal(mayReply(item(), office()), true);
  // Saved before the setting existed: on.
  assert.equal(mayReply(item(), office({ notifications: finals })), true);
  // Calls are dialogs in the agent's screen; errors, summaries and the app's notices never.
  for (const kind of ['call', 'error', 'summary'] as const)
    assert.equal(mayReply(item({ kind }), office()), false, kind);
  assert.equal(mayReply(item({ sessionId: undefined }), office()), false);
  assert.equal(mayReply(item({ sessionId: 'demo:nobody' }), office()), false);
  // A dialog came up after the final.
  assert.equal(mayReply(item(), office({}, asking)), false);
  assert.equal(mayReply(item(), office({ privacy: true })), false);
  assert.equal(mayReply(item(), office({ notifications: { ...finals, reply: false } })), false);
  // A remote office's colleague, even one its card can send to.
  const remote = { id: 'x', name: 'x', send: true } as unknown as Session['remote'];
  assert.equal(mayReply(item(), office({}, { remote })), false);
});

test('What stops a reply once typed: the lock first, then the setting, privacy, a dialog', () => {
  const s = office().sessions.find((x) => x.id === ID)!;
  assert.equal(replyStop(s, { notifications: finals, privacy: false }, false), null);
  assert.equal(
    replyStop({ ...s, ...asking }, { notifications: finals, privacy: false }, false),
    'asking',
  );
  assert.equal(replyStop(s, { notifications: finals, privacy: true }, false), 'privacy');
  const off = { notifications: { ...finals, reply: false }, privacy: true };
  assert.equal(replyStop(s, off, false), 'off');
  assert.equal(replyStop(s, off, true), 'locked');
  // Not in the office any more, or no office read: never through.
  assert.equal(replyStop(undefined, { notifications: finals, privacy: false }, false), 'gone');
  assert.equal(replyStop(undefined, undefined, false), 'gone');
});

test('A reply belongs to its own colleague’s card, or to none while it is not in the office', () => {
  assert.equal(replyCard(office(), ID), ID);
  assert.equal(replyCard(without(ID), ID), null);
  assert.equal(replyCard(null, ID), null);
  // An earlier run's goes to the card the colleague has now.
  assert.equal(replyCard(twoRuns(), OLD), ID);
});

test('No field for another run’s conversation: the card sends to the one it shows', () => {
  const snapshot = twoRuns();
  assert.equal(mayReply(item(), snapshot), true);
  assert.equal(mayReply(item({ sessionId: OLD }), snapshot), false);
});

test('The choice is saved with the other notification settings; older ones still save', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'office-notify-reply-'));
  const service = new OfficeService(path.join(dir, 'data'), dir);
  try {
    const save = async (notifications: object) =>
      ((await service.call('preferences', [{ notifications }])) as Snapshot).preferences;
    assert.equal((await save({ ...finals, reply: false })).notifications?.reply, false);
    assert.equal(notifyPreferences(await save(finals)).reply, true);
    await assert.rejects(save({ ...finals, reply: 'yes' }));
  } finally {
    service.stop();
    rmSync(dir, { recursive: true, force: true });
    // The service follows the machine's language: back to the one these tests read.
    setLocale('ko');
  }
});

// --- The notifier ---------------------------------------------------------------------------

/** A stand-in for Electron's Notification: what it was made with, and its events. */
class FakeNotification {
  shown = false;
  closed = false;
  private handlers = new Map<string, ((...args: any[]) => void)[]>();
  constructor(readonly options: NotificationConstructorOptions) {}
  on(event: string, handler: (...args: any[]) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }
  once(event: string, handler: (...args: any[]) => void) {
    return this.on(event, handler);
  }
  emit(event: string, ...args: unknown[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }
  /** Set: what the system answers in place of having shown it. */
  static refuses = false;
  show() {
    this.shown = !FakeNotification.refuses;
    this.emit(this.shown ? 'show' : 'failed');
  }
  close() {
    this.closed = true;
  }
}

function notifier(options: { record: boolean; replies?: Partial<NotificationReplies> }) {
  const made: FakeNotification[] = [];
  const opened: (string | undefined)[] = [];
  const answers: [string, string][] = [];
  const n = new Notifier({
    record: options.record,
    focus: () => ({ mainFocused: false, selected: null, cards: [] }),
    open: (id) => opened.push(id),
    system: {
      isSupported: () => true,
      create: (o) => {
        const fake = new FakeNotification(o);
        made.push(fake);
        return fake as any;
      },
    },
    ...(options.replies && {
      replies: {
        takes: async () => true,
        answer: async (id, text) => void answers.push([id, text]),
        ...options.replies,
      },
    }),
  });
  n.observe(office());
  return { n, made, opened, answers };
}

test('A final its colleague can take a follow-up to shows with a reply field, typed in once', async () => {
  const { n, made, answers, opened } = notifier({ record: false, replies: {} });
  n.observe(office({}, {}, [news('f')]));
  await tick();
  assert.equal(made.length, 1);
  const [shown] = made;
  assert.ok(shown.shown);
  assert.equal(shown.options.hasReply, true);
  assert.equal(shown.options.replyPlaceholder, m().desktop.notify.replyPlaceholder);
  assert.ok(isReplyNotification(shown.options.id!));
  // The event's own `reply` field (its second argument is deprecated).
  shown.emit('reply', { reply: '이어서 해 주세요' }, 'deprecated');
  shown.emit('reply', { reply: '이어서 해 주세요' });
  assert.deepEqual(answers, [[ID, '이어서 해 주세요']]);
  assert.deepEqual(opened, [], 'a reply does not bring the office up');
});

test('No field where it cannot be delivered, on another system, or for anything but a final', async () => {
  // The card's send button is off for it now.
  const cannot = notifier({ record: false, replies: { takes: async () => false } });
  cannot.n.observe(office({}, {}, [news('f')]));
  await tick();
  assert.equal(cannot.made.length, 1);
  assert.equal(cannot.made[0].options.hasReply, undefined);
  assert.equal(cannot.made[0].options.id, undefined);
  // A look that failed.
  const failed = notifier({
    record: false,
    replies: { takes: async () => Promise.reject(new Error('lsof')) },
  });
  failed.n.observe(office({}, {}, [news('f')]));
  await tick();
  assert.equal(failed.made[0].options.hasReply, undefined);
  // Not macOS: shown at once, exactly as before.
  const elsewhere = notifier({ record: false });
  elsewhere.n.observe(office({}, {}, [news('f')]));
  assert.deepEqual(
    elsewhere.made.map((x) => Object.keys(x.options)),
    [['title', 'body', 'silent']],
  );
  // Calls, errors, app notices and words of the app's own never ask the terminal at all.
  let looks = 0;
  const others = notifier({
    record: true,
    replies: { takes: async () => (looks++, true) },
  });
  others.n.observe(
    office({}, {}, [
      news('c', { kind: 'attention', phase: undefined, text: '확인이 필요해요' }),
      news('e', { kind: 'error', phase: undefined, text: 'boom' }),
    ]),
  );
  others.n.app({ key: 'k', title: 't', body: 'b' });
  others.n.say(item({ kind: 'error' }), () => {});
  assert.equal(others.n.recorded.length, 4, 'shown at once, not after a look');
  assert.ok(others.n.recorded.every((r) => !r.hasReply && !r.reply));
  assert.equal(looks, 0);
});

test('A slow look never holds the notification: it shows without a field', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { n } = notifier({ record: true, replies: { takes: () => new Promise(() => {}) } });
  n.observe(office({}, {}, [news('f')]));
  await tick();
  t.mock.timers.tick(NOTIFY_REPLY_LOOK_MS - 1);
  await tick();
  assert.equal(n.recorded.length, 0);
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(
    n.recorded.map((r) => [r.kind, r.hasReply]),
    [['final', false]],
  );
  assert.ok(NOTIFY_REPLY_LOOK_MS <= 1000);
});

test('What changed during the look counts: read, a dialog, hidden screen content, quitting', async () => {
  const during = async (change: (n: Notifier) => void) => {
    let answer = (_: boolean) => {};
    const { n } = notifier({
      record: true,
      replies: { takes: () => new Promise((done) => (answer = done)) },
    });
    n.observe(office({}, {}, [news('f')]));
    change(n);
    answer(true);
    await tick();
    return n.recorded;
  };
  assert.deepEqual(
    (await during(() => {})).map((r) => r.hasReply),
    [true],
  );
  // Read meanwhile: nothing to show any more.
  assert.deepEqual(
    await during((n) => n.observe(office({}, {}, [news('f', { seenAt: Date.now() })]))),
    [],
  );
  const dialog = await during((n) => n.observe(office({}, asking, [news('f')])));
  assert.deepEqual(
    dialog.map((r) => r.hasReply),
    [false],
  );
  const hidden = await during((n) => n.observe(office({ privacy: true }, {}, [news('f')])));
  assert.deepEqual(
    hidden.map((r) => [r.hasReply, r.title, r.body]),
    [[false, 'Claude', '최종 응답을 보냈어요']],
  );
  assert.deepEqual(await during((n) => n.dispose()), []);
});

test('The app’s own word tells whether it really showed', () => {
  const told: boolean[] = [];
  const say = (n: Notifier) => n.say(item({ kind: 'error' }), (shown) => told.push(shown));
  const { n } = notifier({ record: false });
  say(n);
  FakeNotification.refuses = true;
  try {
    say(n);
  } finally {
    FakeNotification.refuses = false;
  }
  // Recorded runs show none: taken as shown.
  say(notifier({ record: true }).n);
  assert.deepEqual(told, [true, false, true]);
});

test('Quitting takes down the notifications with a field, which nothing would hear any more', async () => {
  const { n, made } = notifier({ record: false, replies: {} });
  n.observe(office({}, {}, [news('f')]));
  await tick();
  n.say(item({ kind: 'error' }), () => {});
  n.dispose();
  assert.deepEqual(
    made.map((x) => x.closed),
    [true, false],
  );
});

test('One let go to stay within the last few is taken down when it has a field', async () => {
  const { n, made } = notifier({ record: false, replies: {} });
  n.say(item({ kind: 'error' }), () => {});
  n.observe(office({}, {}, [news('f')]));
  await tick();
  const field = made[1];
  assert.equal(field.options.hasReply, true);
  for (let i = 0; i < LIVE_MAX - 1; i++) n.say(item({ kind: 'error' }), () => {});
  // The oldest of all, without one, is let go quietly as before.
  assert.deepEqual([made[0].closed, field.closed], [false, false]);
  n.say(item({ kind: 'error' }), () => {});
  assert.equal(field.closed, true, 'no field is left that nothing hears');
  assert.equal(made.filter((x) => x.closed).length, 1);
});

test('A reply that starts the app names its colleague; other launches do not', () => {
  const identifier = replyNotificationId('claude:abc-1');
  assert.deepEqual(replyAtLaunch({ identifier, userText: '계속' }), {
    sessionId: 'claude:abc-1',
    text: '계속',
  });
  // A click on it, someone else's notification, an ordinary start.
  assert.equal(replyAtLaunch({ identifier }), null);
  assert.equal(replyAtLaunch({ identifier: 'other', userText: 'x' }), null);
  assert.equal(replyAtLaunch({}), null);
  assert.equal(replyAtLaunch(undefined), null);
});

// --- Sending what was typed -----------------------------------------------------------------

/** A file of the app's folder, in memory. */
const memoryFile = (text: string | null = null) => {
  const file = { text, read: () => file.text, write: (next: string) => void (file.text = next) };
  return file;
};

function replies(options: {
  snapshot?: () => Snapshot | null;
  locked?: () => boolean;
  sendEnabled?: boolean;
  target?: Partial<TerminalTarget> | null;
  /** What the card's send does once `authorized` was asked; it may ask again (before Enter). */
  send?: (
    text: string,
    authorized: () => Promise<void>,
    signal: AbortSignal,
  ) => Promise<SendResult>;
  /** What an earlier run left. */
  file?: ReturnType<typeof memoryFile>;
  /** Whether its notification shows (it does); `null`: not known yet (`seen`). */
  shown?: boolean | null;
}) {
  const file = options.file ?? memoryFile();
  const shelf = new ReplyShelf(file);
  const sends: string[] = [];
  const read: string[] = [];
  const said: NotifyItem[] = [];
  const seen: ((shown: boolean) => void)[] = [];
  let kept = 0;
  /** What was already written down when the send began. */
  let onDisk = '';
  const flow = new NotifyReplies({
    snapshot: options.snapshot ?? (() => office()),
    locked: options.locked ?? (() => false),
    sendEnabled: async () => options.sendEnabled ?? true,
    target: async () => (options.target === undefined ? { canSend: true } : options.target) as any,
    send: async (_id, text, authorized, signal) => {
      onDisk = file.text ?? '';
      await authorized();
      sends.push(text);
      return options.send
        ? options.send(text, authorized, signal)
        : { status: 'sent', message: '보냈어요' };
    },
    read: async (id) => read.push(id),
    shelf,
    kept: () => kept++,
    say: (it, told) => {
      said.push(it);
      if (options.shown === null) seen.push(told);
      else told(options.shown ?? true);
    },
  });
  return { flow, shelf, file, sends, read, said, seen, kept: () => kept, onDisk: () => onDisk };
}
/** Any window, no card open. */
const ANY = [1, []] as const;
const waiting = (shelf: ReplyShelf) => shelf.hand(() => true).map((r) => [r.sessionId, r.text]);
/** What the outcome notification says first: how it went, and where the words are. */
const notSent = (place: 'card' | 'hidden' | 'gone') =>
  `${m().desktop.notify.replyNotSent} ${m().desktop.notify.replyKept[place]}`;

test('The field asks what the card goes by: sending on, and a target that takes input', async () => {
  assert.equal(await replies({}).flow.takes(ID), true);
  assert.equal(await replies({ sendEnabled: false }).flow.takes(ID), false);
  assert.equal(await replies({ target: { canSend: false } }).flow.takes(ID), false);
  assert.equal(await replies({ target: null }).flow.takes(ID), false);
});

test('A sent reply is quiet, marks the results read, and leaves nothing behind', async () => {
  const r = replies({});
  await r.flow.answer(ID, '이어서 해 주세요');
  assert.deepEqual(r.sends, ['이어서 해 주세요']);
  assert.deepEqual(r.read, [ID]);
  assert.deepEqual(r.said, []);
  assert.equal(r.kept(), 0);
  // Written down before it was tried, gone once sent.
  assert.match(r.onDisk(), /이어서 해 주세요/);
  assert.deepEqual(waiting(r.shelf), []);
  assert.equal(r.file.text, '[]');
});

test('An empty reply does nothing', async () => {
  const r = replies({});
  for (const text of ['', '  \n\t ']) await r.flow.answer(ID, text);
  assert.deepEqual([r.sends, r.said, r.file.text], [[], [], null]);
});

test('Not sent: says why in the card’s words, opens the card, and keeps the words, once', async () => {
  const t = m().desktop;
  const cases: [string, Parameters<typeof replies>[0], string, number][] = [
    ['locked', { locked: () => true }, t.notify.replyStop.locked, 0],
    [
      'off',
      { snapshot: () => office({ notifications: { ...finals, reply: false } }) },
      t.notify.replyStop.off,
      0,
    ],
    ['dialog', { snapshot: () => office({}, asking) }, t.terminal.notReady, 0],
    [
      'refused by the send',
      { send: async () => Promise.reject(new TerminalInputError(t.terminal.notOwner)) },
      t.terminal.notOwner,
      1,
    ],
    [
      'text in the agent’s box',
      { send: async () => ({ status: 'needs-confirm', draft: '쓰던 글', agent: 'Claude' }) as any },
      t.terminal.draft,
      1,
    ],
  ];
  for (const [name, options, reason, tried] of cases) {
    const r = replies(options);
    await r.flow.answer(ID, '이어서 해 주세요');
    assert.equal(r.sends.length, tried, name);
    assert.deepEqual(r.read, [], name);
    assert.equal(r.said.length, 1, name);
    assert.equal(r.said[0].body, `${notSent('card')}\n${reason}`, name);
    assert.equal(r.said[0].sessionId, ID, name);
    assert.equal(r.kept(), 1, name);
    assert.deepEqual(waiting(r.shelf), [[ID, '이어서 해 주세요']], name);
  }
});

test('Too long a reply is kept whole, under the card’s limit and words', async () => {
  const r = replies({});
  const long = '가'.repeat(REPLY_MAX + 1);
  await r.flow.answer(ID, long);
  assert.deepEqual(r.sends, []);
  assert.match(r.said[0].body, /4,000자 이하로 보내 주세요/);
  assert.deepEqual(waiting(r.shelf), [[ID, long]]);
  // At the limit it goes.
  await r.flow.answer(ID, '가'.repeat(REPLY_MAX));
  assert.equal(r.sends.length, 1);
});

test('An uncertain send says so, is not tried again, and keeps the words', async () => {
  const reason = m().desktop.terminal.unconfirmed('tmux');
  const r = replies({ send: async () => Promise.reject(new UnconfirmedSendError(reason)) });
  await r.flow.answer(ID, '이어서');
  assert.equal(r.sends.length, 1);
  const { replyMaybeSent, replyKept } = m().desktop.notify;
  assert.equal(r.said[0].body, `${replyMaybeSent} ${replyKept.card}\n${reason}`);
  assert.deepEqual(r.read, []);
  assert.deepEqual(waiting(r.shelf), [[ID, '이어서']]);
});

test('Looked at again right before typing: a lock or a dialog meanwhile stops it', async () => {
  for (const change of ['lock', 'dialog'] as const) {
    let looks = 0;
    // The first look passes; the send's own last word sees the change.
    const later = () => ++looks > 1;
    const r = replies(
      change === 'lock'
        ? { locked: later }
        : { snapshot: () => (looks++ ? office({}, asking) : office()) },
    );
    await r.flow.answer(ID, '이어서');
    assert.deepEqual(r.sends, [], change);
    assert.ok(r.said[0].body.startsWith(m().desktop.notify.replyNotSent), change);
    assert.equal(waiting(r.shelf).length, 1, change);
  }
});

test('With screen content hidden the outcome names no colleague and quotes no terminal', async () => {
  let hidden = false;
  const r = replies({
    snapshot: () => office({ privacy: hidden }),
    // Turned on while it was being sent.
    send: async () => {
      hidden = true;
      throw new TerminalInputError('백그라운드 세션 ‘비밀 작업’');
    },
  });
  await r.flow.answer(ID, '이어서');
  assert.equal(r.said[0].title, 'Claude');
  assert.equal(r.said[0].body, notSent('hidden'));
  // Typed while hidden: not sent, and that is why.
  const typed = replies({ snapshot: () => office({ privacy: true }) });
  await typed.flow.answer(ID, '이어서');
  assert.deepEqual(typed.sends, []);
  assert.match(typed.said[0].body, new RegExp(m().desktop.notify.replyStop.privacy));
});

test('A reply typed while the app was closed waits in the card and is never sent late', () => {
  const r = replies({});
  r.flow.missed(ID, '이어서');
  r.flow.missed(ID, '  ');
  assert.deepEqual(r.sends, []);
  assert.deepEqual(
    r.said.map((s) => s.body),
    [`${notSent('card')}\n${m().desktop.notify.replyStop.closed}`],
  );
  assert.deepEqual(waiting(r.shelf), [[ID, '이어서']]);
});

test('A reply that started the app is told once the office is there to say where it went', () => {
  for (const [latest, place] of [
    [office(), 'card'],
    [office({ privacy: true }), 'hidden'],
    [without(ID), 'gone'],
  ] as const) {
    let snapshot: Snapshot | null = null;
    const r = replies({ snapshot: () => snapshot });
    r.flow.missed(ID, '이어서');
    // Written down at once, and nothing said or handed out before that.
    assert.match(r.file.text!, /이어서/);
    r.flow.officeChanged();
    assert.deepEqual([r.said, r.flow.handOut(...ANY)], [[], []]);
    snapshot = latest;
    r.flow.officeChanged();
    r.flow.officeChanged();
    assert.deepEqual(
      r.said.map((s) => s.body),
      [`${notSent(place)}\n${m().desktop.notify.replyStop.closed}`],
    );
  }
});

test('A colleague no longer in the office gets nothing, though its terminal is still found', async () => {
  const gone = m().desktop.notify.replyStop.gone;
  // Left out before the reply; then between the first look and the send's own last word.
  for (const leaves of [0, 1]) {
    let looks = 0;
    let back = false;
    const r = replies({
      snapshot: () => (back || looks++ < leaves ? office() : without(ID)),
    });
    await r.flow.answer(ID, '이어서');
    assert.deepEqual([r.sends, r.read], [[], []]);
    // Its own words, no one's name, and a click that opens the office, not another card.
    assert.deepEqual(
      r.said.map((s) => [s.title, s.body, s.sessionId]),
      [[m().desktop.notify.summaryTitle, `${notSent('gone')}\n${gone}`, undefined]],
    );
    // In no one's box meanwhile, and not lost: in its own once it is back.
    assert.deepEqual([r.flow.handOut(...ANY), r.kept()], [[], 0]);
    back = true;
    r.flow.officeChanged();
    assert.equal(r.kept(), 1);
    assert.deepEqual(
      r.flow.handOut(...ANY).map((x) => [x.id, x.text]),
      [[ID, '이어서']],
    );
  }
  // No office read at all: the same.
  const none = replies({ snapshot: () => null });
  await none.flow.answer(ID, '이어서');
  assert.deepEqual(none.sends, []);
  assert.equal(none.said[0].body, `${notSent('gone')}\n${gone}`);
  assert.deepEqual(waiting(none.shelf), [[ID, '이어서']]);
});

test('While screen content is hidden the words stay out of every chat box, until it is not', async () => {
  let privacy = true;
  const r = replies({ snapshot: () => office({ privacy }) });
  await r.flow.answer(ID, '비밀 답장');
  assert.equal(r.said[0].body, `${notSent('hidden')}\n${m().desktop.notify.replyStop.privacy}`);
  r.flow.officeChanged();
  assert.deepEqual([r.flow.handOut(...ANY), r.kept()], [[], 0]);
  privacy = false;
  r.flow.officeChanged();
  assert.equal(r.kept(), 1, 'windows are told again');
  assert.deepEqual(
    r.flow.handOut(...ANY).map((x) => [x.id, x.text]),
    [[ID, '비밀 답장']],
  );
});

test('A window that took a reply is left to it for a while, then the windows are told again', async () => {
  const r = replies({ locked: () => true });
  await r.flow.answer(ID, '이어서');
  const now = Date.now();
  assert.equal(r.flow.handOut(...ANY, now).length, 1);
  const told = r.kept();
  r.flow.officeChanged(now + SHELF_LEASE_MS - 1);
  assert.equal(r.kept(), told, 'not on every change of the office');
  r.flow.officeChanged(now + SHELF_LEASE_MS);
  assert.equal(r.kept(), told + 1);
});

test('A run that ends while a reply is on its way: the next one says it may have gone, once', async () => {
  const { replyMaybeSent, replyKept, replyStop: why } = m().desktop.notify;
  // Quit or crashed in the middle of a send that never answered.
  const first = replies({ send: () => new Promise(() => {}) });
  void first.flow.answer(ID, '이어서');
  await tick();
  assert.equal(first.sends.length, 1);
  first.flow.officeChanged();
  assert.deepEqual([first.said, first.flow.handOut(...ANY)], [[], []], 'not while it is under way');
  // The next run, once the office is there. In no chat box before it is said.
  let snapshot: Snapshot | null = null;
  const next = replies({ snapshot: () => snapshot, file: memoryFile(first.file.text) });
  assert.deepEqual(waiting(next.shelf), []);
  snapshot = office();
  next.flow.officeChanged();
  next.flow.officeChanged();
  assert.deepEqual(
    next.said.map((s) => [s.body, s.sessionId]),
    [[`${replyMaybeSent} ${replyKept.card}\n${why.interrupted}`, ID]],
  );
  assert.deepEqual(next.sends, [], 'never sent again on its own');
  assert.deepEqual(
    next.flow.handOut(...ANY).map((x) => x.text),
    ['이어서'],
  );
  // Said for good: the run after that has nothing to tell.
  const after = replies({ file: memoryFile(next.file.text) });
  after.flow.officeChanged();
  assert.deepEqual(after.said, []);
});

test('Its mark stays until the notification really showed: a run that ends first leaves it to the next', async () => {
  const maybe = async () => Promise.reject(new UnconfirmedSendError('모름'));
  const refused = async () => Promise.reject(new TerminalInputError('거절'));
  const t = m().desktop.notify;
  for (const [send, tell, words] of [
    [maybe, 'maybe', t.replyMaybeSent],
    [refused, 'not', t.replyNotSent],
  ] as const) {
    const r = replies({ send, shown: null });
    await r.flow.answer(ID, '이어서');
    assert.equal(r.said.length, 1);
    // Put up, not shown yet: in no chat box, where it would look like any draft; said once.
    r.flow.officeChanged();
    assert.deepEqual([r.said.length, r.flow.handOut(...ANY), r.kept()], [1, [], 0], tell);
    assert.equal(JSON.parse(r.file.text!)[0].tell, tell);
    // The app went before it showed: the next run says it.
    const next = replies({ file: memoryFile(r.file.text) });
    next.flow.officeChanged();
    assert.equal(next.said.length, 1, tell);
    assert.ok(next.said[0].body.startsWith(words), tell);
    // Shown: told for good, and off to the chat box as a plain draft.
    r.seen[0](true);
    assert.equal(r.kept(), 1);
    assert.equal(JSON.parse(r.file.text!)[0].tell, undefined);
    const [given] = r.flow.handOut(...ANY);
    assert.deepEqual([given.text, 'tell' in given], ['이어서', false]);
  }
});

test('No notification can show: the words go to the chat box all the same, and the card says it', async () => {
  const r = replies({
    send: async () => Promise.reject(new UnconfirmedSendError('모름')),
    shown: false,
  });
  await r.flow.answer(ID, '이어서');
  assert.equal(r.kept(), 1, 'not locked away');
  // Not said again and again while no window took it.
  r.flow.officeChanged();
  assert.equal(r.said.length, 1);
  // Not in a chat box yet when the app goes: still untold for the next run.
  assert.equal(JSON.parse(r.file.text!)[0].tell, 'maybe');
  const [given] = r.flow.handOut(...ANY);
  assert.deepEqual([given.id, given.text, given.tell], [ID, '이어서', 'maybe']);
  r.shelf.drop(given.key);
  assert.equal(r.file.text, '[]');
});

test('A notification that cannot even be put up locks nothing away', async () => {
  const shelf = new ReplyShelf(memoryFile());
  let kept = 0;
  const flow = new NotifyReplies({
    snapshot: () => office(),
    locked: () => true,
    sendEnabled: async () => true,
    target: async () => null,
    send: async () => ({ status: 'sent', message: '' }),
    read: async () => undefined,
    shelf,
    kept: () => kept++,
    say: () => {
      throw new Error('no notifications');
    },
  });
  await flow.answer(ID, '이어서');
  assert.equal(kept, 1);
  assert.equal(flow.handOut(...ANY)[0].tell, 'not');
});

test('Nothing waiting: a window that asks costs no look at the office; else one model for all', async () => {
  let looks = 0;
  let models = 0;
  const all = office();
  // Read once by each model built (and by nothing else in a hand-out).
  const notices = all.notices;
  Object.defineProperty(all, 'notices', { get: () => (models++, notices) });
  const r = replies({ snapshot: () => (looks++, all), locked: () => true });
  const open = all.sessions.slice(0, 5).map((s) => ({ window: 1, card: s.id, focused: false }));
  assert.deepEqual(r.flow.handOut(1, open), []);
  assert.equal(looks, 0);
  await r.flow.answer(ID, '하나');
  await r.flow.answer(ID, '둘');
  models = 0;
  assert.equal(r.flow.handOut(1, open).length, 2);
  assert.equal(models, 1);
});

test('Quitting waits for a reply on its way, but not for long', async () => {
  // Ends in time: gone from the file, nothing to tell.
  let end = (_: SendResult) => {};
  const quick = replies({ send: () => new Promise((done) => (end = done)) });
  void quick.flow.answer(ID, '이어서');
  await tick();
  let closed = false;
  const closing = quick.flow.close(60_000).then(() => (closed = true));
  await tick();
  assert.equal(closed, false);
  end({ status: 'sent', message: '보냈어요' });
  await closing;
  assert.deepEqual([quick.file.text, quick.read], ['[]', [ID]]);
  // Takes longer: quitting goes on, and the file still says it may have gone.
  const slow = replies({ send: () => new Promise(() => {}) });
  void slow.flow.answer(ID, '이어서');
  await tick();
  await slow.flow.close(5);
  assert.equal(JSON.parse(slow.file.text!)[0].tell, 'maybe');
  assert.ok(NOTIFY_REPLY_QUIT_MS <= 10_000);
  // Nothing on its way: at once.
  await replies({}).flow.close(60_000);
});

test('While quitting nothing more is typed, and the next run tells how it went', async () => {
  const { replyMaybeSent, replyNotSent } = m().desktop.notify;
  const told = (text: string | null) => {
    const next = replies({ file: memoryFile(text) });
    next.flow.officeChanged();
    return next.said.map((s) => s.body.split(' 쓴 글은')[0]);
  };
  // Not typed yet (a session being woken): the send's last word stops it.
  let go = () => {};
  let typed = false;
  const waking = replies({
    send: async (_text, authorized) => {
      await new Promise<void>((done) => (go = done));
      await authorized();
      typed = true;
      return { status: 'sent', message: '보냈어요' };
    },
  });
  void waking.flow.answer(ID, '이어서');
  await tick();
  const closing = waking.flow.close(60_000);
  go();
  await closing;
  assert.equal(typed, false);
  assert.deepEqual(waking.said, [], 'a notification now would go with the app');
  assert.deepEqual(told(waking.file.text), [replyNotSent]);
  // Not known.
  let fail = (_: Error) => {};
  const unknown = replies({ send: () => new Promise((_ok, no) => (fail = no)) });
  void unknown.flow.answer(ID, '이어서');
  await tick();
  const ending = unknown.flow.close(60_000);
  fail(new UnconfirmedSendError('모름'));
  await ending;
  assert.deepEqual(told(unknown.file.text), [replyMaybeSent]);
  // Typed after quitting began: never tried.
  const late = replies({});
  await late.flow.close();
  await late.flow.answer(ID, '이어서');
  assert.deepEqual([late.sends, late.said], [[], []]);
  assert.deepEqual(told(late.file.text), [replyNotSent]);
});

test('Quitting gives up on waking an asleep colleague: nothing was sent, and nothing starts', async () => {
  const asleep = { id: 'ao-1', nativeId: 'n', cwd: '/work/app' } as unknown as SleptSession;
  let started = 0;
  /** The app's own wake-and-send, with an agent that never takes input. */
  const waking = (wake: WakeSendDeps['wake']) =>
    replies({
      send: (_text, authorized, signal) =>
        wakeAndSend(asleep, {
          hidden: () => false,
          enabled: () => true,
          cancelled: () => signal.aborted,
          stillAsleep: () => true,
          coming: () => true,
          wake,
          ready: async () => false,
          deliver: async () => {
            await authorized();
            throw new Error('typed after all');
          },
          wait: (ms) => new Promise((done) => setTimeout(done, ms)),
        }),
    });
  let start = () => {};
  const cases: WakeSendDeps['wake'][] = [
    // Woken, its agent not ready yet.
    async () => 'ao-9',
    // Still queued behind another launch, which ends after the person pressed quit.
    (_record, stillWanted) =>
      new Promise((done) => {
        start = () => {
          if (stillWanted()) started++;
          done(null);
        };
      }),
  ];
  for (const wake of cases) {
    const r = waking(wake);
    void r.flow.answer(ID, '이어서');
    await tick();
    const began = Date.now();
    await r.flow.close(5_000);
    assert.ok(Date.now() - began < 4_000, 'given up, not waited out');
    assert.equal(JSON.parse(r.file.text!)[0].tell, 'not');
  }
  start();
  assert.equal(started, 0);
});

test('The window with the colleague’s card open takes its reply, the focused one first', async () => {
  const at = (window: number, card: string, focused = false) => ({ window, card, focused });
  // No card open: any window. Another colleague's card does not count.
  assert.equal(takesKept([], 1, ID), true);
  assert.equal(takesKept([at(2, 'demo:1', true)], 1, ID), true);
  // The hidden big office (1) leaves it to the card window (2).
  assert.equal(takesKept([at(2, ID)], 1, ID), false);
  assert.equal(takesKept([at(2, ID)], 2, ID), true);
  // Both show it: the one being typed in, else the first named (a card window).
  assert.equal(takesKept([at(2, ID), at(1, ID, true)], 1, ID), true);
  assert.equal(takesKept([at(2, ID), at(1, ID, true)], 2, ID), false);
  assert.equal(takesKept([at(2, ID), at(1, ID)], 2, ID), true);
  // Asked by the wrong window, it is not taken out of the right one's reach.
  const r = replies({ locked: () => true, snapshot: () => twoRuns() });
  await r.flow.answer(ID, '이어서');
  // The card was opened at an earlier run of the same colleague.
  const open = [at(2, OLD, true)];
  assert.deepEqual(r.flow.handOut(1, open), []);
  assert.equal(r.flow.handOut(2, open).length, 1);
});

// --- The shelf ------------------------------------------------------------------------------

test('A kept reply goes to one window at a time, until that window has it', () => {
  const shelf = new ReplyShelf(memoryFile());
  const any = () => true;
  const key = shelf.hold(ID, '하나', 'maybe');
  assert.deepEqual(shelf.hand(any, 0), [], 'still being sent');
  shelf.keep(key);
  // One that may not go yet is not taken by the window that asked.
  assert.deepEqual(
    shelf.hand(() => false, 1000),
    [],
  );
  assert.equal(shelf.due(any, 1000).length, 1);
  assert.equal(shelf.hand(any, 1000).length, 1);
  assert.equal(shelf.hand(any, 1000 + SHELF_LEASE_MS - 1).length, 0, 'another window took it');
  // That window never said it kept it.
  assert.equal(shelf.hand(any, 1000 + SHELF_LEASE_MS).length, 1);
  shelf.drop(key);
  assert.deepEqual(shelf.hand(any, Infinity), []);
});

test('A reply is kept for 30 days at most, then gone from the file', () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(SHELF_KEEP_MS, 30 * day);
  const start = 1_000 * day;
  const file = memoryFile();
  const shelf = new ReplyShelf(file, start);
  shelf.keep(shelf.hold(ID, '먼저', 'maybe', start));
  shelf.hold(ID, '나중', 'not', start + day);
  shelf.expire(start + SHELF_KEEP_MS - 1);
  assert.equal(JSON.parse(file.text!).length, 2);
  // While the app runs. Told about or not makes no difference.
  shelf.expire(start + SHELF_KEEP_MS);
  assert.deepEqual(
    JSON.parse(file.text!).map((r: { text: string }) => r.text),
    ['나중'],
  );
  // While it was closed: gone at the next start, before anything is told or handed out.
  const next = new ReplyShelf(file, start + day + SHELF_KEEP_MS);
  assert.deepEqual([next.untold(), file.text], [[], '[]']);
});

test('A kept reply without a time counts from when it is first read, not from each start', () => {
  const start = Date.now();
  const row = { key: 'k', sessionId: ID, text: '예전 글' };
  // A time yet to come (the clock was set back) is no time either.
  const file = memoryFile(JSON.stringify([row, { ...row, key: 'l', at: start * 2 }]));
  const first = new ReplyShelf(file, start);
  assert.equal(first.due(() => true, start).length, 2);
  assert.deepEqual(
    JSON.parse(file.text!).map((r: { at: number }) => r.at),
    [start, start],
  );
  assert.equal(new ReplyShelf(file, start + SHELF_KEEP_MS - 1).due(() => true).length, 2);
  assert.equal(new ReplyShelf(file, start + SHELF_KEEP_MS).due(() => true).length, 0);
});

test('One whose colleague never comes back goes as the office goes on, and the words say so', async () => {
  const r = replies({ snapshot: () => without(ID) });
  await r.flow.answer(ID, '이어서');
  assert.match(r.said[0].body, /다시 보일 때까지 보관했다가\(최대 30일\)/);
  const typed = JSON.parse(r.file.text!)[0].at as number;
  r.flow.officeChanged(typed + SHELF_KEEP_MS - 1);
  assert.equal(JSON.parse(r.file.text!).length, 1);
  r.flow.officeChanged(typed + SHELF_KEEP_MS);
  assert.equal(r.file.text, '[]');
  assert.equal(r.said.length, 1, 'quietly');
});

test('A quit or a crash in the middle of a send leaves the words for the next run', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'office-shelf-'));
  try {
    const name = 'notification-replies.json';
    const before = new ReplyShelf(sleepFile(dir, name));
    before.hold(ID, '보내던 글', 'maybe');
    const sent = before.hold(ID, '보낸 글', 'maybe');
    before.drop(sent);
    assert.deepEqual(readdirSync(dir), [name]);
    // Only this user reads what was typed.
    if (process.platform !== 'win32')
      assert.equal(statSync(path.join(dir, name)).mode & 0o777, 0o600);
    // In no chat box until it was told about: there it would look like any draft.
    const next = new ReplyShelf(sleepFile(dir, name));
    assert.deepEqual(waiting(next), []);
    assert.deepEqual(
      next.untold().map((x) => [x.sessionId, x.text, x.tell]),
      [[ID, '보내던 글', 'maybe']],
    );
    next.keep(next.untold()[0].key);
    const later = new ReplyShelf(sleepFile(dir, name));
    assert.deepEqual([later.untold(), waiting(later)], [[], [[ID, '보내던 글']]]);
    // A damaged file starts empty, and other shapes are left out.
    writeFileSync(path.join(dir, name), '{"half":');
    assert.deepEqual(waiting(new ReplyShelf(sleepFile(dir, name))), []);
    writeFileSync(path.join(dir, name), '[null,{"key":1},{"key":"k","sessionId":"s","text":"t"}]');
    assert.deepEqual(waiting(new ReplyShelf(sleepFile(dir, name))), [['s', 't']]);
    assert.match(readFileSync(path.join(dir, name), 'utf8'), /"k"/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('A shelf that cannot be written still holds the words for the card', () => {
  const error = console.error;
  console.error = () => {};
  try {
    const shelf = new ReplyShelf({
      read: () => null,
      write: () => {
        throw new Error('ENOSPC');
      },
    });
    shelf.keep(shelf.hold(ID, '하나', 'maybe'));
    assert.deepEqual(waiting(shelf), [[ID, '하나']]);
  } finally {
    console.error = error;
  }
});
