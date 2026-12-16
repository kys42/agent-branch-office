import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { callsSince, isVeiled } from '../src/shared/veil.js';
import {
  buildOfficeModel,
  petSummary,
  PET_FRESH_MS,
  projectVeilIds,
  veilToggle,
  waitingAmong,
  zoneVeilIds,
} from '../src/shared/office-model.js';
import type { OfficeNotice, Session, Snapshot } from '../src/shared/types.js';
import { projectKey } from '../src/shared/office.js';
const now = Date.now();
const hiddenAt = now - 10 * 60_000;
const make = (id: string, patch: Partial<Session> = {}): Session => ({
  ...demoSnapshot().sessions[0],
  id,
  nativeId: id,
  status: 'idle',
  updatedAt: now - 20 * 60_000,
  events: [],
  activity: { text: '예전 답변', kind: 'reply', at: now - 30 * 60_000 },
  runtime: undefined,
  taskStartedAt: undefined,
  resident: undefined,
  archived: false,
  pinned: false,
  actor: undefined,
  attachedTo: undefined,
  hiddenAt: undefined,
  relation: { kind: 'root', parentNativeId: null, source: 'fixture' },
  zone: 'office',
  ...patch,
});
const notice = (sessionId: string, patch: Partial<OfficeNotice> = {}): OfficeNotice => ({
  id: `${sessionId}::${Math.random()}`,
  sessionId,
  eventId: 'e',
  kind: 'reply',
  phase: 'final',
  text: '결과',
  at: now,
  receivedAt: now,
  version: 'v',
  seenAt: null,
  viewedAt: null,
  dismissedAt: null,
  resolvedAt: null,
  bootstrap: false,
  ...patch,
});
const snap = (sessions: Session[], notices: OfficeNotice[] = []): Snapshot => ({
  ...demoSnapshot(),
  sessions,
  notices,
});

test('a hidden colleague stays hidden until their next public conversation', () => {
  const s = make('a', { hiddenAt });
  assert.equal(isVeiled([s], []), true);
  assert.equal(isVeiled([s], [notice('a', { at: hiddenAt - 1000 })]), true, 'older news');
  assert.equal(isVeiled([s], [notice('a', { kind: 'request', at: hiddenAt + 1 })]), false);
  const replied = make('a', { hiddenAt, activity: { text: '새 답', kind: 'reply', at: now } });
  assert.equal(isVeiled([replied], []), false, 'a newer reply brings them back');
  const busy = make('a', { hiddenAt, activity: { text: '기록 상태', kind: 'status', at: now } });
  assert.equal(isVeiled([busy], []), true, 'tool activity alone is not a conversation');
  assert.equal(isVeiled([make('a')], []), false, 'never hidden');
  const other = make('b', { activity: { text: '새 요청', kind: 'request', at: now } });
  assert.equal(isVeiled([s, other], []), false, 'any persona member talking counts');
});

test('the model takes hidden colleagues out of scenes and the pet, never the roster', () => {
  const a = make('a', { officeSeat: 0, hiddenAt });
  const b = make('b', { officeSeat: 1 });
  const model = buildOfficeModel(snap([a, b]), now);
  assert.deepEqual(
    model.scene.map((s) => s.id),
    ['b'],
  );
  assert.deepEqual(
    model.veiled.map((v) => v.session.id),
    ['a'],
  );
  assert.equal(model.seats.length, 2, 'lists still know about everyone');
  assert.equal(model.lead?.session.id, 'b');
  assert.equal(model.counts.resting, 1);
});

