import { test } from 'node:test';
import assert from 'node:assert/strict';
import { managerMayCall } from '../desktop/term-add.js';
import { eachAction, ManagerListed, parseEach } from '../desktop/term-list.js';
import { demoSnapshot } from '../src/lib/demo.js';
import { m } from '../src/shared/i18n/index.js';
import type { BuiltinListing, BuiltinSessionRow } from '../src/shared/term-list.js';
import type { Preferences } from '../src/shared/types.js';
import { mainFunction, mainHandler, mainOption } from './main-source.js';

/** What desktop/main.ts lets the terminal manager do (#572, #573), run as it is written there. */

const receipt = { id: 'r1', version: 'v1' };
const listing = (over: Partial<BuiltinSessionRow> = {}): BuiltinListing => ({
  supported: true,
  hidden: false,
  daemon: null,
  sessions: [
    {
      id: 'ao-1',
      program: 'claude',
      cwd: '/work/app',
      agents: [{ id: 's1', name: 's1', provider: 'claude', replies: [receipt] }],
      startedAt: 1,
      windowOpen: false,
      attached: 0,
      ...over,
    } as BuiltinSessionRow,
  ],
});
const told = async (list = listing()) => {
  const listed = new ManagerListed();
  await listed.tell(async () => list);
  return listed;
};
const snapshot = (preferences: Partial<Preferences> = {}) => ({
  ...demoSnapshot(),
  preferences: { ...demoSnapshot().preferences, ...preferences },
});

test('the manager’s notices call reads only what main told it of the session it shows', async () => {
  const calls: unknown[][] = [];
  const page = {};
  const handler = async (selected: string | null, listed: ManagerListed) =>
    mainHandler('office:call', {
      readerWindows: { owns: () => false },
      quickSwitch: null,
      termManager: {
        owns: (sender: unknown) => sender === page,
        selected: selected && { session: selected },
      },
      fromManager: () => true,
      managerMayCall,
      managerListed: listed,
      delivery: { latest: snapshot() },
      bridge: { call: (...args: unknown[]) => (calls.push(args), 'recorded') },
      m,
    });
  const call = async (selected: string | null, receipts: unknown, listed?: ManagerListed) =>
    (await handler(selected, listed ?? (await told())))({ sender: page }, 'notices', [
      receipts,
      'read',
    ]);
  // Only a receipt's own fields go on.
  assert.equal(await call('ao-1', [{ ...receipt, more: 1 }]), 'recorded');
  assert.deepEqual(calls.splice(0), [['notices', [[receipt], 'read']]]);
  // Not the session it shows, one main never told of, or nothing told yet: nothing is recorded.
  assert.equal(await call('ao-2', [receipt]), null);
  assert.equal(await call(null, [receipt]), null);
  assert.equal(await call('ao-1', [{ id: 'other', version: 'v1' }]), null);
  assert.equal(await call('ao-1', [receipt], new ManagerListed()), null);
  assert.deepEqual(calls, []);
});

/** The manager's own channel, with what its new requests use. */
async function manager(uses: Record<string, unknown>) {
  const handler = mainHandler('office:term-manager', {
    trustedManager: () => {},
    BrowserWindow: { fromWebContents: () => ({ bounds: 'manager' }) },
    placeOf: (w: { bounds: string }) => w.bounds,
    parseEach,
    eachAction,
    managerActions: () => ({}),
    managerListed: await told(),
    delivery: { latest: snapshot() },
    m,
    ...uses,
  });
  return (...args: unknown[]) => handler({ sender: {} }, ...args);
}

test('a card is opened for a colleague main told the manager of, never for any other id', async () => {
  const opened: unknown[][] = [];
  const openColleague = (...args: unknown[]) => void opened.push(args);
  const ask = await manager({ openColleague });
  await ask('card', 'ao-1');
  assert.deepEqual(opened.splice(0), [['s1', 'manager']]);
  for (const bad of ['ao-2', 's1', undefined, { id: 'ao-1' }])
    await assert.rejects(ask('card', bad), { message: m().shell.manager.noColleague });
  // Hidden meanwhile: the list told before that opens nothing.
  const hidden = await manager({
    openColleague,
    delivery: { latest: snapshot({ privacy: true }) },
  });
  await assert.rejects(hidden('card', 'ao-1'));
  assert.deepEqual(opened, []);
});

test('several at once: only sleeping and closing, for valid sessions', async () => {
  const ask = await manager({});
  for (const [sessions, action] of [
    [['ao-1'], 'kill'],
    [['ao-1'], 'open'],
    [['../x'], 'sleep'],
    [[], 'sleep'],
    ['ao-1', 'sleep'],
    [Array.from({ length: 501 }, (_, i) => `ao-${i}`), 'dismiss'],
  ])
    await assert.rejects(ask('each', sessions, action), { message: m().desktop.badRequest });
});

test('several at once are done through the rows’ own actions, and what became of each is answered', async () => {
  const asked: string[] = [];
  const sender = { id: 7 };
  const handler = (sleep: (id: string) => Promise<boolean>) =>
    mainHandler('office:term-manager', {
      trustedManager: () => {},
      parseEach,
      eachAction,
      // The manager's own row actions, for the window that asks.
      managerActions: (from: unknown) => {
        assert.equal(from, sender);
        return { sleep, dismiss: (id: string) => !!asked.push(`dismiss ${id}`) };
      },
      m,
    });
  const sleeping = handler(async (id) => {
    asked.push(`sleep ${id}`);
    if (id === 'ao-2') throw new Error('일하는 중이에요');
    return true;
  });
  assert.deepEqual(await sleeping({ sender }, 'each', ['ao-1', 'ao-2'], 'sleep'), [
    { session: 'ao-1', done: true },
    { session: 'ao-2', done: false, why: '일하는 중이에요' },
  ]);
  assert.deepEqual(await sleeping({ sender }, 'each', ['ao-3'], 'dismiss'), [
    { session: 'ao-3', done: true },
  ]);
  assert.deepEqual(asked, ['sleep ao-1', 'sleep ao-2', 'dismiss ao-3']);
});

test('the list says when the person last put the panel widths back', () => {
  const at = (preferences: object | null) =>
    mainOption('builtinListing', 'widthsResetAt', {
      delivery: { latest: preferences && { preferences } },
    })();
  assert.equal(at({ panelWidthsResetAt: 5 }), 5);
  assert.equal(at({}), undefined);
  assert.equal(at(null), undefined);
});

test('a colleague asked for outside the office: a card by the dock, else the big office', () => {
  const calls: unknown[][] = [];
  const open = (docked: boolean, inOffice = false) =>
    mainFunction('openColleague', {
      dockShown: () => docked,
      placeColleague: (_id: string, _from: boolean, open: (place: string) => void) =>
        open(docked && !inOffice ? 'card' : 'office'),
      dock: { bounds: 'dock' },
      placeOf: (w: { bounds: string }) => w.bounds,
      cards: { reveal: (...args: unknown[]) => calls.push(['card', ...args]) },
      showMain: (...args: unknown[]) => calls.push(['office', ...args]),
    });
  open(true)('s1', 'manager');
  open(false)('s1', 'manager');
  // A summary names nobody.
  open(true)(undefined);
  // Beside a pinned dock, with the card open in the big office already (#593): it stays put.
  open(true, true)('s1', 'manager');
  assert.deepEqual(calls, [
    ['card', { id: 's1' }, 'dock'],
    ['office', 's1', { keepDock: false, from: 'manager' }],
    ['office', undefined, { keepDock: true, from: 'dock' }],
    ['office', 's1'],
  ]);
});
