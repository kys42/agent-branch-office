import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { messagesFor } from '../src/shared/i18n/index.js';
import { buildOfficeModel } from '../src/shared/office-model.js';
import {
  canJumpTo,
  cardAction,
  cardMenuActions,
  filterSessionActions,
  firstRunnable,
  foldHead,
  menuSearches,
  remoteWakes,
  resumeKind,
  resumeLabel,
  sessionActions,
  veilFacts,
  type SessionActionFacts,
} from '../src/shared/session-actions.js';
import type { Session, Snapshot, TerminalTarget } from '../src/shared/types.js';

const ko = messagesFor('ko');
const en = messagesFor('en');
const now = Date.now();
const make = (id: string, patch: Partial<Session> = {}): Session => ({
  ...demoSnapshot().sessions[0],
  id,
  nativeId: id,
  provider: 'claude',
  status: 'idle',
  updatedAt: now - 60_000,
  events: [],
  resident: undefined,
  archived: false,
  pinned: false,
  actor: undefined,
  attachedTo: undefined,
  hiddenAt: undefined,
  remote: undefined,
  relation: { kind: 'root', parentNativeId: null, source: 'fixture' },
  zone: 'office',
  cwd: '/work/app',
  ...patch,
});
const terminal = (patch: Partial<TerminalTarget> = {}): TerminalTarget => ({
  kind: 'orca',
  label: 'Orca',
  status: 'idle',
  canSend: true,
  canFocus: true,
  ...patch,
});
const facts = (patch: Partial<SessionActionFacts> = {}): SessionActionFacts => ({
  session: make('s1'),
  privacy: false,
  demo: false,
  desktop: true,
  pinned: false,
  veil: { veiled: false, ids: ['s1'] },
  projectVeil: ['s1', 's2'],
  target: terminal(),
  resume: 'jump',
  tab: 'history',
  offers: {
    jump: true,
    launch: true,
    retitle: null,
    expand: true,
    brief: { open: false },
    outputs: true,
    zones: true,
    card: { pin: 'off', position: true },
    end: true,
  },
  ...patch,
});
const ids = (f: SessionActionFacts) => sessionActions(ko, f).map((a) => a.id);
const find = (f: SessionActionFacts, id: string) => sessionActions(ko, f).find((a) => a.id === id);

test('the card lists every action a session has, grouped in the menu order', () => {
  const list = sessionActions(ko, facts());
  const groups = list.map((a) => a.group);
  // Groups never interleave: go, tidy, name, copy, window (end only for the built-in terminal).
  assert.deepEqual(
    groups.filter((g, i) => g !== groups[i - 1]),
    ['go', 'tidy', 'name', 'copy', 'window'],
  );
  for (const id of [
    'resume',
    'fork',
    'expand',
    'brief',
    'tab-history',
    'tab-outputs',
    'reveal',
    'veil',
    'veil-project',
    'pin',
    'archive',
    'zone',
    'rename',
    'retitle',
    'pet',
    'desk',
    'handoff',
    'copy-resume',
    'copy-path',
    'card-position',
    'card-pin',
    'card-window',
  ])
    assert.ok(
      list.some((a) => a.id === id),
      id,
    );
  assert.equal(find(facts(), 'veil')!.label, '가리기');
  assert.equal(find(facts(), 'veil-project')!.label, '이 프로젝트 모두 가리기');
  assert.equal(find(facts(), 'resume')!.label, 'Orca로 이동');
  // A running terminal: continuing it again is not offered (it would run twice), forking is.
  assert.ok(!ids(facts()).includes('continue'));
  // Nothing in the list is off for a plain local session.
  assert.deepEqual(
    list.filter((a) => a.off).map((a) => a.id),
    [],
  );
});

test('hiding follows the desk: shown again when hidden, kept when the colleague waits', () => {
  const hidden = find(facts({ veil: { veiled: true, ids: ['s1'] } }), 'veil')!;
  assert.equal(hidden.label, '다시 보기');
  assert.equal(hidden.on, true);
  // Already hidden: hiding its whole project is not offered again from here.
  assert.ok(!ids(facts({ veil: { veiled: true, ids: ['s1'] } })).includes('veil-project'));
  const waiting = find(facts({ veil: { veiled: false, ids: [] }, needsPerson: true }), 'veil')!;
  assert.equal(waiting.off, ko.sessionActions.off.needsPerson);
  // Not seated in the office scene (lounge, archive): no hiding at all.
  assert.ok(!ids(facts({ veil: undefined })).includes('veil'));
});

