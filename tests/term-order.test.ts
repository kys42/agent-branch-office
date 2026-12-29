import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  firstSelection,
  foldGroups,
  groupRows,
  listOrder,
  managerRows,
  nextSelection,
  visibleOrder,
  type BuiltinSessionRow,
} from '../src/shared/term-list.js';
import {
  arrangeGroups,
  joinOrders,
  moveProject,
  parseProjectOrder,
  placeProjects,
  projectsOf,
  TERM_ORDER_MAX,
} from '../src/shared/term-order.js';

/** The terminal list stands still (#572): the projects' fixed order, and the rows' inside one. */

const row = (id: string, project: string, over: Partial<BuiltinSessionRow> = {}) =>
  ({
    id,
    program: 'claude',
    cwd: `/work/${project}`,
    agents: [],
    startedAt: 1_000,
    windowOpen: false,
    attached: 0,
    project: { key: project, name: project },
    ...over,
  }) as BuiltinSessionRow;
/** Last active then: what the list used to be ordered by. */
const active = (at: number) => ({
  agents: [{ id: `s${at}`, name: 's', provider: 'claude', updatedAt: at * 1_000 }],
});
const exit = { code: 0, signal: null, at: 5 };
const asleep = { at: 5 };
/** What the list draws, project by project, with this order remembered. */
const drawn = (rows: BuiltinSessionRow[], order: string[]) =>
  arrangeGroups(groupRows(rows), order).map((g) => g.key);

test('the first order is taken once; then activity, sleeping and ending move no project', () => {
  const first = [row('a', 'alpha', { ...active(10) }), row('b', 'beta', { ...active(90) })];
  // Nothing remembered: the order of now (the most recently active first).
  const order = placeProjects([], groupRows(first));
  assert.deepEqual(order, ['beta', 'alpha']);
  for (const later of [
    [row('a', 'alpha', { ...active(500) }), row('b', 'beta', { ...active(90) })],
    [row('a', 'alpha', { ...active(500) }), row('b', 'beta', { asleep })],
    [row('a', 'alpha'), row('b', 'beta', { exit })],
  ]) {
    assert.deepEqual(placeProjects(order, groupRows(later)), order);
    assert.deepEqual(drawn(later, order), ['beta', 'alpha']);
  }
});

test('a new project goes to the bottom, and one with no rows keeps its place', () => {
  const order = ['beta', 'alpha'];
  const without = [row('a', 'alpha'), row('n', 'new', { ...active(999) })];
  const next = placeProjects(order, groupRows(without));
  assert.deepEqual(next, ['beta', 'alpha', 'new']);
  assert.deepEqual(drawn(without, next), ['alpha', 'new']);
  assert.deepEqual(drawn([...without, row('b', 'beta')], next), ['beta', 'alpha', 'new']);
  // The order given is not changed in place.
  assert.deepEqual(order, ['beta', 'alpha']);
});

test('a folder that becomes the office’s project keeps the place it had', () => {
  const order = ['/work/a', '/work/b', 'z'];
  const before = [row('1', '/work/a', { cwd: '/work/a' }), row('2', '/work/b', { cwd: '/work/b' })];
  // A conversation is linked in session 1: its heading is the repository now.
  const linked = [row('1', 'repo', { cwd: '/work/a' }), before[1]];
  assert.deepEqual(placeProjects(order, groupRows(linked), projectsOf(before)), [
    'repo',
    '/work/a',
    '/work/b',
    'z',
  ]);
  // The same after the window was closed meanwhile: its folder says where it was.
  assert.deepEqual(placeProjects(order, groupRows(linked)), ['repo', '/work/a', '/work/b', 'z']);
  // A project already known keeps its own place, whoever joins it.
  assert.deepEqual(
    placeProjects(
      ['z', '/work/a'],
      groupRows([row('1', 'z', { cwd: '/work/a' })]),
      projectsOf(before),
    ),
    ['z', '/work/a'],
  );
});

test('a project that splits: the new part stands right below the one it left', () => {
  const was = projectsOf([row('1', 'repo'), row('2', 'repo'), row('3', 'repo'), row('4', 'z')]);
  // Some stay: the others go below them.
  assert.deepEqual(
    placeProjects(
      ['repo', 'z'],
      groupRows([row('1', 'repo'), row('2', 'repo:web'), row('4', 'z')]),
      was,
    ),
    ['repo', 'repo:web', 'z'],
  );
  // None stays: the new parts stand where it was, in their order, not at the bottom.
  assert.deepEqual(
    placeProjects(
      ['repo', 'z'],
      groupRows([
        row('1', 'web', { ...active(9) }),
        row('2', 'api', { ...active(8) }),
        row('4', 'z'),
      ]),
      was,
    ),
    ['web', 'api', 'repo', 'z'],
  );
});