test('only a question asked after the hiding brings a waiting colleague back (#540)', () => {
  // A question already waiting when the person hid them (a stale dialog) stays hidden.
  const stale = make('c', { officeSeat: 0, hiddenAt, status: 'call' });
  const asked = notice('c', { kind: 'attention', phase: undefined, at: hiddenAt - 60_000 });
  const old = buildOfficeModel(snap([stale], [asked]), now);
  assert.deepEqual(
    old.veiled.map((v) => v.session.id),
    ['c'],
  );
  assert.equal(old.view('c')?.needsPerson, true, 'still waiting, just out of the scenes');
  assert.deepEqual(old.scene, []);
  assert.equal(old.counts.attention, 0, 'a hidden call is not counted');
  assert.equal(old.lead, undefined);
  // A new question after the hiding: back at once, through its notice…
  const again = notice('c', { kind: 'attention', phase: undefined, at: hiddenAt + 1 });
  assert.equal(buildOfficeModel(snap([stale], [asked, again]), now).veiled.length, 0);
  // …or its waiting state recorded after the hiding, notice or not.
  const fresh = { ...stale, updatedAt: hiddenAt + 1 };
  assert.equal(buildOfficeModel(snap([fresh]), now).veiled.length, 0);
  // A scheduled run's new question needs the person too.
  const cron = make('cron', { hiddenAt, origin: { kind: 'scheduled', source: 'fixture' } });
  assert.equal(
    isVeiled(
      [cron],
      [notice('cron', { kind: 'error', phase: undefined, background: true, at: hiddenAt + 1 })],
    ),
    false,
  );
  assert.equal(callsSince([stale], [asked], hiddenAt), false);
  assert.equal(callsSince([stale], [again], hiddenAt), true);
});

test('a permission prompt seen live after the hiding brings them back, record unchanged', () => {
  // The record (updatedAt) is from before the hiding; the running process was seen waiting
  // after it (applyLiveWait stamps runtime.at).
  const live = make('p', {
    officeSeat: 0,
    hiddenAt,
    status: 'call',
    updatedAt: hiddenAt - 60_000,
    runtime: { phase: 'needs-input', at: hiddenAt + 5_000, evidence: 'observed', reason: '권한' },
  });
  assert.equal(callsSince([live], [], hiddenAt), true);
  assert.equal(buildOfficeModel(snap([live]), now).veiled.length, 0);
  // Seen live before the hiding too: still the old question.
  const old = { ...live, runtime: { ...live.runtime!, at: hiddenAt - 5_000 } };
  assert.equal(buildOfficeModel(snap([old]), now).veiled.length, 1);
  // Nobody knows when it began: shown, rather than a new question kept out of sight.
  const unknown = { ...live, updatedAt: Number.NaN, runtime: undefined };
  assert.equal(callsSince([unknown], [], hiddenAt), true);
});

test('a helper brings its hidden colleague back only with a question asked after the hiding', () => {
  const host = make('h', { officeSeat: 0, hiddenAt });
  const helper = make('x', {
    relation: { kind: 'subagent', parentNativeId: 'h', source: 'fixture' },
    parentId: 'h',
    status: 'work',
    updatedAt: now - 5_000,
  });
  const quiet = buildOfficeModel(snap([host, helper]), now);
  assert.deepEqual(quiet.scene, [], 'a hidden host takes its helper desks with it');
  // Its error was there before the hiding: host and helper stay hidden.
  const before = notice('x', {
    kind: 'error',
    phase: undefined,
    background: true,
    at: hiddenAt - 1,
  });
  const stale = buildOfficeModel(
    snap([host, { ...helper, status: 'error', updatedAt: hiddenAt - 1 }], [before]),
    now,
  );
  assert.deepEqual(stale.scene, []);
  assert.equal(stale.view('h')?.needsPerson, true);
  // A new error after the hiding brings both back.
  const asking = buildOfficeModel(
    snap(
      [host, { ...helper, status: 'error' }],
      [notice('x', { kind: 'error', phase: undefined, background: true, at: hiddenAt + 1 })],
    ),
    now,
  );
  assert.deepEqual(asking.scene.map((s) => s.id).sort(), ['h', 'x']);
  assert.equal(asking.view('h')?.needsPerson, true, 'no hide button for a host whose helper asks');
  assert.equal(quiet.view('h')?.needsPerson, false);
});