test("a remote office's colleague lists its actions, the personal ones off with the reason", () => {
  const f = facts({ session: make('r1', { remote: { label: '집', send: true } as never }) });
  const list = sessionActions(ko, f);
  for (const id of ['pin', 'archive', 'rename', 'pet', 'zone', 'handoff', 'resume'])
    assert.equal(list.find((a) => a.id === id)?.off, ko.sessionActions.off.remote, id);
  // Hiding is the viewer's own: a remote colleague hides here as its desk and roster row do.
  for (const id of ['veil', 'veil-project'])
    assert.equal(list.find((a) => a.id === id)?.off, undefined, id);
  // Its card has no local notes: the menu lists the same tabs as its tab bar.
  assert.deepEqual(
    list.filter((a) => a.id.startsWith('tab-')).map((a) => a.id),
    ['tab-history', 'tab-overview'],
  );
  // Looking stays: tabs, the brief, the big office.
  for (const id of ['tab-history', 'expand', 'brief'])
    assert.equal(list.find((a) => a.id === id)?.off, undefined, id);
});

test('an Antigravity app conversation is read only: nothing typed or resumed from here', () => {
  const app = make('g1', { provider: 'antigravity', nativeId: 'app-123' });
  const list = sessionActions(ko, facts({ session: app, resume: 'copy', target: null }));
  assert.equal(list.find((a) => a.id === 'resume')?.off, ko.sessionActions.off.readOnly);
  assert.equal(list.find((a) => a.id === 'retitle')?.off, ko.sessionActions.off.readOnly);
  assert.ok(!list.some((a) => a.id === 'copy-resume'));
  // Its CLI conversations run in a terminal like any other.
  const cli = make('g2', { provider: 'antigravity', nativeId: 'abc' });
  assert.equal(
    sessionActions(ko, facts({ session: cli })).find((a) => a.id === 'resume')?.off,
    undefined,
  );
});

test('the main button takes its off state and reason from the menu while the screen is hidden', () => {
  for (const resume of ['jump', 'orca', 'sheet'] as const) {
    const f = facts({ resume, privacy: true });
    assert.equal(
      sessionActions(ko, f).find((a) => a.id === 'resume')?.off,
      ko.sessionActions.off.privacy,
      resume,
    );
    assert.equal(
      sessionActions(ko, { ...f, privacy: false }).find((a) => a.id === 'resume')?.off,
      undefined,
      resume,
    );
  }
});

test('the screen hidden, the demo and the browser turn off what would show or run', () => {
  const hidden = sessionActions(ko, facts({ privacy: true }));
  for (const id of ['fork', 'reveal', 'handoff', 'zone', 'copy-path'])
    assert.equal(hidden.find((a) => a.id === id)?.off, ko.sessionActions.off.privacy, id);
  const demo = sessionActions(ko, facts({ demo: true }));
  assert.equal(demo.find((a) => a.id === 'resume')?.off, ko.sessionActions.off.demo);
  assert.equal(demo.find((a) => a.id === 'reveal')?.off, ko.sessionActions.off.demo);
  const browser = sessionActions(ko, facts({ desktop: false }));
  assert.equal(browser.find((a) => a.id === 'reveal')?.off, ko.sessionActions.off.browser);
  // The rename the agent takes says why it cannot now.
  assert.equal(
    find(facts({ offers: { ...facts().offers, retitle: 'busy' } }), 'retitle')?.off,
    ko.inspector.sessionTitle.blocks.busy,
  );
  assert.ok(!ids(facts({ offers: { ...facts().offers, retitle: false } })).includes('retitle'));
});

test('ending is offered only for an agent in the built-in terminal, and says main asks first', () => {
  assert.ok(!ids(facts()).includes('end'));
  const builtin = facts({ target: terminal({ kind: 'builtin', label: '' }) });
  const end = find(builtin, 'end')!;
  assert.equal(end.group, 'end');
  assert.equal(end.danger, true);
  assert.equal(end.label, ko.shell.term.killButton);
  assert.equal(find({ ...builtin, privacy: true }, 'end')?.off, ko.sessionActions.off.privacy);
  assert.ok(!ids({ ...builtin, offers: { ...builtin.offers, end: false } }).includes('end'));
});