test('a project whose only session moved to a new zone keeps its own place too', () => {
  const was = projectsOf([row('1', 'repo'), row('4', 'z')]);
  const order = placeProjects(
    ['a', 'repo', 'z'],
    groupRows([row('1', 'area:new'), row('4', 'z')]),
    was,
  );
  assert.deepEqual(order, ['a', 'area:new', 'repo', 'z']);
  // Its next session is found where the project was, not at the bottom.
  const back = [row('1', 'area:new'), row('5', 'repo'), row('4', 'z'), row('6', 'a')];
  assert.deepEqual(placeProjects(order, groupRows(back)), order);
  assert.deepEqual(drawn(back, order), ['a', 'area:new', 'repo', 'z']);
});

test('a project that got a zone while the window was closed is found by its original key', () => {
  const order = ['repo:a', 'repo:b', 'z'];
  const zoned = (id: string, origin: string) =>
    row(id, 'area:new', { cwd: `/else/${id}`, project: { key: 'area:new', name: 'new', origin } });
  assert.deepEqual(placeProjects(order, groupRows([zoned('1', 'repo:b'), row('2', 'repo:a')])), [
    'repo:a',
    'area:new',
    'repo:b',
    'z',
  ]);
  // Sessions of it still listed under the old key: this zone is a new project, below.
  assert.deepEqual(placeProjects(order, groupRows([zoned('1', 'repo:b'), row('2', 'repo:b')])), [
    ...order,
    'area:new',
  ]);
});

test('a renamed project takes the place its sessions had, not one their folder names', () => {
  const order = ['/work', 'other', 'area:old'];
  const was = projectsOf([row('1', 'area:old'), row('2', '/work'), row('3', 'other')]);
  const now = groupRows([
    row('1', 'area:new', { cwd: '/work' }),
    row('2', '/work', { cwd: '/work' }),
    row('3', 'other'),
  ]);
  assert.deepEqual(placeProjects(order, now, was), ['/work', 'other', 'area:new', 'area:old']);
  // Nothing known of before (the window was closed): a folder still listed is another project,
  // so this one is new and goes last; it moves nobody.
  assert.deepEqual(placeProjects(['/work', 'other'], now), ['/work', 'other', 'area:new']);
  // Sessions from two projects: the place left empty, not one below a project that stays.
  const joined = groupRows([row('1', 'c'), row('2', 'c'), row('3', 'a'), row('4', 'x')]);
  assert.deepEqual(
    placeProjects(
      ['a', 'x', 'b'],
      joined,
      new Map([
        ['1', 'a'],
        ['2', 'b'],
        ['3', 'a'],
        ['4', 'x'],
      ]),
    ),
    ['a', 'x', 'c', 'b'],
  );
});

test('more projects listed than remembered: the order still holds from one read to the next', () => {
  const listed = groupRows(
    Array.from({ length: TERM_ORDER_MAX + 20 }, (_, i) => row(`s${i}`, `p${i}`)),
  );
  const stored = (order: string[]) => parseProjectOrder(JSON.stringify(order));
  const first = placeProjects([], listed);
  assert.equal(first.length, TERM_ORDER_MAX + 20);
  let order = first;
  for (let i = 0; i < 3; i++) order = placeProjects(stored(order), listed);
  assert.deepEqual(order, first);
  // Fewer listed later: only then are the others let go, down to the bound.
  const later = placeProjects(stored(order), listed.slice(0, 5));
  assert.equal(later.length, TERM_ORDER_MAX);
  for (const g of listed.slice(0, 5)) assert.ok(later.includes(g.key));
});

test('the remembered order is bounded, never at the cost of a project listed now', () => {
  const old = Array.from({ length: TERM_ORDER_MAX }, (_, i) => `p${i}`);
  const next = placeProjects(old, groupRows([row('a', 'p0'), row('n', 'new')]));
  assert.equal(next.length, TERM_ORDER_MAX);
  assert.equal(next[0], 'p0');
  assert.equal(next[1], 'p2');
  assert.equal(next.at(-1), 'new');
});

test('unnamed rows and ones without a place come last; stored rubbish is no order', () => {
  const rows = [row('h', '', { project: undefined }), row('n', 'new'), row('a', 'alpha')];
  assert.deepEqual(placeProjects(['alpha'], groupRows(rows)), ['alpha', 'new']);
  assert.deepEqual(drawn(rows, ['alpha']), ['alpha', 'new', '']);
  assert.deepEqual(parseProjectOrder('["a","b","a",3,""]'), ['a', 'b']);
  for (const raw of [null, undefined, '', '{', '{"a":1}', '3'])
    assert.deepEqual(parseProjectOrder(raw), []);
});

