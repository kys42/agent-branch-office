import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import { m, setLocale } from '../src/shared/i18n/index.js';
import { projectKey } from '../src/shared/office.js';
import {
  addItems,
  addMenuKey,
  agentEntry,
  folderLabel,
  groupShellFolder,
  parseShellFolder,
  shellFolders,
  TERM_ADD_FOLDERS,
  type TermAddScope,
} from '../src/shared/term-add.js';
import type { OfficeZone, Session } from '../src/shared/types.js';
import { launchRequestSchema } from '../src/shared/launch.js';
import {
  startShell,
  shellRefusal,
  termAddOptions,
  fromManagerFrame,
  managerMayCall,
  MANAGER_CALLS,
  type TermShellDeps,
} from '../desktop/term-add.js';
import { builtinEnv, builtinShellEnv, builtinShellPlan } from '../desktop/launch/destinations.js';
import { TermHostError } from '../desktop/term-host/client.js';
import { TERM_SESSION_ENV } from '../desktop/terminal-host.js';

setLocale('en');
const now = Date.now();
const make = (id: string, patch: Partial<Session> = {}): Session => ({
  ...demoSnapshot().sessions[0],
  id,
  nativeId: `native-${id}`,
  provider: 'claude',
  cwd: '/work/alpha',
  project: 'alpha',
  workspace: undefined,
  area: undefined,
  remote: undefined,
  attachedTo: undefined,
  archived: false,
  zone: undefined,
  relation: { kind: 'root', parentNativeId: null, source: 'fixture' },
  updatedAt: now - 60_000,
  ...patch,
});
const zones = (office: Session[], waiting: Session[] = [], archive: Session[] = []) =>
  ({ office, waiting, archive }) as Record<OfficeZone, Session[]>;

test('shellFolders: built-in sessions first, then the office, newest first, home last', () => {
  const folders = shellFolders({
    rows: [
      { cwd: '/work/old', at: 1 },
      { cwd: '/work/new', at: 5 },
      { cwd: '', at: 9 },
    ],
    sessions: [
      { cwd: '/work/office-a', updatedAt: 3 },
      { cwd: '/work/new', updatedAt: 10 },
      { cwd: '/remote/x', updatedAt: 20, remote: { officeId: 'o' } },
      { cwd: 'relative/path', updatedAt: 30 },
      { cwd: '/Users/me', updatedAt: 40 },
    ],
    home: '/Users/me',
  });
  assert.deepEqual(folders, ['/work/new', '/work/old', '/work/office-a', '/Users/me']);
});

test('shellFolders: every known folder by default (what main accepts), a limit keeps home', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ cwd: `/w/${i}`, at: i }));
  const all = shellFolders({ rows, sessions: [], home: '/h' });
  assert.equal(all.length, 21, 'an old session folder is never dropped from what is accepted');
  assert.equal(all.at(-1), '/h');
  const folders = shellFolders({ rows, sessions: [], home: '/h', limit: TERM_ADD_FOLDERS });
  assert.equal(folders.length, TERM_ADD_FOLDERS);
  assert.equal(folders.at(-1), '/h');
  assert.equal(folders[0], '/w/19');
  assert.deepEqual(shellFolders({ rows, sessions: [], home: '/h', limit: 1 }), ['/h']);
});

test('parseShellFolder: only a folder main offers', () => {
  assert.equal(parseShellFolder('/a', ['/a', '/b']), '/a');
  assert.throws(() => parseShellFolder('/c', ['/a']), /bad shell folder/);
  assert.throws(() => parseShellFolder(42, ['/a']), /bad shell folder/);
  assert.throws(() => parseShellFolder(undefined, []), /bad shell folder/);
});