test('the main button continues per agent and place, and the menu says the same', () => {
  const base = { codexApp: false, target: null, inOrca: false, sheetFallback: false };
  assert.equal(resumeKind({ ...base, codexApp: true, target: terminal() }), 'codex-app');
  assert.equal(resumeKind({ ...base, target: terminal() }), 'jump');
  assert.equal(resumeKind({ ...base, inOrca: true, sheetFallback: true }), 'orca');
  assert.equal(resumeKind({ ...base, sheetFallback: true }), 'sheet');
  assert.equal(resumeKind(base), 'copy');
  assert.equal(resumeLabel(ko, 'sheet'), ko.launchSheet.cardContinue);
  assert.equal(resumeLabel(en, 'copy'), en.inspector.copyResume);
  // Codex's app opens it; the terminal it also runs in is still one choice away.
  const codex = facts({ session: make('c1', { provider: 'codex' }), resume: 'codex-app' });
  assert.ok(ids(codex).includes('jump'));
  assert.ok(!ids(codex).includes('copy-resume'));
  // The main button copies already: no second copy item.
  assert.ok(!ids(facts({ resume: 'copy', target: null })).includes('copy-resume'));
  // Nothing to go to: the main button opens the sheet, so 'continue' is not listed twice.
  assert.ok(!ids(facts({ resume: 'sheet', target: null })).includes('continue'));
  assert.ok(ids(facts({ resume: 'orca', target: null })).includes('continue'));
});

test('agent and place decide fork, wake, the folder shell and a handoff under way', () => {
  // agy has no fork; its resume still opens the sheet.
  const agy = facts({ session: make('g', { provider: 'antigravity', nativeId: 'abc' }) });
  assert.ok(!ids(agy).includes('fork'));
  assert.ok(ids(facts()).includes('fork'));
  // A remote Codex chat that can be woken offers the wake in place of resume.
  const wake = facts({ offers: { ...facts().offers, wake: true } });
  assert.ok(ids(wake).includes('wake') && !ids(wake).includes('resume'));
  assert.equal(find(wake, 'wake')?.label, ko.tmux.wake);
  assert.ok(
    remoteWakes(make('r', { provider: 'codex', remote: { label: 'x' } as never }), {
      locatable: true,
      sendOn: true,
      privacy: false,
      remoteLaunch: true,
      target: null,
    }),
  );
  assert.ok(
    !remoteWakes(make('r', { provider: 'claude', remote: { label: 'x' } as never }), {
      locatable: true,
      sendOn: true,
      privacy: false,
      remoteLaunch: true,
      target: null,
    }),
  );
  // The folder's shell, off while the screen is hidden.
  const shell = facts({ offers: { ...facts().offers, shell: true } });
  assert.equal(find(shell, 'shell')?.label, ko.shell.openHidden);
  assert.equal(find({ ...shell, privacy: true }, 'shell')?.off, ko.sessionActions.off.privacy);
  assert.ok(!ids(facts()).includes('shell'));
  // A handoff being gathered is not started twice.
  assert.equal(
    find(facts({ offers: { ...facts().offers, handoffBusy: true } }), 'handoff')?.off,
    ko.inspector.gathering,
  );
});

test("agy's running conversation hands out no resume command; a changing window waits", () => {
  const agy = make('g', { provider: 'antigravity', nativeId: 'abc' });
  assert.equal(
    find(facts({ session: agy, resume: 'jump' }), 'copy-resume')?.off,
    ko.sessionActions.off.running,
  );
  assert.equal(
    find(facts({ session: agy, resume: 'sheet', target: null }), 'copy-resume')?.off,
    undefined,
  );
  const busy = facts({
    offers: { ...facts().offers, card: { pin: 'off', position: true, busy: true } },
  });
  for (const id of ['card-position', 'card-pin', 'card-window'])
    assert.equal(find(busy, id)?.off, ko.sessionActions.off.windowBusy, id);
});

test('a desk offers its terminal only where the desktop app can bring one forward', () => {
  assert.equal(canJumpTo(terminal(), { jump: true }), true);
  assert.equal(canJumpTo(terminal({ canFocus: false }), { jump: true }), false);
  assert.equal(canJumpTo(null, { jump: true }), false);
  assert.equal(canJumpTo(terminal(), { jump: false }), false);
  assert.equal(canJumpTo(terminal(), { jump: true, privacy: true }), false);
  assert.equal(canJumpTo(terminal(), { jump: true, demo: true }), false);
});