test("the window title's unread count leaves out hidden colleagues' own news", () => {
  const a = make('a', { officeSeat: 0, hiddenAt });
  const b = make('b', { officeSeat: 1 });
  const news = [
    notice('a', { at: hiddenAt - 1000 }),
    notice('b', { at: hiddenAt - 1000 }),
    notice('b', { at: hiddenAt - 500 }),
  ];
  assert.equal(buildOfficeModel(snap([a, b], news), now).unread, 2);
  const counted = { ...snap([a, b], news), noticeStats: { unread: 10, total: 40 } };
  assert.equal(buildOfficeModel(counted, now).unread, 9, 'the exact count, minus the hidden');
  assert.equal(buildOfficeModel(snap([{ ...a, hiddenAt: null }, b], news), now).unread, 3);
  // The collector's exact per-session counts: a hidden colleague's 1000 unread are not carried
  // (the snapshot holds a bounded part) but still leave the title whole.
  const exact = {
    ...snap([a, b], news),
    noticeStats: { unread: 1002, total: 3000, unreadBy: { a: 1000, b: 2 } },
  };
  assert.equal(buildOfficeModel(exact, now).unread, 2);
  const persona = make('p2', {
    officeSeat: 2,
    hiddenAt,
    resident: { sessionIds: ['p2', 'p3'] } as Session['resident'],
  });
  const runs = {
    ...snap([persona, b], news),
    noticeStats: { unread: 1010, total: 3000, unreadBy: { p2: 4, p3: 1000, b: 6 } },
  };
  assert.equal(buildOfficeModel(runs, now).unread, 6, 'every run of a hidden persona');
});

test('a helper hidden on its own leaves its host and siblings in place (#35)', () => {
  const host = make('h', { officeSeat: 0 });
  const helper = (id: string, patch: Partial<Session> = {}) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'h', source: 'fixture' },
      parentId: 'h',
      status: 'work',
      updatedAt: now - 5_000,
      activity: { text: '조사 중', kind: 'progress', at: now - 5_000 },
      ...patch,
    });
  const model = buildOfficeModel(snap([host, helper('x', { hiddenAt }), helper('y')]), now);
  assert.deepEqual(model.scene.map((s) => s.id).sort(), ['h', 'y']);
  assert.deepEqual(
    model.veiledHelpers.map((v) => v.session.id),
    ['x'],
  );
  assert.deepEqual(model.veiled, [], 'the host itself is not hidden');
  assert.equal(model.counts.working, 1, 'the hidden helper is not counted');
  assert.equal(model.view('x')?.veiled, true);
  // Its own next conversation brings it back, like any lone desk.
  const back = buildOfficeModel(
    snap(
      [host, helper('x', { hiddenAt }), helper('y')],
      [notice('x', { kind: 'reply', background: true, at: now })],
    ),
    now,
  );
  assert.deepEqual(back.veiledHelpers, []);
  // A fresh result from a hidden helper never takes over the pet.
  const quiet = helper('x', { hiddenAt });
  assert.equal(
    petSummary(
      buildOfficeModel(
        snap([host, quiet], [notice('x', { at: hiddenAt - 1, receivedAt: now - 1 })]),
        now,
      ),
    ).speaker,
    undefined,
  );
  // Hiding the host still hides every helper; restoring it keeps one hidden on its own.
  const both = buildOfficeModel(
    snap([make('h', { officeSeat: 0, hiddenAt }), helper('x', { hiddenAt }), helper('y')]),
    now,
  );
  assert.deepEqual(both.scene, []);
  assert.deepEqual(both.veiledHelpers, [], 'listed under its host while that is hidden');
  // A helper that asks for the person is shown even if hidden, and offers no hide button.
  const asking = buildOfficeModel(snap([host, helper('x', { hiddenAt, status: 'call' })]), now);
  assert.deepEqual(asking.scene.map((s) => s.id).sort(), ['h', 'x']);
  assert.equal(asking.view('x')?.needsPerson, true);
  // A sibling calling shows the host, yet a helper hidden on its own stays hidden and listed.
  const sibling = buildOfficeModel(
    snap([
      make('h', { officeSeat: 0, hiddenAt }),
      helper('x', { hiddenAt }),
      helper('y', { status: 'call' }),
    ]),
    now,
  );
  assert.deepEqual(sibling.scene.map((s) => s.id).sort(), ['h', 'y']);
  assert.deepEqual(
    sibling.veiledHelpers.map((v) => v.session.id),
    ['x'],
  );
  // Bring-everyone-back includes helpers hidden on their own.
  assert.deepEqual(model.hiddenSessionIds, ['x']);
  // Hidden on its own with a question from before the hiding: the host is not waiting for it,
  // and hiding the project counts nobody waiting (#540).
  const stale = buildOfficeModel(
    snap([host, helper('x', { hiddenAt, status: 'call', updatedAt: hiddenAt - 1_000 })]),
    now,
  );
  assert.equal(stale.view('x')?.veiled, true);
  assert.equal(stale.view('h')?.needsPerson, false, 'no call from a helper hidden on its own');
  assert.equal(stale.counts.attention, 0);
  assert.equal(waitingAmong(stale, ['h', 'x']), 0);
  assert.deepEqual(zoneVeilIds(stale, ['h']), ['h']);
  // The same helper asking after the hiding is back, and its host waits through it.
  const fresh = buildOfficeModel(
    snap([host, helper('x', { hiddenAt, status: 'call', updatedAt: hiddenAt + 1_000 })]),
    now,
  );
  assert.equal(fresh.view('h')?.needsPerson, true);
  assert.ok(waitingAmong(fresh, ['h']) >= 1);
});