test('inside a project the oldest running session is first, then asleep, then ended ones', () => {
  const sessions = [
    row('new', 'p', { startedAt: 30 }),
    row('sleeps', 'p', { startedAt: 1, asleep }),
    row('old', 'p', { startedAt: 10 }),
    row('ended', 'p', { startedAt: 2, exit }),
    row('mid', 'p', { startedAt: 20 }),
  ];
  assert.deepEqual(
    listOrder(sessions).map((r) => r.id),
    ['old', 'mid', 'new', 'sleeps', 'ended'],
  );
  const listing = { supported: true, hidden: false, daemon: null, sessions };
  const drawnRows = (list: typeof listing) =>
    visibleOrder(foldGroups(groupRows(managerRows(list)), { fold: true })).map((r) => r.id);
  // Opening one more renumbers none of those above it.
  assert.deepEqual(drawnRows(listing).slice(0, 3), ['old', 'mid', 'new']);
  assert.deepEqual(
    drawnRows({ ...listing, sessions: [row('newest', 'p', { startedAt: 40 }), ...sessions] }).slice(
      0,
      4,
    ),
    ['old', 'mid', 'new', 'newest'],
  );
  // The session shown when none was chosen is still the newest, wherever it is drawn.
  assert.equal(firstSelection(managerRows(listing))?.id, 'new');
  assert.equal(nextSelection(managerRows(listing), 'gone'), 'new');
});