test('the search finds an action by its words, its group or its other names', () => {
  const list = sessionActions(ko, facts());
  const by = (q: string) => filterSessionActions(ko, list, q).map((a) => a.id);
  assert.deepEqual(by('가리'), ['veil', 'veil-project']);
  assert.ok(by('숨기').includes('veil'));
  assert.ok(by('hide').includes('veil'));
  assert.ok(by('복사').includes('copy-path'));
  // The group's name lists the group; the one with the words in its name comes first.
  assert.deepEqual(by('이 카드'), ['card-pin', 'card-position', 'card-window']);
  assert.deepEqual(by('없는말'), []);
  assert.equal(filterSessionActions(ko, list, '').length, list.length);
  // Enter takes the first match that can run.
  const remote = sessionActions(
    ko,
    facts({ session: make('r', { remote: { label: 'x' } as never }) }),
  );
  assert.equal(firstRunnable(filterSessionActions(ko, remote, '이 카드 고정'))?.id, 'card-pin');
  // What has the words in its name is shown first, and Enter runs the first shown: the menu
  // says which action Enter takes.
  const english = sessionActions(en, facts());
  const shown = (q: string, from = english, t = en) =>
    filterSessionActions(t, from, q).map((a) => a.id);
  const enter = (q: string, from = english, t = en) =>
    firstRunnable(filterSessionActions(t, from, q))?.id;
  assert.equal(enter('notes'), 'tab-notes');
  assert.equal(enter('메모', list, ko), 'tab-notes');
  assert.equal(enter('outputs'), 'tab-outputs');
  // 'copy' names the copy group's items; the fork, found by its other names, comes after.
  assert.equal(enter('copy'), 'copy-resume');
  assert.deepEqual(shown('copy').slice(0, 2), ['copy-resume', 'copy-path']);
  assert.ok(shown('copy').indexOf('fork') > shown('copy').indexOf('copy-path'));
});

test('hiding a run hides its colleague, and its project as the office list does', () => {
  const a = make('a', { project: 'app', cwd: '/work/app' });
  const b = make('b', { project: 'app', cwd: '/work/app' });
  const c = make('c', { project: 'other', cwd: '/work/other' });
  const snap: Snapshot = { ...demoSnapshot(), sessions: [a, b, c], notices: [] };
  const model = buildOfficeModel(snap, now);
  const f = veilFacts(model, 'a');
  assert.deepEqual(f.veil, { veiled: false, ids: ['a'] });
  assert.equal(f.needsPerson, false);
  assert.deepEqual([...(f.projectVeil ?? [])].sort(), ['a', 'b']);
  assert.equal(f.projectWaiting, 0);
  assert.equal(find(facts(f), 'veil-project')?.note, undefined);
  // A colleague of the project waits for the person: hiding the project says it takes it too.
  const waiting = buildOfficeModel({ ...snap, sessions: [a, { ...b, status: 'call' }, c] }, now);
  const w = veilFacts(waiting, 'a');
  assert.deepEqual([...(w.projectVeil ?? [])].sort(), ['a', 'b']);
  assert.equal(w.projectWaiting, 1);
  assert.equal(find(facts(w), 'veil-project')?.note, '나를 기다리는 1명도 함께 가려요.');
  assert.deepEqual(veilFacts(model, 'missing'), {});
  // Not at a desk of the office (the archive, the lounge): no hiding from its card, not even its
  // project's, which would hide colleagues it does not sit with.
  const archived = make('d', { project: 'app', cwd: '/work/app', zone: 'archive', archived: true });
  const withArchive = buildOfficeModel({ ...snap, sessions: [a, b, archived] }, now);
  assert.ok(withArchive.view('d'));
  assert.deepEqual(veilFacts(withArchive, 'd'), {});
});

test('English labels come from the same list', () => {
  const list = sessionActions(en, facts());
  assert.equal(list.find((a) => a.id === 'veil')?.label, 'Hide');
  assert.equal(list.find((a) => a.id === 'veil-project')?.label, 'Hide this project');
  assert.equal(list.find((a) => a.id === 'tab-history')?.label, 'Show the conversation');
});

