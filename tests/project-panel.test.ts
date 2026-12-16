import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { buildOfficeModel } from '../src/shared/office-model.js';
import { projectPanelActions, projectPanelFacts } from '../src/shared/project-panel.js';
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
  assert.equal(facts.custom, false);
  assert.deepEqual(projectPanelActions(facts, { desks: true, zones: true, excludes: true }), [
    'focus',
    'veil',
    'show',
    'desks',
    'excludes',
  ]);
  // A user-defined area links its zone rules.
  const custom = buildOfficeModel(
    snap([make('z', { officeSeat: 0, area: area('area:실험') })]),
    now,
  );
  const zf = projectPanelFacts(custom, 'area:실험', ['z']);
  assert.equal(zf.custom, true);
  assert.deepEqual(projectPanelActions(zf, { desks: true, zones: true, excludes: true }), [
    'focus',
    'veil',
    'desks',
    'zones',
    'excludes',
  ]);
  // The panel never excludes itself (by name, app-wide): it only leads to Settings, and not
  // while the screen is shared.
  assert.ok(!projectPanelActions(facts, { excludes: true, privacy: true }).includes('excludes'));
  assert.ok(!projectPanelActions(facts, {}).includes('excludes'), 'demo: no settings');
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
  assert.deepEqual(projectPanelActions(rf, { desks: true, zones: true, excludes: true }), [
    'focus',
    'veil',
    'desks',
  ]);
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