test('an order that missed the other window’s projects gets them where they stood', () => {
  assert.deepEqual(joinOrders(['a', 'n', 'b'], ['a', 'm', 'b', 'c']), ['a', 'm', 'n', 'b', 'c']);
  assert.deepEqual(joinOrders(['b'], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(joinOrders([], ['a', 'b']), ['a', 'b']);
  // What both know stands as stored.
  assert.deepEqual(joinOrders(['b', 'a'], ['a', 'b']), ['b', 'a']);
});

/** Pages over one storage: each has its own copy of src/lib/termOrder.ts, as two windows do. */
const pageOf = (name: string) =>
  import(`../src/lib/termOrder.ts?page=${name}`) as Promise<
    typeof import('../src/lib/termOrder.js')
  >;
async function withStorage(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  run: () => Promise<void> | void,
) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    await run();
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}
const listingOf = (...sessions: BuiltinSessionRow[]) => ({
  supported: true,
  hidden: false,
  daemon: null,
  sessions,
});
const none = new Map<string, string>();

test('the order is remembered from a whole list only: not hidden, early or without the daemon', async () => {
  const store = new Map<string, string>();
  const [manager, settings] = [await pageOf('whole-1'), await pageOf('whole-2')];
  await withStorage(
    { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    () => {
      const listing = listingOf(row('a', 'alpha'));
      assert.deepEqual(manager.keepProjectOrder({ ...listing, hidden: true }, none), []);
      // Drawn in order, kept for no one.
      assert.deepEqual(manager.keepProjectOrder({ ...listing, early: true }, none), ['alpha']);
      assert.deepEqual(manager.keepProjectOrder({ ...listing, error: 'busy' }, none), ['alpha']);
      assert.equal(store.size, 0);
      assert.deepEqual(manager.readProjectOrder(), []);
      assert.deepEqual(manager.keepProjectOrder(listing, none), ['alpha']);
      assert.deepEqual([...store.values()], ['["alpha"]']);
      // The other window (Settings) reads and extends the same one.
      const more = listingOf(row('b', 'beta'), row('a', 'alpha'));
      assert.deepEqual(settings.keepProjectOrder(more, none), ['alpha', 'beta']);
      assert.deepEqual([...store.values()], ['["alpha","beta"]']);
    },
  );
});

test('a full storage: the window keeps its own order, whatever is active now', async () => {
  const page = await pageOf('full');
  await withStorage(
    {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    },
    () => {
      const at = (alpha: number, beta: number) =>
        listingOf(row('a', 'alpha', active(alpha)), row('b', 'beta', active(beta)));
      assert.deepEqual(page.keepProjectOrder(at(9, 1), none), ['alpha', 'beta']);
      assert.deepEqual(page.keepProjectOrder(at(1, 9), none), ['alpha', 'beta']);
      assert.deepEqual(page.readProjectOrder(), ['alpha', 'beta']);
    },
  );
});

test('the manager and Settings writing at the same moment lose no project, and settle', async () => {
  // Each window's process reads its own copy, which hears of the other's write a moment later.
  let disk: string | null = null;
  const copies = new Map<string, string | null>();
  let reading = '';
  const storage = {
    getItem: () => copies.get(reading) ?? null,
    setItem: (_: string, v: string) => {
      disk = v;
      copies.set(reading, v);
    },
  };
  const pages = { manager: await pageOf('race-1'), settings: await pageOf('race-2') };
  const keep = (page: keyof typeof pages, ...rows: BuiltinSessionRow[]) => {
    reading = page;
    return pages[page].keepProjectOrder(listingOf(...rows), none);
  };
  const heard = () => (['manager', 'settings'] as const).forEach((p) => copies.set(p, disk));
  await withStorage(storage, () => {
    const [a, b, z] = [row('a', 'alpha'), row('b', 'beta'), row('z', 'zeta')];
    keep('manager', a, z);
    heard();
    keep('settings', a, z);
    // Lists read at different moments: one has a zone split off alpha, the other a new project.
    const split = row('s', 'area:s');
    reading = 'manager';
    const mine = pages.manager.keepProjectOrder(
      listingOf(a, z, split),
      projectsOf([a, z, row('s', 'alpha')]),
    );
    assert.deepEqual(mine, ['alpha', 'area:s', 'zeta']);
    assert.deepEqual(keep('settings', a, z, b), ['alpha', 'zeta', 'beta']);
    heard();
    // The later write did not have the split: the manager still draws it where it was.
    const all = [a, b, split, z];
    const settled = ['alpha', 'area:s', 'zeta', 'beta'];
    assert.deepEqual(keep('manager', ...all), settled);
    heard();
    assert.deepEqual(keep('settings', ...all), settled);
    assert.deepEqual(keep('manager', ...all), settled);
    assert.deepEqual(JSON.parse(disk!), settled);
  });
});

test('a project moves past the neighbour the list draws; those between, not listed now, stay', () => {
  const order = ['a', 'gone', 'b', 'c'];
  assert.deepEqual(moveProject(order, 'b', -1, ['a', 'b', 'c']), ['b', 'gone', 'a', 'c']);
  assert.deepEqual(moveProject(order, 'b', 1, ['a', 'b', 'c']), ['a', 'gone', 'c', 'b']);
  // At an end, not listed, or the unnamed group, which has no place.
  assert.equal(moveProject(order, 'a', -1, ['a', 'b', 'c']), null);
  assert.equal(moveProject(order, 'c', 1, ['a', 'b', 'c', '']), null);
  assert.equal(moveProject(order, 'gone', 1, ['a', 'b', 'c']), null);
  assert.equal(moveProject(order, '', -1, ['a', 'b', 'c', '']), null);
});

test('a moved project stays there with the next lists, in the other window too', async () => {
  const store = new Map<string, string>();
  const [manager, settings] = [await pageOf('move-1'), await pageOf('move-2')];
  await withStorage(
    { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    () => {
      const listing = listingOf(row('a', 'alpha'), row('b', 'beta'));
      manager.keepProjectOrder(listing, none);
      settings.keepProjectOrder(listing, none);
      const listed = ['alpha', 'beta'];
      assert.deepEqual(manager.moveInOrder('beta', -1, listed), ['beta', 'alpha']);
      assert.deepEqual(manager.keepProjectOrder(listing, none), ['beta', 'alpha']);
      assert.deepEqual(settings.keepProjectOrder(listing, none), ['beta', 'alpha']);
      assert.equal(manager.moveInOrder('beta', -1, ['beta', 'alpha']), null);
      assert.deepEqual(manager.readProjectOrder(), ['beta', 'alpha']);
    },
  );
});

test('a move that could not be stored holds in its window, over the order stored before', async () => {
  const store = new Map<string, string>();
  const page = await pageOf('move-full');
  let full = false;
  await withStorage(
    {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        if (full) throw new Error('QuotaExceededError');
        store.set(k, v);
      },
    },
    () => {
      const listing = listingOf(row('a', 'alpha'), row('b', 'beta'));
      page.keepProjectOrder(listing, none);
      full = true;
      page.moveInOrder('beta', -1, ['alpha', 'beta']);
      assert.deepEqual(page.keepProjectOrder(listing, none), ['beta', 'alpha']);
      // Stored with the next list, once there is room.
      full = false;
      page.keepProjectOrder(listing, none);
      assert.deepEqual([...store.values()], ['["beta","alpha"]']);
    },
  );
});