test('agentEntry: a group picks its project with its own folder first, built-in preferred', () => {
  // One custom area holding two folders (a monorepo's packages).
  const area = { key: 'area:alpha', name: 'alpha', ruleId: 'r', match: {} } as Session['area'];
  const a = make('a', { cwd: '/work/alpha', area, updatedAt: now - 1000 });
  const b = make('b', { cwd: '/work/alpha/sub', area, updatedAt: now - 2000 });
  const other = make('c', { cwd: '/work/beta', project: 'beta' });
  const z = zones([a, b, other]);
  const key = projectKey(a);
  assert.equal(projectKey(b), key, 'same project');
  const entry = agentEntry(z, { at: 'group', key, cwds: ['/work/alpha/sub'] });
  assert.ok(entry);
  assert.equal(entry.from, 'project');
  assert.equal(entry.destination, 'builtin');
  assert.deepEqual(
    entry.projects.map((s) => s.cwd),
    ['/work/alpha/sub', '/work/alpha'],
  );
  assert.ok(
    entry.choices.every((c) => c.session.id !== 'c'),
    "another project's conversations",
  );
});

test('agentEntry: a group matched by folder when its key is not an office project', () => {
  const a = make('a', { cwd: '/work/alpha' });
  const entry = agentEntry(zones([a]), {
    at: 'group',
    key: '/some/path/key',
    cwds: ['/work/alpha'],
  });
  assert.deepEqual(
    entry?.projects.map((s) => s.id),
    ['a'],
  );
});

test('agentEntry: null without a folder of the office (never a guessed one)', () => {
  const a = make('a', { cwd: '/work/alpha' });
  assert.equal(agentEntry(zones([a]), { at: 'group', key: 'nope', cwds: ['/elsewhere'] }), null);
  assert.equal(agentEntry(null, { at: 'header' }), null);
  assert.equal(agentEntry(zones([]), { at: 'header' }), null);
  // A remote office's project is not launched here.
  const remote = make('r', {
    remote: { officeId: 'o', officeName: 'O' } as unknown as Session['remote'],
  });
  assert.equal(agentEntry(zones([remote]), { at: 'header' }), null);
});

test("agentEntry: the header offers every project's folders, the manager's groups first", () => {
  const a = make('a', { cwd: '/work/alpha', project: 'alpha', updatedAt: now - 1000 });
  const b = make('b', { cwd: '/work/beta', project: 'beta', updatedAt: now - 5000 });
  const away = make('w', { cwd: '/work/gamma', project: 'gamma' });
  const z = zones([a, b], [away]);
  const plain = agentEntry(z, { at: 'header' });
  assert.deepEqual(
    plain?.projects.map((s) => s.cwd),
    ['/work/alpha', '/work/beta', '/work/gamma'],
  );
  const ordered = agentEntry(z, { at: 'header' }, [projectKey(b)]);
  assert.deepEqual(
    ordered?.projects.map((s) => s.cwd),
    ['/work/beta', '/work/alpha', '/work/gamma'],
  );
  assert.equal(ordered?.destination, 'builtin');
  // An away-only project's conversation is offered too, with its own zone (it comes back).
  const choice = plain?.choices.find((c) => c.session.id === 'w');
  assert.ok(choice, "the away-only project's conversation");
  assert.equal(choice.zone, 'waiting');
  assert.ok(plain?.choices.some((c) => c.session.id === 'a' && c.zone === 'office'));
  assert.equal(new Set(plain?.choices.map((c) => c.session.id)).size, plain?.choices.length);
});

const header: TermAddScope = { at: 'header' };
const entryOf = () => agentEntry(zones([make('a')]), header);

test('addItems: hidden screen content refuses both with the reason', () => {
  const items = addItems({
    hidden: true,
    launchable: true,
    entry: entryOf(),
    scope: header,
    options: { folders: ['/h'] },
    loading: { agent: false, shell: false },
  });
  assert.equal(items.agent.available, false);
  assert.equal(items.shell.available, false);
  assert.equal(items.agent.reason, m().shell.manager.hidden);
});

test("addItems: main's refusal for an empty terminal is shown as is", () => {
  const items = addItems({
    hidden: false,
    launchable: true,
    entry: entryOf(),
    scope: header,
    options: { refusal: m().launch.builtinOff, folders: [] },
    loading: { agent: false, shell: false },
  });
  assert.equal(items.agent.available, true);
  assert.deepEqual(items.shell, { available: false, reason: m().launch.builtinOff });
});

