import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { buildOfficeModel } from '../src/shared/office-model.js';
import {
  excludeProjects,
  excludeReach,
  excludeStillAsked,
  projectPanelActions,
  projectPanelFacts,
} from '../src/shared/project-panel.js';
import { waitingAmong } from '../src/shared/office-model.js';
import type { OfficeNotice, Session, Snapshot } from '../src/shared/types.js';

const now = Date.now();
const hiddenAt = now - 10 * 60_000;
const make = (id: string, patch: Partial<Session> = {}): Session => ({
  ...demoSnapshot().sessions[0],
  id,
  nativeId: id,
  project: 'w3',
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
  area: { key: 'w3', name: 'w3' } as Session['area'],
  ...patch,
});
const snap = (sessions: Session[], notices: OfficeNotice[] = []): Snapshot => ({
  ...demoSnapshot(),
  sessions,
  notices,
});
const plan = (sessionId: string, at: number): OfficeNotice => ({
  id: `${sessionId}::plan`,
  sessionId,
  eventId: 'e',
  kind: 'attention',
  text: '플랜 승인',
  at,
  receivedAt: at,
  version: 'v',
  seenAt: null,
  viewedAt: null,
  dismissedAt: null,
  resolvedAt: null,
  bootstrap: false,
});

test('a project of waiting test sessions hides whole and stays hidden (#540)', () => {
  // 17 disposable sessions, 8 of them stuck on a plan approval nobody will answer.
  const sessions = Array.from({ length: 17 }, (_, i) =>
    make(`s${i}`, { officeSeat: i, ...(i < 8 ? { status: 'call' as const } : {}) }),
  );
  const calls = sessions.slice(0, 8).map((s) => plan(s.id, now - 15 * 60_000));
  const model = buildOfficeModel(snap(sessions, calls), now);
  const ids = sessions.map((s) => s.id);
  const facts = projectPanelFacts(model, 'w3', ids);
  assert.equal(facts.veilIds.length, 17, 'everyone, the waiting ones too');
  assert.equal(facts.waiting, 8);
  assert.deepEqual(facts.showIds, []);
  assert.deepEqual(projectPanelActions(facts, {}), ['focus', 'veil']);
  // Hidden now: the old plan approvals do not bring anyone back.
  const after = buildOfficeModel(
    snap(
      sessions.map((s) => ({ ...s, hiddenAt: now })),
      calls,
    ),
    now,
  );
  assert.deepEqual(after.scene, []);
  assert.equal(after.counts.attention, 0);
  assert.equal(after.unread, 0, 'their calls leave the window title too');
  // A real new question brings back only the one who asked.
  const back = buildOfficeModel(
    snap(
      sessions.map((s) => ({ ...s, hiddenAt: now - 1000 })),
      [...calls, plan('s3', now)].map((n, i) => ({ ...n, id: `${n.id}:${i}` })),
    ),
    now,
  );
  assert.deepEqual(
    back.scene.map((s) => s.id),
    ['s3'],
  );
});

test('the panel offers showing hidden ones again, and excluding only local folders', () => {
  const area = (key: string) => ({ key, name: key }) as Session['area'];
  const model = buildOfficeModel(
    snap([
      make('a', { officeSeat: 0, project: 'w3' }),
      make('b', { officeSeat: 1, project: 'w3-api', hiddenAt }),
      make('c', { officeSeat: 2, project: 'other', area: area('other') }),
    ]),
    now,
  );
  const facts = projectPanelFacts(model, 'w3', ['a']);
  assert.deepEqual(facts.veilIds, ['a']);
  assert.deepEqual(facts.showIds, ['b']);
  assert.equal(facts.hidden, 1);
  assert.deepEqual(facts.projects, ['w3', 'w3-api'], 'every folder filed under the zone');
  assert.equal(facts.custom, false);
  assert.deepEqual(projectPanelActions(facts, { desks: true, zones: true, exclude: true }), [
    'focus',
    'veil',
    'show',
    'desks',
    'exclude',
  ]);
  // A user-defined area links its zone rules.
  const custom = buildOfficeModel(
    snap([make('z', { officeSeat: 0, area: area('area:실험') })]),
    now,
  );
  const zf = projectPanelFacts(custom, 'area:실험', ['z']);
  assert.equal(zf.custom, true);
  // A user-defined area may hold part of a repository: excluding would take the whole folder,
  // so it is not offered there; its zone rules are.
  assert.deepEqual(projectPanelActions(zf, { desks: true, zones: true, exclude: true }), [
    'focus',
    'veil',
    'desks',
    'zones',
  ]);
  // While the screen is shared the folders cannot be named: no excluding either.
  assert.ok(!projectPanelActions(facts, { exclude: true, privacy: true }).includes('exclude'));
  // A remote office's zone: hiding yes, excluding or zone rules no.
  const remote = buildOfficeModel(
    snap([
      make('r', {
        officeSeat: 0,
        remote: { officeId: 'o', label: '합성 Mac' } as Session['remote'],
      }),
    ]),
    now,
  );
  const rf = projectPanelFacts(remote, 'w3', ['r']);
  assert.deepEqual(rf.projects, []);
  assert.deepEqual(projectPanelActions(rf, { desks: true, zones: true, exclude: true }), [
    'focus',
    'veil',
    'desks',
  ]);
});