test('a just-arrived result turns the collapsed pet into its colleague', () => {
  const a = make('a', { officeSeat: 0 });
  const b = make('b', { officeSeat: 1 });
  const calm = buildOfficeModel(snap([a, b]), now);
  assert.equal(petSummary(calm).speaker, undefined);
  const fresh = notice('b', { receivedAt: now - 10_000 });
  const pet = petSummary(buildOfficeModel(snap([a, b], [fresh]), now));
  assert.equal(pet.speaker?.notice.id, fresh.id);
  assert.equal(pet.lead?.session.id, 'b');
  const newer = notice('a', { receivedAt: now - 1_000 });
  assert.equal(
    petSummary(buildOfficeModel(snap([a, b], [fresh, newer]), now)).speaker?.view.session.id,
    'a',
  );
  // Late-collected older events: the latest receipt wins, even within one colleague.
  const late = notice('b', { at: now - 60_000, receivedAt: now - 500 });
  const early = notice('a', { at: now - 1_000, receivedAt: now - 5_000 });
  const mine = notice('b', { at: now - 2_000, receivedAt: now - 9_000 });
  assert.equal(
    petSummary(buildOfficeModel(snap([a, b], [late, early, mine]), now)).speaker?.notice.id,
    late.id,
  );
  for (const stale of [
    notice('b', { receivedAt: now - PET_FRESH_MS - 1 }),
    notice('b', { bootstrap: true }),
    notice('b', { dismissedAt: now }),
    notice('b', { seenAt: now }),
    notice('b', { kind: 'progress', phase: 'commentary' }),
  ])
    assert.equal(petSummary(buildOfficeModel(snap([a, b], [stale]), now)).speaker, undefined);
  const hidden = make('b', { officeSeat: 1, hiddenAt: now + 1 });
  assert.equal(
    petSummary(buildOfficeModel(snap([a, hidden], [notice('b', { at: now - 1 })]), now)).speaker,
    undefined,
    'a hidden colleague does not take over the pet',
  );
});

test('only a real next conversation brings them back, not chatter or background runs', () => {
  const s = make('a', { hiddenAt });
  const progress = notice('a', { kind: 'progress', phase: 'commentary', at: now });
  assert.equal(isVeiled([s], [progress]), true, 'progress notes do not end the hiding');
  const working = make('a', { hiddenAt, activity: { text: '진행', kind: 'progress', at: now } });
  assert.equal(isVeiled([working], []), true);
  assert.equal(isVeiled([s], [notice('a', { background: true })]), true, 'background final');
  assert.equal(isVeiled([s], [notice('a')]), false, 'a final answer');
  // A persona's scheduled run answering does not count; its interactive session does.
  const cron = make('cron', {
    actor: { id: 'butler', name: '집사', source: 'fixture' } as Session['actor'],
    origin: { kind: 'scheduled', source: 'fixture' },
    activity: { text: '정기 보고', kind: 'reply', at: now },
  });
  assert.equal(isVeiled([s, cron], [notice('cron')]), true);
  // A helper shown at its own desk (no parent in view) returns on its own conversation.
  const loneHelper = make('h', {
    hiddenAt,
    relation: { kind: 'subagent', parentNativeId: 'gone', source: 'fixture' },
    activity: { text: '새 요청', kind: 'request', at: now },
  });
  assert.equal(isVeiled([loneHelper], []), false);
  // …also through its notices, which the store files as background.
  const loneQuiet = {
    ...loneHelper,
    activity: { text: '진행', kind: 'progress' as const, at: now },
  };
  assert.equal(isVeiled([loneQuiet], [notice('h', { kind: 'request', background: true })]), false);
  const returned = make('a', { hiddenAt, returnedAt: now });
  assert.equal(isVeiled([returned], []), false, 'bringing them back to the office shows them');
});