test('addItems: loading, no destination, no project, a group folder main does not offer', () => {
  const a = m().shell.managerAdd;
  const loading = addItems({
    hidden: false,
    launchable: true,
    entry: null,
    scope: header,
    options: null,
    loading: { agent: true, shell: true },
  });
  assert.equal(loading.agent.reason, a.loading);
  assert.equal(loading.shell.reason, a.loading);
  assert.equal(
    addItems({
      hidden: false,
      launchable: false,
      entry: entryOf(),
      scope: header,
      options: null,
      loading: { agent: false, shell: false },
    }).agent.reason,
    a.agentUnavailable,
  );
  const group: TermAddScope = { at: 'group', key: 'k', cwds: ['/x'] };
  const items = addItems({
    hidden: false,
    launchable: true,
    entry: null,
    scope: group,
    options: { folders: ['/y', '/h'] },
    loading: { agent: false, shell: false },
  });
  assert.equal(items.agent.reason, a.noProject);
  // A group folder past the header's few recent ones still opens (main checks every known one).
  assert.deepEqual(items.shell, { available: true, reason: '' });
  const empty = addItems({
    hidden: false,
    launchable: true,
    entry: null,
    scope: { at: 'group', key: 'k', cwds: [] },
    options: { folders: ['/h'] },
    loading: { agent: false, shell: false },
  });
  assert.equal(empty.shell.reason, a.noFolder);
  assert.equal(
    addItems({
      hidden: false,
      launchable: true,
      entry: null,
      scope: header,
      options: { folders: ['/h'] },
      loading: { agent: false, shell: false },
    }).agent.reason,
    a.noProjects,
  );
  const ok = addItems({
    hidden: false,
    launchable: true,
    entry: entryOf(),
    scope: { at: 'group', key: 'k', cwds: ['/z', '/y'] },
    options: { folders: ['/y'] },
    loading: { agent: false, shell: false },
  });
  assert.deepEqual(ok.shell, { available: true, reason: '' });
  assert.equal(groupShellFolder(['/z', '/y']), '/z');
  assert.equal(groupShellFolder([]), null);
});

test("folderLabel: ~ only for main's own home folder", () => {
  assert.equal(folderLabel('/Users/me', '/Users/me'), '~');
  assert.equal(folderLabel('/Users/me/work/a', '/Users/me'), '~/work/a');
  assert.equal(folderLabel('/Users/other/work', '/Users/me'), '/Users/other/work');
  assert.equal(folderLabel('/Users/meme/x', '/Users/me'), '/Users/meme/x');
  assert.equal(folderLabel('/Users/me/x', undefined), '/Users/me/x');
});

test('addItems: each item waits only for its own answer; an unreadable office is said on the agent item', () => {
  const a = m().shell.managerAdd;
  // Main answered, the office not yet: the empty terminal is ready, the agent session waits.
  const mainFirst = addItems({
    hidden: false,
    launchable: true,
    entry: null,
    scope: header,
    options: { folders: ['/h'] },
    loading: { agent: true, shell: false },
  });
  assert.deepEqual(mainFirst.shell, { available: true, reason: '' });
  assert.equal(mainFirst.agent.reason, a.loading);
  const failed = addItems({
    hidden: false,
    launchable: true,
    entry: null,
    scope: header,
    options: { folders: ['/h'] },
    loading: { agent: false, shell: false },
    officeFailed: true,
  });
  assert.equal(failed.agent.reason, a.officeFailed);
  assert.deepEqual(failed.shell, { available: true, reason: '' });
});

test('addMenuKey: ⌘N only', () => {
  const key = (patch: object) => ({
    key: 'n',
    code: 'KeyN',
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...patch,
  });
  assert.equal(addMenuKey(key({})), true);
  assert.equal(addMenuKey(key({ key: 'ㅜ' })), true, 'Korean input keeps the physical key');
  assert.equal(addMenuKey(key({ metaKey: false })), false);
  assert.equal(addMenuKey(key({ shiftKey: true })), false);
  assert.equal(addMenuKey(key({ ctrlKey: true })), false);
  assert.equal(addMenuKey(key({ isComposing: true })), false);
  assert.equal(addMenuKey(key({ type: 'keyup' })), false);
  assert.equal(addMenuKey(key({ key: 'w', code: 'KeyW' })), false);
});