test('excluding adds the folders once, keeping what was excluded', () => {
  assert.deepEqual(excludeProjects({ excludedProjects: ['old', 'w3'] }, ['w3', 'w3-api']), {
    excludedProjects: ['old', 'w3', 'w3-api'],
  });
});

test("showing a project's hidden colleagues again never touches another project's", () => {
  const area = (key: string) => ({ key, name: key }) as Session['area'];
  const helper = (id: string, patch: Partial<Session> = {}) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'h', source: 'fixture' },
      parentId: 'h',
      status: 'work',
      updatedAt: now - 5_000,
      activity: { text: '조사 중', kind: 'progress', at: now - 5_000 },
      ...patch,
    });
  const model = buildOfficeModel(
    snap([
      // Another project's colleague, hidden, with a helper filed here.
      make('h', { officeSeat: 0, area: area('alpha'), project: 'alpha', hiddenAt }),
      helper('x', { area: area('w3'), hiddenAt }),
      make('b', { officeSeat: 1, hiddenAt }),
      make('c', { officeSeat: 2 }),
    ]),
    now,
  );
  const facts = projectPanelFacts(model, 'w3', ['c']);
  assert.deepEqual(facts.showIds, ['b']);
  assert.equal(facts.hidden, 1);
  assert.deepEqual(projectPanelFacts(model, 'alpha', []).showIds, ['h']);
});

test('an open exclude question closes when the zone changes under it (#540)', () => {
  const reach = { folders: ['w3'], others: [] };
  const asked = { projects: ['w3'], reach };
  assert.equal(excludeStillAsked(asked, { projects: ['w3'], reach }, ['veil', 'exclude']), true);
  assert.equal(excludeStillAsked(asked, { projects: ['w3', 'w3-api'], reach }, ['exclude']), false);
  assert.equal(excludeStillAsked(asked, { projects: ['w3'], reach }, ['veil', 'zones']), false);
  // Another folder of that name turned up in the office: the question no longer says it all.
  const more = { folders: ['a/w3', 'b/w3'], others: ['b/w3'] };
  assert.equal(excludeStillAsked(asked, { projects: ['w3'], reach: more }, ['exclude']), false);
});

test('excluding by name names every folder it takes, and the other zones among them (#540)', () => {
  const at = (id: string, cwd: string, patch: Partial<Session> = {}) =>
    make(id, {
      project: 'api',
      cwd,
      workspace: undefined,
      area: undefined,
      officeSeat: Number(id.replace(/\D/g, '')) || 0,
      ...patch,
    });
  const sessions = [
    at('a1', '/work/client-a/api'),
    at('a2', '/work/client-a/api'),
    at('b1', '/work/client-b/api'),
    at('w1', '/work/client-a/web', { project: 'web' }),
    at('r1', '/elsewhere/api', { remote: { officeId: 'x' } as Session['remote'] }),
  ];
  const reach = excludeReach(sessions, ['api'], '/work/client-a/api');
  assert.deepEqual(reach.folders, ['client-a/api', 'client-b/api'], 'a remote office is not');
  assert.deepEqual(reach.others, ['client-b/api'], 'in the office in another zone');
  // Only one folder of the name: nothing more to say.
  assert.deepEqual(excludeReach(sessions, ['web'], '/work/client-a/web'), {
    folders: ['client-a/web'],
    others: [],
  });
  // Two folders that end the same: enough of the path to tell them apart.
  const deep = excludeReach(
    [at('x1', '/a/team/api'), at('x2', '/b/team/api', { zone: 'archive' })],
    ['api'],
    '/a/team/api',
  );
  assert.deepEqual(deep.folders, ['a/team/api', 'b/team/api']);
  assert.deepEqual(deep.others, [], 'an archived one is not in the office now');
  // The panel's facts carry it.
  const model = buildOfficeModel(snap(sessions.slice(0, 4)), now);
  const facts = projectPanelFacts(model, '/work/client-a/api', ['a1', 'a2']);
  assert.deepEqual(facts.reach.others, ['client-b/api']);
});

test('the waiting count takes every waiting one the hide takes, helpers with their host (#540)', () => {
  const helper = (id: string, patch: Partial<Session> = {}) =>
    make(id, {
      relation: { kind: 'subagent', parentNativeId: 'h', source: 'fixture' },
      parentId: 'h',
      status: 'call',
      updatedAt: now - 5_000,
      ...patch,
    });
  const model = buildOfficeModel(
    snap([
      make('h', { officeSeat: 0, status: 'call', updatedAt: now - 5_000 }),
      helper('x'),
      helper('y', { status: 'work', activity: { text: '조사', kind: 'progress', at: now } }),
      helper('z', { hiddenAt, updatedAt: hiddenAt - 1_000 }),
    ]),
    now,
  );
  // The host and its asking helper; not the working one, not the one hidden on its own.
  assert.equal(waitingAmong(model, ['h']), 2);
  assert.equal(waitingAmong(model, ['h', 'x', 'x']), 2, 'each once');
  const facts = projectPanelFacts(model, 'w3', ['h']);
  assert.equal(facts.waiting, 2, 'the panel says the same');
});