test('bring-everyone-back covers every hidden session, shown or not', () => {
  const caller = make('c', { officeSeat: 0, hiddenAt, status: 'call' });
  const quiet = make('q', { officeSeat: 1, hiddenAt });
  const model = buildOfficeModel(snap([caller, quiet]), now);
  // The caller was already waiting when hidden (its record is older): it stays hidden too.
  assert.deepEqual(
    model.veiled.map((v) => v.session.id),
    ['c', 'q'],
  );
  assert.deepEqual(model.hiddenSessionIds.sort(), ['c', 'q']);
});

test('the pet prefers a question, skips opened news, and lets go once closed', () => {
  const a = make('a', { officeSeat: 0 });
  const b = make('b', { officeSeat: 1 });
  const reply = notice('a', { receivedAt: now - 1_000 });
  const question = notice('b', {
    kind: 'attention',
    phase: undefined,
    receivedAt: now - 20_000,
  });
  assert.equal(
    petSummary(buildOfficeModel(snap([a, b], [reply, question]), now)).speaker?.notice.id,
    question.id,
    'a question beats a newer result',
  );
  const opened = notice('a', { viewedAt: now - 500 });
  assert.equal(petSummary(buildOfficeModel(snap([a, b], [opened]), now)).speaker, undefined);
  // Closing the bubble the pet spoke releases it (no silent speaking state).
  const closed = { ...reply, dismissedAt: now };
  const pet = petSummary(buildOfficeModel(snap([a, b], [closed]), now));
  assert.equal(pet.speaker, undefined);
  assert.equal(pet.lead?.session.id, 'a', 'back to the usual representative');
  // Two results in a row: closing the newest does not replay the older one.
  const first = notice('a', { receivedAt: now - 30_000 });
  const second = notice('a', { receivedAt: now - 2_000, dismissedAt: now });
  assert.equal(petSummary(buildOfficeModel(snap([a, b], [first, second]), now)).speaker, undefined);
  const read = { ...second, dismissedAt: null, seenAt: now };
  assert.equal(
    petSummary(buildOfficeModel(snap([a, b], [first, read]), now)).speaker,
    undefined,
    'reading the newest does not replay the older one either',
  );
  const asked = notice('a', {
    kind: 'attention',
    phase: undefined,
    receivedAt: now - 3_000,
    resolvedAt: now,
  });
  assert.equal(
    petSummary(buildOfficeModel(snap([a, b], [first, asked]), now)).speaker,
    undefined,
    'a resolved question still stands in front of the older result',
  );
});

test('hiding a zone hides everyone shown there, those waiting for the person too (#100, #540)', () => {
  const helper = (id: string, patch: Partial<Session> = {}) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'w', source: 'fixture' },
      parentId: 'w',
      status: 'work',
      updatedAt: now - 5_000,
      activity: { text: '조사 중', kind: 'progress', at: now - 5_000 },
      ...patch,
    });
  const sessions = [
    make('a', { officeSeat: 0 }),
    make('c', { officeSeat: 1, status: 'call' }),
    make('gone', { officeSeat: 2, hiddenAt }),
    // Waits for the person only through one helper: the helper goes with its host.
    make('w', { officeSeat: 3 }),
    helper('ask', { status: 'error' }),
    helper('quiet'),
  ];
  const model = buildOfficeModel(snap(sessions), now);
  assert.deepEqual(zoneVeilIds(model, ['a', 'c', 'gone', 'w']), ['a', 'c', 'w']);
  assert.deepEqual(zoneVeilIds(model, ['c']), ['c'], 'a waiting colleague alone: still hidden');
  assert.deepEqual(zoneVeilIds(model, ['gone']), [], 'nothing shown: no button');
  // The zone empties: the questions waiting there were asked before the hiding.
  const after = buildOfficeModel(
    snap(sessions.map((s) => (['a', 'c', 'w'].includes(s.id) ? { ...s, hiddenAt: now } : s))),
    now,
  );
  assert.deepEqual(after.scene, []);
  assert.equal(after.counts.attention, 0);
});