test('builtinShellPlan: the login shell as a login shell, with the session marker', () => {
  const plan = builtinShellPlan(
    '/bin/zsh',
    '/work/a b',
    { PATH: '/usr/bin', TMUX: '/tmp/x', ORCA_TAB_ID: 't', HOME: '/h' },
    'ao-1',
  );
  assert.deepEqual(plan.spec.argv, ['/bin/zsh', '-l']);
  assert.equal(plan.spec.cwd, '/work/a b');
  assert.equal(plan.spec.id, 'ao-1');
  assert.equal(plan.spec.env[TERM_SESSION_ENV], 'ao-1');
  assert.equal(plan.spec.env.PATH, '/usr/bin');
  assert.equal(plan.spec.env.TMUX, undefined);
  assert.equal(plan.spec.env.ORCA_TAB_ID, undefined);
  assert.equal(plan.command, "'/bin/zsh' '-l'");
  assert.ok(plan.spec.cols > 0 && plan.spec.rows > 0);
  // An agent's environment is the same base, its folder first on PATH.
  const agent = builtinEnv({ PATH: '/usr/bin' }, '/opt/bin/claude', 'claude', 'ao-2');
  const base = builtinShellEnv({ PATH: '/usr/bin' }, 'ao-2');
  assert.equal(agent[TERM_SESSION_ENV], base[TERM_SESSION_ENV]);
  assert.ok(agent.PATH.startsWith('/opt/bin'));
});

function deps(patch: Partial<TermShellDeps> = {}) {
  const created: unknown[] = [];
  const events: string[] = [];
  const d: TermShellDeps = {
    supported: true,
    enabled: () => true,
    hidden: () => false,
    home: '/h',
    folders: async () => ['/work/a', '/h'],
    loginShell: async () => '/bin/zsh',
    directory: async () => true,
    terminals: {
      create: async (spec) => {
        created.push(spec);
        events.push('create');
        return { id: spec.id ?? 'x' } as never;
      },
    },
    preflight: async () => {
      events.push('preflight');
      return { release: () => events.push('release') };
    },
    env: { PATH: '/usr/bin' },
    newId: () => 'ao-new',
    ...patch,
  };
  return { d, created, events };
}

test('startShell: creates the session in an offered folder, handed over first, released after', async () => {
  const { d, created, events } = deps();
  assert.equal(await startShell(d, '/work/a'), 'ao-new');
  assert.deepEqual(events, ['preflight', 'create', 'release']);
  const spec = created[0] as { argv: string[]; cwd: string };
  assert.deepEqual(spec.argv, ['/bin/zsh', '-l']);
  assert.equal(spec.cwd, '/work/a');
});

test('startShell: refusals and failures say why; nothing created', async () => {
  const off = deps({ enabled: () => false });
  await assert.rejects(startShell(off.d, '/work/a'), { message: m().launch.builtinOff });
  const hidden = deps({ hidden: () => true });
  await assert.rejects(startShell(hidden.d, '/work/a'), { message: m().shell.term.hidden });
  const unsupported = deps({ supported: false });
  await assert.rejects(startShell(unsupported.d, '/work/a'), {
    message: m().launch.builtinUnsupported,
  });
  const other = deps();
  await assert.rejects(startShell(other.d, '/etc'), /bad shell folder/);
  const gone = deps({ directory: async () => false });
  await assert.rejects(startShell(gone.d, '/work/a'), { message: m().tmux.folderMissing });
  for (const x of [off, hidden, unsupported, other, gone]) assert.equal(x.created.length, 0);

  const failing = deps({
    terminals: {
      create: async () => {
        throw new Error('boom');
      },
    },
  });
  await assert.rejects(startShell(failing.d, '/work/a'), {
    message: m().launch.builtinFailed('boom'),
  });
  assert.deepEqual(failing.events, ['preflight', 'release']);
  const closed = deps({
    terminals: {
      create: async () => {
        throw new TermHostError('closed', 'gone');
      },
    },
  });
  await assert.rejects(startShell(closed.d, '/work/a'), { message: m().launch.builtinUncertain });
});

test('startShell: hidden while the folder was checked starts nothing', async () => {
  let hidden = false;
  const late = deps({
    hidden: () => hidden,
    preflight: async () => {
      hidden = true;
      return { release: () => {} };
    },
  });
  await assert.rejects(startShell(late.d, '/work/a'), { message: m().shell.term.hidden });
  assert.equal(late.created.length, 0);
});