test("the card's menu leaves out what the card already shows by itself", () => {
  const menuIds = (f: SessionActionFacts) =>
    cardMenuActions(sessionActions(ko, f)).map((a) => a.id);
  // Without a card surface nothing is marked: every action stays listed.
  assert.deepEqual(menuIds(facts()), ids(facts()));
  // The card window: its main button, action row, tabs, brief, expand and window buttons show.
  const windowCard = facts({ surface: { head: false } });
  const listed = menuIds(windowCard);
  for (const id of [
    'resume',
    'fork',
    'expand',
    'brief',
    'tab-history',
    'tab-overview',
    'tab-notes',
    'tab-outputs',
    'card-position',
    'card-pin',
    'card-window',
  ])
    assert.ok(!listed.includes(id as never), id);
  // What the card has no button for stays: hiding, archiving, names, copying, handing over.
  for (const id of [
    'reveal',
    'veil',
    'veil-project',
    'pin',
    'archive',
    'zone',
    'rename',
    'retitle',
    'pet',
    'desk',
    'handoff',
    'copy-resume',
    'copy-path',
  ])
    assert.ok(listed.includes(id as never), id);
  // The window group is all on the card's header: the menu has none of it.
  assert.ok(!cardMenuActions(sessionActions(ko, windowCard)).some((a) => a.group === 'window'));
  // The big office's card has handing over and the pin in its header too.
  const head = menuIds(facts({ surface: { head: true } }));
  assert.ok(!head.includes('handoff') && !head.includes('pin'));
  assert.ok(head.includes('veil') && head.includes('archive'));
  // ...but never for a remote office's colleague, whose header has neither.
  const remote = facts({
    surface: { head: true },
    session: make('r1', { remote: { label: '집', send: true } as never }),
  });
  assert.ok(menuIds(remote).includes('pin') && menuIds(remote).includes('handoff'));
  // The card draws its button from the same entry, off with the same reason.
  const hidden = sessionActions(ko, facts({ surface: { head: false }, privacy: true }));
  assert.equal(cardAction(hidden, 'resume')!.off, ko.sessionActions.off.privacy);
  assert.equal(cardAction(hidden, 'veil'), undefined);
  // Continuing is the card's own row button when offered; copying the command stays listed.
  const sleeping = facts({ surface: { head: false }, target: null, resume: 'copy' });
  assert.ok(cardAction(sessionActions(ko, sleeping), 'continue'));
  assert.ok(!menuIds(sleeping).includes('continue'));
  // While bubbles are picked their bar hides the action row: its actions are listed again,
  // the header's and the tabs' are not.
  const picking = cardMenuActions(sessionActions(ko, windowCard), { rowHidden: true }).map(
    (x) => x.id,
  );
  assert.ok(picking.includes('resume') && picking.includes('fork'));
  assert.ok(!picking.includes('tab-notes') && !picking.includes('card-window'));
  assert.equal(cardAction(sessionActions(ko, windowCard), 'fork')!.onCard, 'row');
  assert.equal(cardAction(sessionActions(ko, windowCard), 'expand')!.onCard, 'head');
  // The built-in terminal's end has no button on the card: listed.
  const builtin = facts({ surface: { head: false }, target: terminal({ kind: 'builtin' }) });
  assert.ok(menuIds(builtin).includes('end'));
});

test('a short menu drops its search box', () => {
  const list = sessionActions(ko, facts());
  assert.equal(menuSearches(list.slice(0, 6)), false);
  assert.equal(menuSearches(list.slice(0, 7)), true);
});

test('a narrow card folds header buttons into its menu, never losing one', () => {
  const list = sessionActions(ko, facts({ surface: { head: true } }));
  const heads = (width: number) =>
    foldHead(list, width, true)
      .filter((a) => a.onCard === 'head')
      .map((a) => a.id);
  const all = heads(1000);
  assert.ok(all.includes('handoff') && all.includes('pin'));
  // Not measured yet: nothing moves.
  assert.deepEqual(heads(0), all);
  let last = all.length;
  for (let width = 700; width > 0; width -= 10) {
    const kept = heads(width);
    assert.ok(kept.length <= last);
    last = kept.length;
    const menu = cardMenuActions(foldHead(list, width, true)).map((a) => a.id);
    for (const id of all) assert.notEqual(kept.includes(id), menu.includes(id));
  }
  assert.equal(last, 0);
  // Handing over goes first, the pin stays longest.
  const partly = Array.from({ length: 70 }, (_, i) => heads(700 - i * 10));
  assert.ok(partly.some((ids) => ids.includes('pin') && !ids.includes('handoff')));
  assert.ok(!partly.some((ids) => ids.includes('handoff') && !ids.includes('pin')));
});