test('one hide toggle for every view: hide, show again, or nothing for who waits', () => {
  const helper = (id: string, patch: Partial<Session> = {}) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'h', source: 'fixture' },
      parentId: 'h',
      status: 'work',
      updatedAt: now - 5_000,
      activity: { text: '조사 중', kind: 'progress', at: now - 5_000 },
      ...patch,
    });
  const shown = buildOfficeModel(
    snap([make('a', { officeSeat: 0 }), make('c', { officeSeat: 1, status: 'call' })]),
    now,
  );
  assert.deepEqual(veilToggle(shown, 'a'), { veiled: false, ids: ['a'] });
  assert.deepEqual(veilToggle(shown, 'c'), { veiled: false, ids: [] }, 'waiting: no hide');
  assert.equal(veilToggle(shown, 'gone'), undefined);
  // A hidden host comes back with every run; its helper (hidden with it) brings the host back.
  const hidden = buildOfficeModel(
    snap([make('h', { officeSeat: 0, hiddenAt }), helper('x'), helper('y', { hiddenAt })]),
    now,
  );
  assert.deepEqual(veilToggle(hidden, 'h'), { veiled: true, ids: ['h'] });
  assert.deepEqual(veilToggle(hidden, 'x'), { veiled: true, ids: ['h', 'x'] });
  // A helper hidden on its own while its host is shown comes back alone.
  const alone = buildOfficeModel(
    snap([make('h', { officeSeat: 0 }), helper('y', { hiddenAt })]),
    now,
  );
  assert.deepEqual(veilToggle(alone, 'y'), { veiled: true, ids: ['y'] });
  assert.deepEqual(veilToggle(alone, 'h'), { veiled: false, ids: ['h'] });
  // Helper desks off: a hidden helper has no desk to bring back, so no "show again" of its own.
  const off = buildOfficeModel(
    {
      ...snap([make('h', { officeSeat: 0, hiddenAt }), helper('x')]),
      preferences: { ...demoSnapshot().preferences, helperDesks: false },
    },
    now,
  );
  assert.deepEqual(veilToggle(off, 'x'), { veiled: true, ids: [] });
  assert.deepEqual(veilToggle(off, 'h'), { veiled: true, ids: ['h'] });
});

test('hiding a project from the list covers everyone filed under it, helpers moved there too', () => {
  const helper = (id: string, patch: Partial<Session> = {}) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'h', source: 'fixture' },
      parentId: 'h',
      status: 'work',
      updatedAt: now - 5_000,
      activity: { text: '조사 중', kind: 'progress', at: now - 5_000 },
      ...patch,
    });
  const area = (key: string) => ({ key, name: key }) as Session['area'];
  const model = buildOfficeModel(
    snap([
      make('h', { officeSeat: 0, area: area('alpha') }),
      helper('x', { area: area('alpha') }),
      // Filed under another project than its colleague: hidden with that project too.
      helper('y', { area: area('beta') }),
      make('b', { officeSeat: 1, area: area('beta') }),
      make('c', { officeSeat: 2, area: area('beta'), status: 'call' }),
    ]),
    now,
  );
  const key = (id: string) => projectKey(model.view(id)!.session);
  const hides = projectVeilIds(model);
  assert.deepEqual(hides.get(key('h')), ['h']);
  assert.deepEqual(hides.get(key('b'))?.sort(), ['b', 'c', 'y']);
  assert.equal(hides.get('nowhere'), undefined);
  // A waiting colleague alone in its project never reaches a helper filed elsewhere.
  const waiting = projectVeilIds(
    buildOfficeModel(
      snap([
        make('h', { officeSeat: 0, area: area('alpha'), status: 'call' }),
        helper('y', { area: area('beta') }),
      ]),
      now,
    ),
  );
  assert.deepEqual(waiting.get('alpha'), ['h'], 'a waiting colleague goes with its project');
  assert.deepEqual(waiting.get('beta'), ['y']);
});