test('termAddOptions: the header lists the recent few and home; hidden meanwhile: refusal only', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `/w/${i}`);
  const listed = await termAddOptions(deps({ folders: async () => [...many, '/h'] }).d);
  assert.equal(listed.folders.length, TERM_ADD_FOLDERS);
  assert.equal(listed.folders.at(-1), '/h');
  let hidden = false;
  const late = deps({
    hidden: () => hidden,
    folders: async () => {
      hidden = true;
      return ['/secret', '/h'];
    },
  });
  assert.deepEqual(await termAddOptions(late.d), {
    refusal: m().shell.term.hidden,
    folders: [],
  });
});

test('startShell: an old session folder past the header list is accepted; hidden while read: refused', async () => {
  const many = [...Array.from({ length: 20 }, (_, i) => `/w/${i}`), '/h'];
  const old = deps({ folders: async () => many });
  assert.equal(await startShell(old.d, '/w/0'), 'ao-new');
  let hidden = false;
  const late = deps({
    hidden: () => hidden,
    folders: async () => {
      hidden = true;
      return ['/work/a'];
    },
  });
  await assert.rejects(startShell(late.d, '/work/a'), { message: m().shell.term.hidden });
  assert.deepEqual(late.events, [], 'no handover, nothing created');
});

test('IPC scope: the manager window may make only its few service calls, from its top frame', () => {
  assert.deepEqual([...MANAGER_CALLS].sort(), ['readReplies', 'returnToOffice', 'snapshot']);
  for (const method of ['snapshot', 'returnToOffice', 'readReplies'])
    assert.equal(managerMayCall(method), true);
  for (const method of ['patch', 'preferences', 'federation', 'outputTarget', 'search', '', 42])
    assert.equal(managerMayCall(method), false);
  // Its ⚙ panel (#535): the built-in terminal's own options only, one plain patch.
  assert.equal(managerMayCall('preferences', [{ builtinTerminalSleep: false }]), true);
  assert.equal(
    managerMayCall('preferences', [
      { builtinTerminalSleepMinutes: 60, builtinTerminalOnTop: true },
    ]),
    true,
  );
  for (const args of [
    [{ privacy: false }],
    [{ builtinTerminalSleep: true, privacy: false }],
    [{ builtinTerminal: false }],
    [{}],
    [[]],
    [null],
    [{ builtinTerminalSleep: true }, { privacy: true }],
    'builtinTerminalSleep',
  ])
    assert.equal(managerMayCall('preferences', args), false, JSON.stringify(args));
  // The session it shows has its results read (#572): marking read, no other receipt.
  const receipts = [{ id: 'n1', version: 'v1' }];
  assert.equal(managerMayCall('notices', [receipts, 'read']), true);
  for (const args of [
    [receipts, 'unread'],
    [receipts, 'viewed'],
    [receipts, 'dismiss'],
    [receipts],
    [receipts, 'read', 'more'],
    undefined,
  ])
    assert.equal(managerMayCall('notices', args), false, JSON.stringify(args));
  // Its own requests ("+" shell included) trust nothing else: another window, or a subframe.
  assert.equal(fromManagerFrame({ manager: true, mainFrame: true }), true);
  assert.equal(fromManagerFrame({ manager: false, mainFrame: true }), false);
  assert.equal(fromManagerFrame({ manager: true, mainFrame: false }), false);
});

test('termAddOptions: the refusal, or the folders and home', async () => {
  assert.deepEqual(await termAddOptions(deps().d), { folders: ['/work/a', '/h'], home: '/h' });
  assert.deepEqual(await termAddOptions(deps({ enabled: () => false }).d), {
    refusal: m().launch.builtinOff,
    folders: [],
  });
  assert.equal(shellRefusal({ supported: true, enabled: () => true, hidden: () => false }), null);
});

test('launch request: a start may ask not to be remembered (only false)', () => {
  const base = {
    intent: { kind: 'resume', session: 'claude:abc' },
    destination: 'builtin',
    action: 'start',
  };
  assert.equal(launchRequestSchema.safeParse(base).success, true);
  assert.equal(launchRequestSchema.safeParse({ ...base, remember: false }).success, true);
  assert.equal(launchRequestSchema.safeParse({ ...base, remember: true }).success, false);
});
