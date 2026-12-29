import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gte } from 'semver';
import {
  CLAUDE_LIVE_REPLY_HOOKS,
  CLAUDE_LIVE_REPLY_SINCE,
  claudeLiveReplies,
} from '../desktop/live-reply/claude.js';
import {
  CLAUDE_BUILTIN_SETTINGS,
  CLAUDE_BUILTIN_SETTINGS_SINCE,
} from '../desktop/launch/claude-hooks.js';
import { builtinDestination } from '../desktop/launch/destinations.js';
import type { LaunchTarget } from '../desktop/launch/core.js';
import { LivePlaces, mayTell } from '../desktop/live-reply/places.js';
import {
  DONE_MS,
  LiveReplies,
  LiveReplyViews,
  SILENT_MS,
  type Source,
} from '../desktop/live-replies.js';
import { CLAUDE_SIGNAL_SETTINGS, lastSignalled } from '../desktop/prompts/claude-signals.js';
import { LIVE_REPLY_ENV, SIGNALS_ENV } from '../desktop/terminal-host.js';
import { setLocale } from '../src/shared/i18n/index.js';
import {
  LIVE_TEXT_MAX,
  ownKeys,
  reconcileLive,
  type LiveLocation,
  type LiveReply,
} from '../src/shared/live-reply.js';
import type { OfficeEvent, Session } from '../src/shared/types.js';
import { conversationEvents } from '../src/shared/conversation.js';
import { demoSnapshot } from '../src/lib/demo.js';
import { OfficeService } from '../server/service.js';
import { ServiceBridge } from '../server/bridge.js';

/*
 * Replies shown while they are written: the hook's real shell command, the parts put together,
 * and what the conversation draws beside its record. No agent runs: every event is made up here.
 */

setLocale('ko');
const SID = '8c43571a-afce-4cab-8e7d-1da615e9ef27';
const COMMAND = CLAUDE_LIVE_REPLY_HOOKS.MessageDisplay[0].hooks[0].command;

const event = (over: Record<string, unknown> = {}) => ({
  session_id: SID,
  transcript_path: '/x/y.jsonl',
  cwd: '/x',
  hook_event_name: 'MessageDisplay',
  turn_id: 't1',
  message_id: 'm1',
  index: 0,
  final: false,
  delta: '',
  ...over,
});

const temp = (t: { after(f: () => void): void }) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'office live-')); // A space, as in userData.
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return path.join(root, 'term-live');
};

/** Runs the hook as Claude Code does: `sh -c`, the event's JSON on stdin. */
async function runHook(payload: string, target?: string, shell = '/bin/sh') {
  const child = execFile(shell, ['-c', COMMAND], {
    env: { PATH: '/usr/bin:/bin', ...(target && { [LIVE_REPLY_ENV]: target }) },
  });
  let out = '';
  child.stdout?.on('data', (d) => (out += d));
  child.stderr?.on('data', (d) => (out += d));
  let broken = false;
  child.stdin?.on('error', () => (broken = true));
  child.stdin?.end(payload);
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.deepEqual({ code, out, broken }, { code: 0, out: '', broken: false });
}

test('The hook leaves each part whole: quotes, newlines, Korean, shell words, a large part', async (t) => {
  const dir = temp(t);
  mkdirSync(dir, { mode: 0o700 });
  const target = path.join(dir, 'ao-1');
  writeFileSync(`${target}.on`, '');
  const texts = [
    '그는 "안녕"이라고 말했다.\n두 번째 줄\\n 아님\n',
    `$(touch pwned) \`id\` 'single' "double" %s \\ $HOME ; exit 3\n`,
    '이모지 👩‍💻 탭\t끝\n',
    '가나다 라마바\n'.repeat(5000),
  ];
  for (const [index, delta] of texts.entries())
    await runHook(JSON.stringify(event({ index, delta })), target);
  const files = readdirSync(dir).filter((f) => f !== 'ao-1.on');
  assert.equal(files.length, texts.length);
  const parts = files.map((f) => {
    assert.match(f, /^ao-1\.\d+$/);
    // The owner's alone, whatever the umask.
    assert.equal(statSync(path.join(dir, f)).mode & 0o777, 0o600);
    return claudeLiveReplies.parse(readFileSync(path.join(dir, f), 'utf8'));
  });
  const read = parts.map((p) => (p && p !== 'ignored' ? p : assert.fail()));
  assert.deepEqual(
    read.sort((a, b) => a.index - b.index).map((p) => p.text),
    texts,
  );
});

test('The hook writes nothing where nobody listens, and is bounded where nobody reads', async (t) => {
  const dir = temp(t);
  const one = JSON.stringify(event({ delta: 'x\n' }));
  // Not a session of ours; the app closed; the folder left, but no mark; one it may not write.
  await runHook(one);
  await runHook(one, path.join(dir, 'ao-1'));
  assert.equal(existsSync(dir), false);
  mkdirSync(dir);
  writeFileSync(path.join(dir, '.DS_Store'), '');
  await runHook(one, path.join(dir, 'ao-1'));
  for (const id of ['ao-1', 'ao-2']) writeFileSync(path.join(dir, `${id}.on`), '');
  chmodSync(dir, 0o500);
  await runHook(one, path.join(dir, 'ao-1'));
  chmodSync(dir, 0o700);
  const parts = () => readdirSync(dir).filter((f) => /\.\d+$/.test(f));
  assert.deepEqual(parts(), []);
  // A part past the size limit: cut there, the rest still read, and never taken as a part.
  await runHook(
    JSON.stringify(event({ delta: 'x'.repeat(3 * 1024 * 1024) })),
    path.join(dir, 'ao-1'),
  );
  const [cut] = parts();
  assert.ok(statSync(path.join(dir, cut)).size <= 512 * 1024);
  assert.equal(claudeLiveReplies.parse(readFileSync(path.join(dir, cut), 'utf8')), null);
  // Full (an app that died left the folder): this session adds none, another one may.
  for (let i = 0; i < 400; i++) writeFileSync(path.join(dir, `ao-1.${900000 + i}`), '');
  const before = parts().length;
  await runHook(one, path.join(dir, 'ao-1'));
  assert.equal(parts().length, before);
  await runHook(one, path.join(dir, 'ao-2'));
  assert.equal(parts().length, before + 1);
});

test('A launch gets the signals as they were and the live replies, in one value', async () => {
  const own = JSON.parse(CLAUDE_BUILTIN_SETTINGS).hooks;
  const { MessageDisplay, ...signals } = own;
  assert.deepEqual(signals, JSON.parse(CLAUDE_SIGNAL_SETTINGS).hooks);
  assert.deepEqual(MessageDisplay, CLAUDE_LIVE_REPLY_HOOKS.MessageDisplay);
  assert.ok(MessageDisplay[0].hooks[0].timeout <= 2);
  assert.ok(gte(CLAUDE_BUILTIN_SETTINGS_SINCE, CLAUDE_LIVE_REPLY_SINCE));
  const env = async (over: Partial<LaunchTarget>, version: string) => {
    let made: Record<string, string> = {};
    const d = builtinDestination({
      platform: 'darwin',
      enabled: () => true,
      terminals: {
        create: async (spec) => {
          made = spec.env as Record<string, string>;
          return { id: spec.id! } as never;
        },
        sessions: async () => ({ daemonPid: 1, sessions: [{ id: 'ao-1' } as never] }),
      },
      binary: async () => '/bin/agent',
      version: async () => version,
      directory: async () => true,
      // The app started from such a session: its own is never passed on.
      env: { PATH: '/bin', [LIVE_REPLY_ENV]: '/other/ao-9' },
      wait: async () => {},
      newId: () => 'ao-1',
      signals: (id) => `/s/${id}.log`,
      liveReply: (id) => `/l/${id}`,
    });
    const target = { provider: 'claude', kind: 'new', cwd: '/tmp', ...over } as LaunchTarget;
    const probe = await d.probe(target, false);
    await d.start(target, { probe, hold: () => {} });
    return made;
  };
  const claude = await env({}, '2.1.358');
  assert.equal(claude[LIVE_REPLY_ENV], '/l/ao-1');
  assert.equal(claude[SIGNALS_ENV], '/s/ao-1.log');
  assert.equal((await env({}, '2.1.151'))[LIVE_REPLY_ENV], undefined);
  assert.equal((await env({ provider: 'codex' }, '2.1.358'))[LIVE_REPLY_ENV], undefined);
});

/** As the built-in terminal lists a session launched with the hook. */
const session = (id: string, cwd = '/x', conversation: string | null = SID) => ({
  id,
  cwd,
  argv: [
    '/bin/claude',
    '--settings',
    CLAUDE_BUILTIN_SETTINGS,
    ...(conversation ? ['--session-id', conversation] : []),
  ],
});

/** A listener over made-up files, with its own clock; `ao-1` runs in `/x`. */
function office(t: { after(f: () => void): void }, dir = temp(t)) {
  const clock = { now: 1_800_000_000_000 };
  const out = new Set<string>();
  const pending = new Set<string>();
  const make = () =>
    new LiveReplies({
      dir,
      adapters: [claudeLiveReplies],
      now: () => clock.now,
      allowed: ({ launch, nativeIds = [], reported, record }) =>
        ![launch, reported?.cwd, record, ...nativeIds].some(
          (x) => x && (out.has(x) || pending.has(x)),
        ),
    });
  let live = make();
  live.listen(true);
  live.alive([session('ao-1')]);
  t.after(() => live.stop());
  let n = 0;
  return {
    dir,
    clock,
    /** Folders left out of the office. */
    out,
    /** Folders whose project is not known yet. */
    pending,
    parts: () => readdirSync(dir).filter((f) => /\.\d+$/.test(f)),
    get live() {
      return live;
    },
    /** The app died (its folder stays) and started again. */
    restart() {
      live = make();
      live.listen(true);
      live.alive([session('ao-1')]);
    },
    part(over: Record<string, unknown>, terminal = 'ao-1') {
      const file = path.join(dir, `${terminal}.${++n}`);
      writeFileSync(file, JSON.stringify(event(over)));
      utimesSync(file, clock.now / 1000, clock.now / 1000);
      live.scan();
      return file;
    },
    texts: (id = SID) => live.of('claude', id).map((r) => `${r.state}:${r.text}`),
  };
}

test('Parts grow one message; its files go when it ends, itself a little later', (t) => {
  const o = office(t);
  assert.equal(statSync(o.dir).mode & 0o777, 0o700);
  o.part({ index: 0, delta: '첫 줄\n' });
  o.part({ index: 1, delta: '둘째 줄\n' });
  assert.deepEqual(o.texts(), ['writing:첫 줄\n둘째 줄\n']);
  // Each goes from the disk as it is read.
  assert.deepEqual(o.parts(), []);
  o.part({ index: 2, final: true, delta: '' });
  assert.deepEqual(o.texts(), ['done:첫 줄\n둘째 줄\n']);
  o.clock.now += DONE_MS + 1;
  o.live.scan();
  assert.deepEqual(o.texts(), []);
});

test('Lost and out-of-order parts: never a hole in the text', (t) => {
  const o = office(t);
  o.part({ index: 1, delta: 'b\n' });
  assert.deepEqual(o.texts(), ['writing:']);
  o.part({ index: 0, delta: 'a\n' });
  assert.deepEqual(o.texts(), ['writing:a\nb\n']);
  o.part({ index: 3, delta: 'd\n' });
  o.part({ index: 4, final: true, delta: 'e' });
  const [reply] = o.live.of('claude', SID);
  assert.deepEqual([reply.state, reply.partial, reply.text], ['done', true, 'a\nb\n']);
  o.part({ index: 2, delta: 'c\n' });
  const [whole] = o.live.of('claude', SID);
  assert.deepEqual([whole.partial, whole.text], [undefined, 'a\nb\nc\nd\ne']);
});

test('A message without its end stops: a newer one, a long silence, its terminal gone', (t) => {
  const o = office(t);
  o.part({ delta: 'a\n' });
  o.clock.now += 100;
  o.part({ message_id: 'm2', delta: 'b\n' });
  assert.deepEqual(o.texts(), ['dropped:a\n', 'writing:b\n']);
  o.clock.now += SILENT_MS + 1;
  o.live.scan();
  assert.equal(o.texts().at(-1), 'dropped:b\n');
  // Slow, not stopped: it goes on.
  o.part({ message_id: 'm2', index: 1, delta: 'c\n' });
  assert.equal(o.texts().at(-1), 'writing:b\nc\n');
  // Not known whether it runs: nothing changes. Known gone: everything of it at once.
  o.live.alive(null);
  assert.equal(o.texts().at(-1), 'writing:b\nc\n');
  o.live.alive([session('ao-2')]);
  assert.deepEqual(o.texts(), []);
  assert.deepEqual(readdirSync(o.dir), ['ao-2.on']);
});

test('An app that starts again clears what the last one left, and goes on with the next message', (t) => {
  const o = office(t);
  writeFileSync(path.join(o.dir, 'ao-1.1'), JSON.stringify(event({ delta: 'left\n' })));
  writeFileSync(path.join(o.dir, 'ao-9.on'), '');
  o.restart();
  assert.deepEqual([o.texts(), readdirSync(o.dir)], [[], ['ao-1.on']]);
  // The rest of a message whose start is lost never shows as one.
  o.part({ index: 1, delta: 'b\n' });
  assert.deepEqual(drawn(o.live.of('claude', SID), []), []);
  o.part({ message_id: 'm2', delta: 'c\n' });
  assert.deepEqual(drawn(o.live.of('claude', SID), []), ['c\n']);
});

test('Only a session the office may read is marked; left out later, all of it goes', async (t) => {
  const o = office(t);
  o.clock.now = Date.now(); // The hook's own files carry the real time.
  const sessions = [session('ao-1'), session('ao-2', '/secret')];
  o.out.add('/secret');
  o.live.alive(sessions);
  assert.deepEqual(readdirSync(o.dir), ['ao-1.on']);
  await runHook(JSON.stringify(event({ delta: 'no\n' })), o.live.target('ao-2'));
  assert.deepEqual(o.parts(), []);
  // The real hook to the text.
  await runHook(JSON.stringify(event({ delta: 'yes\n' })), o.live.target('ao-1'));
  o.live.scan();
  assert.equal(o.texts().length, 1);
  // Its own folder left out while it writes.
  o.out.add('/x');
  o.live.listen(true);
  assert.deepEqual(o.texts(), []);
  assert.deepEqual(readdirSync(o.dir), []);
  // Something else in the folder never keeps the marks there.
  o.out.clear();
  o.live.listen(true);
  assert.equal(readdirSync(o.dir).length, 2);
  writeFileSync(path.join(o.dir, '.DS_Store'), '');
  o.live.listen(false);
  assert.deepEqual(readdirSync(o.dir), ['.DS_Store']);
});

test('A message of more parts than may wait still gets its end', async (t) => {
  const o = office(t);
  o.clock.now = Date.now(); // The hook's own files carry the real time.
  for (let index = 0; index < 450; index++) o.part({ index, delta: `${index}\n` });
  await runHook(
    JSON.stringify(event({ index: 450, final: true, delta: '끝' })),
    o.live.target('ao-1'),
  );
  o.live.scan();
  const [reply] = o.live.of('claude', SID);
  assert.deepEqual([reply.state, reply.partial], ['done', undefined]);
  assert.ok(reply.text.endsWith('449\n끝'));
  assert.deepEqual(o.parts(), []);
});

test('A folder of records left out: its session is no longer listened to, whatever its folder', (t) => {
  const o = office(t);
  o.part({ transcript_path: '/other/y.jsonl', delta: 'a\n' });
  assert.equal(o.texts().length, 1);
  o.out.add('/other/y.jsonl');
  o.live.listen(true);
  assert.deepEqual(o.texts(), []);
  assert.deepEqual(readdirSync(o.dir), []);
  o.live.alive([session('ao-1')]);
  assert.deepEqual(readdirSync(o.dir), []);
  // Read again: listened to again.
  o.out.clear();
  o.live.listen(true);
  assert.deepEqual(readdirSync(o.dir), ['ao-1.on']);
});

test('A finished one is kept, not drawn, while the one right after it is written', (t) => {
  const o = office(t);
  o.part({ delta: 'OK', final: true });
  o.clock.now += 800;
  o.part({ message_id: 'm2', delta: 'OK\n' });
  for (let i = 1; i < 4; i++) {
    o.clock.now += DONE_MS;
    o.part({ message_id: 'm2', index: i, delta: 'next\n' });
  }
  const replies = o.live.of('claude', SID);
  assert.deepEqual(
    replies.map((r) => r.state),
    ['dropped', 'writing'],
  );
  const e = { id: 'e', kind: 'assistant', at: replies[0].startedAt, text: 'OK', sourceRef: 'f' };
  assert.deepEqual(drawn(replies, [e as OfficeEvent]), ['OK\nnext\nnext\nnext\n']);
  o.part({ message_id: 'm2', index: 4, final: true });
  o.clock.now += DONE_MS + 1;
  o.live.scan();
  assert.deepEqual(o.texts(), []);
});

test('Left out by the project the collector names: a subfolder, a worktree, work moved there', async (t) => {
  const root = path.dirname(temp(t));
  const git = (...args: string[]) =>
    execFileSync('git', [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ]);
  const repo = (name: string) => {
    const dir = path.join(root, name);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    git('-C', dir, 'init', '-q');
    git('-C', dir, 'commit', '--allow-empty', '-qm', 'init');
    return dir;
  };
  const secret = repo('private-project');
  const open = repo('open-project');
  const tree = path.join(root, 'some-task');
  git('-C', secret, 'worktree', 'add', '-qb', 'task', tree);
  const service = new OfficeService(path.join(root, 'data'), root);
  t.after(() => service.shutdown());
  // A conversation started in the open project that works in the other one now.
  const moved: Session = {
    ...demoSnapshot().sessions[0],
    id: 'claude:moved',
    provider: 'claude',
    nativeId: 'moved',
    cwd: open,
    project: 'private-project',
    workingLocation: { path: secret, at: Date.now(), source: 'file-edit' },
  };
  service.store.upsert([moved], 'claude');
  service.store.preferences({ excludedProjects: ['private-project'] });

  const dir = path.join(root, 'term-live');
  let asked = 0;
  const places: LivePlaces = new LivePlaces(
    (list) => {
      asked++;
      return service.call('projectsAt', [list]) as Promise<LiveLocation[]>;
    },
    () => live.refresh(),
  );
  const live: LiveReplies = new LiveReplies({
    dir,
    adapters: [claudeLiveReplies],
    allowed: (who) => mayTell(who, places.of, (project) => project !== 'private-project'),
  });
  live.listen(true);
  t.after(() => live.stop());
  live.begin('ao-new', path.join(secret, 'src'), session('', '').argv);
  live.begin('ao-resumed', open, session('', '', 'moved').argv);
  const all = [
    session('ao-sub', path.join(secret, 'src')),
    session('ao-tree', tree),
    session('ao-moved', open, 'moved'),
    session('ao-open', path.join(open, 'src')),
    // Without our hook: a shell, another launch.
    { id: 'ao-shell', cwd: open, argv: ['/bin/zsh', '-l'] },
  ];
  live.alive(all);
  // Not known yet: nobody writes.
  assert.deepEqual(readdirSync(dir), []);
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 400 && !ok(); i++) {
      await new Promise((r) => setTimeout(r, 25));
      live.alive(all);
    }
    assert.ok(ok());
  };
  await until(() => readdirSync(dir).length > 0);
  assert.deepEqual(readdirSync(dir), ['ao-open.on']);
  assert.ok(asked > 0);
  // It tells from a subfolder of the other: no mark from then on, nothing kept.
  const say = (n: number, cwd: string) =>
    writeFileSync(
      path.join(dir, `ao-open.${n}`),
      JSON.stringify(event({ message_id: `m${n}`, cwd, delta: 'x\n' })),
    );
  say(1, path.join(open, 'src'));
  live.scan();
  assert.equal(live.of('claude', SID).length, 1);
  say(2, path.join(secret, 'src'));
  say(3, path.join(secret, 'src'));
  live.scan();
  assert.deepEqual([readdirSync(dir), live.of('claude', SID)], [[], []]);
  await until(() => !!places.of({ provider: 'claude', cwd: path.join(secret, 'src') }));
  live.alive(all);
  assert.deepEqual(readdirSync(dir), []);
  // Its record goes on, first still there, then back in the open one: listened to again.
  const recorded = (cwd: string, project: string) =>
    service.store.upsert(
      [
        {
          ...moved,
          id: `claude:${SID}`,
          nativeId: SID,
          cwd,
          project,
          workingLocation: undefined,
          updatedAt: Date.now() + 1000,
          revision: cwd,
        },
      ],
      'claude',
    );
  recorded(path.join(secret, 'src'), 'private-project');
  await until(
    () => places.of({ provider: 'claude', nativeId: SID })?.projects[0] === 'private-project',
  );
  assert.deepEqual(readdirSync(dir), []);
  recorded(open, 'open-project');
  await until(() => readdirSync(dir).length > 0);
  assert.deepEqual(readdirSync(dir), ['ao-open.on']);
  // Read from the catalog, not the stored conversation; what is staged comes first.
  service.store.db.exec(
    "UPDATE session_catalog SET summary=json_set(summary,'$.project','from-catalog') WHERE id='claude:moved'",
  );
  assert.equal(service.store.placeOf('claude:moved')?.project, 'from-catalog');
  assert.deepEqual(
    (await service.projectsAt([{ provider: 'claude', nativeId: 'moved' }]))[0].records,
    moved.sourcePaths ?? [moved.sourcePath],
  );
  service.store.stage([{ ...moved, project: 'staged', revision: 'next' }], 'claude');
  assert.equal(service.store.placeOf('claude:moved')?.project, 'staged');
});

test('May tell: only while every known location is resolved and open', () => {
  const known: Record<string, LiveLocation> = {
    '/open': { projects: ['open'] },
    '/secret': { projects: ['secret'] },
    talk: { projects: ['open'], cwd: '/open', at: 100 },
    fresh: { projects: [] },
    moved: { projects: ['open', 'secret'], cwd: '/open', at: 100 },
    inside: { projects: ['open'], cwd: '/secret', at: 100 },
  };
  const may = (who: Partial<Source>) =>
    mayTell(
      { provider: 'claude', launch: '/open', ...who },
      (p) => known[p.cwd ?? p.nativeId!] ?? null,
      (project) => project !== 'secret',
    );
  assert.equal(may({}), true);
  assert.equal(may({ nativeIds: ['talk'], reported: { cwd: '/open', at: 200 } }), true);
  assert.equal(may({ nativeIds: ['fresh'] }), true);
  // One of them left out, or not known.
  assert.equal(may({ launch: '/secret' }), false);
  assert.equal(may({ launch: '/new' }), false);
  assert.equal(may({ launch: undefined }), false);
  for (const id of ['moved', 'inside', 'unknown']) {
    assert.equal(may({ nativeIds: [id] }), false);
    assert.equal(may({ nativeIds: ['talk', id] }), false);
  }
  // What it told counts until the record goes on.
  for (const cwd of ['/secret', '/new']) {
    assert.equal(may({ nativeIds: ['talk'], reported: { cwd, at: 200 } }), false);
    assert.equal(may({ nativeIds: ['fresh'], reported: { cwd, at: 200 } }), false);
    assert.equal(may({ nativeIds: ['talk'], reported: { cwd, at: 50 } }), true);
    // Only by its own record: a fork's original going on says nothing of the fork.
    assert.equal(may({ nativeIds: ['fresh', 'talk'], reported: { cwd, at: 50 } }), false);
  }
});

test('A conversation whose Claude folder is no longer read is closed before it says anything', () => {
  const known: Record<string, LiveLocation> = {
    '/open': { projects: ['open'] },
    here: { projects: ['open'], cwd: '/open', at: 1, records: ['/home/.claude/a.jsonl'] },
    gone: { projects: ['open'], cwd: '/open', at: 1, records: ['/other/b.jsonl'] },
    fork: { projects: [] },
  };
  const may = (nativeIds: string[], record?: string) =>
    mayTell(
      { provider: 'claude', launch: '/open', nativeIds, record },
      (p) => known[p.cwd ?? p.nativeId!] ?? null,
      () => true,
      (file) => file.startsWith('/home/.claude/'),
    );
  assert.equal(may(['here']), true);
  assert.equal(may(['gone']), false);
  assert.equal(may(['fork', 'here']), true);
  assert.equal(may(['fork', 'gone']), false);
  assert.equal(may(['here'], '/other/b.jsonl'), false);
});

test('Allowed, left out, allowed again; not known yet is as left out', async (t) => {
  const o = office(t);
  const marked = () => readdirSync(o.dir).includes('ao-1.on');
  const tell = async (cwd: string, id: string) => {
    o.clock.now = Date.now();
    await runHook(
      JSON.stringify(event({ message_id: id, cwd, delta: 'x\n' })),
      o.live.target('ao-1'),
    );
    o.live.scan();
  };
  for (const [closed, id] of [
    [o.out, 'a'],
    [o.pending, 'b'],
  ] as const) {
    assert.equal(marked(), true);
    await tell('/x', `${id}1`);
    assert.equal(o.texts().length, 1);
    closed.add('/y');
    // The first one from there is written (the hook knows no folders): read, and the last.
    await tell('/y', `${id}2`);
    assert.deepEqual([o.texts(), readdirSync(o.dir)], [[], []]);
    await tell('/y', `${id}3`);
    assert.deepEqual(readdirSync(o.dir), []);
    o.live.alive([session('ao-1')]);
    assert.equal(marked(), false);
    closed.clear();
    o.live.refresh();
    assert.equal(marked(), true);
  }
  await tell('/x', 'c1');
  assert.deepEqual(o.texts(), ['writing:x\n']);
});

test('Places: asked once together, kept while the collector is away', async () => {
  let now = 0;
  let away = false;
  let changes = 0;
  const asked: number[] = [];
  const places = new LivePlaces(
    async (list) => {
      asked.push(list.length);
      if (away) throw new Error('away');
      return list.map((p) => ({ projects: [p.cwd!.slice(1)] }));
    },
    () => changes++,
    () => now,
  );
  const at = (cwd: string) => places.of({ provider: 'claude', cwd })?.projects[0] ?? null;
  const settle = () => new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([at('/a'), at('/b')], [null, null]);
  await settle();
  assert.deepEqual([asked, changes, at('/a'), at('/b')], [[2], 1, 'a', 'b']);
  away = true;
  now += 2000;
  assert.deepEqual([at('/a'), at('/c')], ['a', null]);
  await settle();
  now += 2000;
  assert.deepEqual([at('/a'), at('/c')], ['a', null]);
  await settle();
  away = false;
  now += 2000;
  at('/c');
  await settle();
  assert.equal(at('/c'), 'c');
});

test('Places: slow answers are told as they come; one not used for a while is asked again first', async () => {
  let now = 0;
  let changes = 0;
  let asked = 0;
  let answer = 'open';
  const places = new LivePlaces(
    async (list) => {
      asked++;
      now += 2000; // Slower than an answer stays fresh.
      return list.map(() => ({ projects: [answer] }));
    },
    () => changes++,
    () => now,
  );
  const at = (i: number) => places.of({ provider: 'claude', cwd: `/${i}` })?.projects[0] ?? null;
  const settle = () => new Promise((r) => setTimeout(r, 5));
  for (let i = 0; i < 250; i++) at(i);
  await settle();
  assert.deepEqual([asked, changes, at(0), at(249)], [2, 2, 'open', 'open']);
  await settle();
  answer = 'private';
  now += 60_000;
  assert.equal(at(0), null);
  await settle();
  assert.equal(at(0), 'private');
});

test('Another conversation in the same terminal is asked about for itself', (t) => {
  const o = office(t);
  const run = (nativeId?: string) => o.live.alive([{ ...session('ao-1'), nativeId }]);
  run(SID);
  o.part({ delta: 'a\n' });
  o.out.add(SID);
  run(SID);
  assert.deepEqual(readdirSync(o.dir), []);
  run('other');
  assert.deepEqual(readdirSync(o.dir), ['ao-1.on']);
});

test('Alike messages close together: each keeps its own of the record', (t) => {
  const o = office(t);
  const events: OfficeEvent[] = [];
  for (let i = 0; i < 4; i++) {
    o.part({ message_id: `m${i}`, delta: '네', final: i < 3 });
    if (i < 3) events.push(said(`e${i}`, '네', o.clock.now - T + 50));
    o.clock.now += 1800;
  }
  o.clock.now += 6800;
  o.live.scan();
  assert.deepEqual(drawn(o.live.of('claude', SID), events), ['네']);
});

test('A signal file tells which conversation its terminal runs', () => {
  const line = (id: string) => `v2 {"hook_event_name":"PreToolUse","session_id":"${id}"}\n`;
  assert.equal(lastSignalled(line('a') + line('b') + '{"session_id":"c"}\n'), 'b');
  assert.equal(lastSignalled(''), undefined);
});

test('Without its end told, the next one ends it for good', (t) => {
  const o = office(t);
  o.part({ delta: 'A\n' });
  o.clock.now += 1000;
  o.part({ message_id: 'm2', delta: 'B', final: true });
  assert.deepEqual(o.texts(), ['dropped:A\n', 'done:B']);
  for (let i = 0; i < 80; i++) {
    o.clock.now += 1000;
    o.live.scan();
    assert.ok(!o.texts().some((x) => x.startsWith('writing')), o.texts().join());
  }
  assert.deepEqual(o.texts(), []);
  // A part of it that comes after all starts nothing, and ends nobody else.
  o.part({ message_id: 'm3', delta: 'C\n' });
  o.clock.now += 100;
  o.part({ index: 1, delta: 'late\n' });
  assert.deepEqual(o.texts(), ['writing:C\n']);
});

test('Many messages in a row: only those that may still be mixed up are kept', (t) => {
  const o = office(t);
  let most = 0;
  for (let i = 0; i < 300; i++) {
    o.part({ message_id: `m${i}`, delta: `${i}`, final: true });
    o.clock.now += 4000;
    o.live.scan();
    most = Math.max(most, o.texts().length);
  }
  assert.ok(most <= 25, String(most));
  o.clock.now += DONE_MS;
  o.live.scan();
  assert.deepEqual(o.texts(), []);
});

test('A session being started is marked before it can say anything', async (t) => {
  const o = office(t);
  o.live.alive([]);
  const { argv } = session('ao-1');
  const target = o.live.begin('ao-1', '/x', argv);
  assert.equal(target, path.join(o.dir, 'ao-1'));
  // A list from just before it started takes nothing away; one long after without it does.
  o.live.alive([]);
  assert.deepEqual(readdirSync(o.dir), ['ao-1.on']);
  o.clock.now += 31_000;
  o.live.alive([]);
  assert.deepEqual(readdirSync(o.dir), []);
  o.out.add('/y');
  o.live.begin('ao-2', '/y', argv);
  assert.deepEqual(readdirSync(o.dir), []);
});

test('After a lost part nothing piles up: the beginning stays, the end is still told', (t) => {
  const o = office(t);
  o.part({ index: 0, delta: 'a\n' });
  for (let index = 2; index < 200; index++) o.part({ index, delta: 'x'.repeat(1000) });
  o.part({ index: 200, final: true });
  const [reply] = o.live.of('claude', SID);
  assert.deepEqual([reply.state, reply.partial, reply.text], ['done', true, 'a\n']);
});

test('A finished reply past its time keeps its record from the next one, still written', (t) => {
  const o = office(t);
  o.part({ delta: 'OK', final: true });
  o.clock.now += 400;
  const second = o.clock.now;
  o.part({ message_id: 'm2', delta: 'OK, more\n' });
  const first = said('e', 'OK', second + 50 - T);
  const look = () => {
    const r = reconcileLive(o.live.of('claude', SID), [first]);
    return [r.bubbles.map((b) => [b.key, b.text]), [...r.keys]];
  };
  const right = [[['live:m2', 'OK, more\n']], [['e', 'live:m1']]];
  assert.deepEqual(look(), right);
  o.clock.now += DONE_MS + 1;
  o.part({ message_id: 'm2', index: 1, delta: 'and more\n' });
  assert.deepEqual(o.texts(), ['dropped:OK', 'writing:OK, more\nand more\n']);
  right[0][0][1] = 'OK, more\nand more\n';
  assert.deepEqual(look(), right);
});

test('A key has one owner: a match that does not hold is taken back', () => {
  let owned = new Map<string, string>();
  const shown = new Set<string>();
  const events = [said('a', 'Checking A', 100)];
  const step = (list: LiveReply[]) => {
    const r = reconcileLive(list, events);
    for (const b of r.bubbles) shown.add(b.key);
    owned = ownKeys(owned, list, r, shown);
    const keys = [...events.map((e) => owned.get(e.id) ?? e.id), ...r.bubbles.map((b) => b.key)];
    assert.equal(new Set(keys).size, keys.length, keys.join());
    return keys;
  };
  const l = (text: string, over: Partial<LiveReply> = {}) => live('m1', text, 200, over);
  // Drawn before the record of the message before it came in.
  const early = events.splice(0);
  assert.deepEqual(step([l('Checking')]), ['live:m1']);
  events.push(...early);
  assert.deepEqual(step([l('Checking')]), ['live:m1']); // Taken for it, for now.
  assert.deepEqual(step([l('Checking B')]), ['a', 'live:m1']);
  events.push(said('b', 'Checking B', 300));
  assert.deepEqual(step([l('Checking B', { state: 'done' })]), ['a', 'live:m1']);
  // Settled once the reply is let go.
  assert.deepEqual(step([]), ['a', 'live:m1']);
});

test('A dead collector is never asked, nor started again by it; meanwhile all is closed', async (t) => {
  const dir = path.dirname(temp(t));
  const file = path.join(dir, 'worker.cjs');
  const starts = path.join(dir, 'starts');
  writeFileSync(
    file,
    `require('node:fs').appendFileSync(${JSON.stringify(starts)}, 'x');
    require('node:worker_threads').parentPort.on('message', (m) => {
      if (m.method === 'die') return process.exit(1);
      require('node:worker_threads').parentPort.postMessage({ id: m.id, result: (m.args[0] ?? []).map(() => ({ projects: ['open'] })) });
    });`,
  );
  const bridge = new ServiceBridge(file, undefined, [150]);
  t.after(() => bridge.close(10));
  let asked = 0;
  const places = new LivePlaces(
    (list) => {
      asked++;
      return bridge.call('projectsAt', [list]);
    },
    () => {},
    Date.now,
    () => !bridge.dead,
  );
  const at = () => places.of({ provider: 'claude', cwd: '/x' });
  const until = async (ok: () => unknown) => {
    for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok());
  };
  const count = () => (existsSync(starts) ? readFileSync(starts, 'utf8').length : 0);
  await until(at);
  const failed = () => new Promise((r) => bridge.once('failure', r));
  let gone = failed();
  bridge.call('die').catch(() => {});
  await gone;
  const before = asked;
  assert.equal(at(), null);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([at(), asked, count()], [null, before, 1]);
  // Back by its own recovery: asked again.
  await until(at);
  assert.equal(count(), 2);
  // Its budget is spent: it stays down, however often this looks.
  gone = failed();
  bridge.call('die').catch(() => {});
  await gone;
  for (let i = 0; i < 30; i++) {
    assert.equal(at(), null);
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.deepEqual([count(), bridge.dead], [2, true]);
});

test('What a dead app left is cleared as soon as there is a listener, before it listens', async (t) => {
  const dir = temp(t);
  mkdirSync(dir);
  for (const name of ['ao-1.on', 'ao-1.7']) writeFileSync(path.join(dir, name), '');
  const live = new LiveReplies({ dir, adapters: [claudeLiveReplies] });
  assert.equal(existsSync(dir), false);
  assert.equal(live.on, false);
  await runHook(JSON.stringify(event({ delta: 'x' })), path.join(dir, 'ao-1'));
  assert.equal(existsSync(dir), false);
});

test('Nothing of a launch is kept while not listening', (t) => {
  const o = office(t);
  const { argv } = session('ao-2');
  const kept = () => (o.live as unknown as { starting: Map<string, unknown> }).starting.size;
  o.live.begin('ao-2', '/x', argv);
  assert.equal(kept(), 1);
  o.live.listen(false);
  assert.equal(kept(), 0);
  assert.equal(o.live.begin('ao-2', '/x', argv), path.join(o.dir, 'ao-2'));
  assert.equal(kept(), 0);
  o.live.listen(true);
  assert.deepEqual(readdirSync(o.dir), []);
  o.live.alive([session('ao-2')]);
  assert.deepEqual(readdirSync(o.dir), ['ao-2.on']);
});

test('A link in the folder’s place is never followed, on or off', (t) => {
  const dir = temp(t);
  const other = path.join(path.dirname(dir), 'other');
  mkdirSync(other);
  for (const name of ['report.2026', 'a.on']) writeFileSync(path.join(other, name), 'mine');
  symlinkSync(other, dir);
  const live = new LiveReplies({ dir, adapters: [claudeLiveReplies] });
  live.listen(true);
  live.alive([]);
  live.listen(false);
  live.stop();
  assert.deepEqual(readdirSync(other).sort(), ['a.on', 'report.2026']);
});

test('Not listening: no folder, no file, nothing held — also what a dead app left', (t) => {
  const o = office(t);
  const told: string[] = [];
  o.part({ delta: 'a\n' });
  o.live.onChange = (_, id) => told.push(id);
  o.live.listen(false);
  assert.equal(existsSync(o.dir), false);
  assert.deepEqual(o.texts(), []);
  assert.deepEqual(told, [SID]);
  mkdirSync(o.dir);
  writeFileSync(path.join(o.dir, 'ao-1.7'), 'left');
  new LiveReplies({ dir: o.dir, adapters: [claudeLiveReplies] }).listen(false);
  assert.equal(existsSync(o.dir), false);
});

test('Not the reply: a subagent’s words, another event, a broken file, a path as a session', (t) => {
  const o = office(t);
  o.part({ agent_id: 'sub-1', delta: 'inner\n' });
  o.part({ hook_event_name: 'Stop', delta: 'x\n' });
  o.part({ index: -1, delta: 'x\n' });
  assert.deepEqual(o.texts(), []);
  // Half written: read again later, given up in the end.
  const file = path.join(o.dir, 'ao-1.99');
  writeFileSync(file, '{"session_id":"');
  utimesSync(file, o.clock.now / 1000, o.clock.now / 1000);
  o.live.scan();
  assert.equal(existsSync(file), true);
  o.clock.now += 60_000;
  o.live.scan();
  assert.deepEqual(o.parts(), []);
  assert.throws(() => o.live.target('../x'));
});

test('The text shows as the record would: secrets hidden, an open private key too, cut alike', (t) => {
  const o = office(t);
  o.part({ delta: 'password: hunter2secret\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n' });
  const [reply] = o.live.of('claude', SID);
  assert.doesNotMatch(reply.text, /hunter2|MIIabc|BEGIN/);
  o.part({ message_id: 'm2', delta: 'x'.repeat(LIVE_TEXT_MAX * 6) });
  assert.equal(o.live.of('claude', SID).at(-1)!.text.length, LIVE_TEXT_MAX);
});

test('A window gets only the conversations it shows, and nothing once it stops', () => {
  const sent: string[] = [];
  const reply = { id: 'm', text: 'a', state: 'writing', startedAt: 1, updatedAt: 1 } as LiveReply;
  const views = new LiveReplyViews({ of: (_, id) => (id === 'n1' ? [reply] : []) }, (id) =>
    id === 'remote' ? null : { provider: 'claude', nativeId: id.replace('claude:', '') },
  );
  const viewer = (id: number) => ({
    id,
    send: (of: string, list: LiveReply[]) => sent.push(`${id}:${of}:${list.length}`),
  });
  views.open(viewer(1), 'claude:n1');
  views.open(viewer(2), 'claude:n2');
  views.open(viewer(3), 'remote');
  views.changed('claude', 'n1');
  views.changed('codex', 'n1');
  assert.deepEqual(sent.splice(0), [
    '1:claude:n1:1',
    '2:claude:n2:0',
    '3:remote:0',
    '1:claude:n1:1',
  ]);
  // Shown twice in one page (a remount): closed only when both are.
  views.open(viewer(1), 'claude:n1');
  views.close(1, 'claude:n1');
  sent.length = 0;
  views.changed('claude', 'n1');
  assert.equal(sent.length, 1);
  views.close(1, 'claude:n1');
  views.changed('claude', 'n1');
  views.forget(2);
  views.changed('claude', 'n2');
  assert.equal(sent.length, 1);
});

// ---- Beside the record

const T = 1_800_000_000_000;
const live = (id: string, text: string, at: number, over: Partial<LiveReply> = {}): LiveReply => ({
  id,
  text,
  state: 'writing',
  startedAt: T + at,
  updatedAt: T + at + 500,
  ...over,
});
const said = (id: string, text: string, at: number, over: Partial<OfficeEvent> = {}) =>
  ({ id, kind: 'assistant', at: T + at, text, sourceRef: 'f', ...over }) as OfficeEvent;
const drawn = (l: LiveReply[], e: OfficeEvent[]) => reconcileLive(l, e).bubbles.map((b) => b.text);

test('The record takes a live reply’s place, finished or not, and keeps its key', () => {
  const l = live('m1', '첫 줄\n둘째 줄\n', 0);
  assert.deepEqual(drawn([l], [said('old', '첫 줄\n둘째 줄', -60_000)]), [l.text]);
  // Lines joined or trimmed otherwise are the same words; here it came before the end was told.
  const full = said('e1', '첫 줄\n\n둘째 줄\n셋째 줄', 400);
  for (const state of ['writing', 'dropped'] as const) {
    const r = reconcileLive([{ ...l, state }], [full]);
    assert.deepEqual(r.bubbles, []);
    assert.equal(r.keys.get('e1'), 'live:m1');
  }
  assert.equal(reconcileLive([l], []).bubbles[0].key, 'live:m1');
});

test('Several messages, identical short ones, tools between: one of the record each', () => {
  const a = live('m1', '확인했습니다.', 0, { state: 'done', updatedAt: T + 100 });
  const b = live('m2', '확인했습니다.', 900, { updatedAt: T + 1000 });
  const e1 = said('e1', '확인했습니다.', 90);
  const tool = said('t1', 'Bash', 300, { kind: 'tool' });
  const r = reconcileLive([a, b], [e1, tool]);
  assert.deepEqual(
    r.bubbles.map((x) => x.key),
    ['live:m2'],
  );
  assert.deepEqual([...r.keys], [['e1', 'live:m1']]);
  const e2 = said('e2', '확인했습니다.', 1000);
  assert.deepEqual(
    [...reconcileLive([a, b], [e1, tool, e2]).keys.values()],
    ['live:m1', 'live:m2'],
  );
});

test('A stopped reply never takes the next turn’s message, however alike', () => {
  const a = live('m1', '네', 0, { state: 'dropped', updatedAt: T + 100 });
  const b = live('m2', '네', 9000, { updatedAt: T + 9000 });
  const ask = said('u', '다시', 4000, { kind: 'user' });
  const r = reconcileLive([a, b], [ask, said('e', '네', 9100)]);
  assert.deepEqual([r.bubbles.length, [...r.keys]], [0, [['e', 'live:m2']]]);
  assert.deepEqual([...reconcileLive([a], [ask, said('e', '네', 9100)]).keys], []);
  // Nor the turn's before: its own request lies between.
  const quick = said('u', '또', 9_000 - 400, { kind: 'user' });
  assert.deepEqual(drawn([b], [said('e0', '네', 9_000 - 800), quick]), ['네']);
});

test('Clocks apart: the first one’s record may come after the next one began', () => {
  const a = live('m1', '첫 답변입니다.', 1000, { state: 'done', updatedAt: T + 1300 });
  const b = live('m2', '둘째 답변', 1400, { updatedAt: T + 1500 });
  const e1 = said('e1', '첫 답변입니다.', 1450);
  const e2 = said('e2', '둘째 답변입니다.', 1750);
  const both = reconcileLive([a, b], [e1, e2]);
  assert.deepEqual(
    [both.bubbles, [...both.keys]],
    [
      [],
      [
        ['e1', 'live:m1'],
        ['e2', 'live:m2'],
      ],
    ],
  );
  assert.deepEqual(drawn([a, b], [e1]), ['둘째 답변']);
  // In the same words, still in order.
  const [x, y] = [a, b].map((m) => ({ ...m, text: '네', state: 'done' as const }));
  const same = [e1, e2].map((e) => ({ ...e, text: '네' }));
  assert.deepEqual([...reconcileLive([x, y], same).keys.values()], ['live:m1', 'live:m2']);
  assert.deepEqual(drawn([x, y], same.slice(0, 1)), ['네']);
  // The next one's is never taken for a first one the record has in other words.
  assert.equal(reconcileLive([a, b], [e2]).keys.get('e2'), 'live:m2');
  // Nor for one that only begins alike.
  const c = live('m1', 'OK, checking', 1000, { state: 'done', updatedAt: T + 1100 });
  const d = live('m2', 'OK', 1200, { state: 'done', updatedAt: T + 1250 });
  assert.deepEqual([...reconcileLive([c, d], [said('e', 'OK', 1300)]).keys], [['e', 'live:m2']]);
  // Nor by its time alone, when the words are the next one's.
  const near = reconcileLive([a, b], [said('e', '둘째 답변입니다.', 1390)]);
  assert.deepEqual([...near.keys], [['e', 'live:m2']]);
  // Kept past its time while the next one grows: its record stays its own.
  const ok = live('m1', 'OK', 1000, { state: 'done', updatedAt: T + 1300 });
  const long = live('m2', 'OK\nnext\n', 1400, { updatedAt: T + 20_000 });
  for (const kept of [ok, { ...ok, state: 'dropped' as const, finished: true }]) {
    const r = reconcileLive([kept, long], [said('e', 'OK', 1450)]);
    assert.deepEqual(
      [r.bubbles.map((x) => [x.key, x.text]), [...r.keys]],
      [[['live:m2', 'OK\nnext\n']], [['e', 'live:m1']]],
    );
  }
  // One that was stopped has none to wait for.
  assert.equal(
    reconcileLive([{ ...x, state: 'dropped' }, y], same.slice(1)).keys.get('e2'),
    'live:m2',
  );
});

test('A late part from a folder left out, or without one, is never handed on', (t) => {
  const dir = temp(t);
  const seen: string[] = [];
  const live: LiveReplies = new LiveReplies({
    dir,
    adapters: [claudeLiveReplies],
    // The record went on since, back in the open folder.
    allowed: (who) =>
      mayTell(
        who,
        (p) => (p.nativeId ? { projects: [], cwd: '/x', at: Infinity } : { projects: [p.cwd!] }),
        (project) => project !== '/secret',
      ),
  });
  live.listen(true);
  t.after(() => live.stop());
  live.alive([session('ao-1')]);
  live.onChange = (provider, id) => seen.push(...live.of(provider, id).map((r) => r.text));
  const say = (n: number, cwd?: string) => {
    writeFileSync(
      path.join(dir, `ao-1.${n}`),
      JSON.stringify(event({ message_id: `m${n}`, cwd, delta: `${n}\n` })),
    );
    live.scan();
  };
  say(1, '/secret');
  say(2, undefined);
  assert.deepEqual([seen, live.of('claude', SID)], [[], []]);
  assert.deepEqual(readdirSync(dir), ['ao-1.on']);
  say(3, '/x');
  assert.deepEqual(seen, ['3\n']);
});

test('After /clear, what the conversation before said goes once that one is left out', (t) => {
  const o = office(t);
  o.part({ delta: 'a\n' });
  o.part({ session_id: 'next', message_id: 'm2', delta: 'b\n' });
  assert.deepEqual([o.texts().length, o.texts('next').length], [1, 1]);
  o.out.add(SID);
  o.live.refresh();
  assert.deepEqual([o.texts().length, o.texts('next').length], [0, 1]);
});

test('The hook’s launches are told apart, with the conversations they name', () => {
  const hook = ['/bin/claude', '--settings', CLAUDE_BUILTIN_SETTINGS];
  assert.deepEqual(claudeLiveReplies.launched(hook), []);
  assert.deepEqual(claudeLiveReplies.launched([...hook, '--session-id', 'a']), ['a']);
  assert.deepEqual(
    claudeLiveReplies.launched([...hook, '--session-id', 'a', '--fork-session', '--resume', 'b']),
    ['a', 'b'],
  );
  for (const argv of [
    ['/bin/zsh', '-l'],
    ['/bin/codex'],
    ['/bin/claude', '--settings', CLAUDE_SIGNAL_SETTINGS, '--resume', 'b'],
  ])
    assert.equal(claudeLiveReplies.launched(argv), null);
});

test('One live message the record splits in two: only the rest still shows', () => {
  const l = live('m1', '앞부분입니다.\n\n뒷부분은 쓰는 중\n', 0);
  const r = reconcileLive([l], [said('e1', '앞부분입니다.', 200)]);
  assert.deepEqual(
    r.bubbles.map((b) => [b.key, b.text]),
    [['live:m1:1', '뒷부분은 쓰는 중\n']],
  );
});

test('Never lingers: stopped, the person spoke, or the record went past it', () => {
  const l = live('m1', '쓰다가 멈춘 글\n', 0);
  const stop = said('x', '중단', 700, { kind: 'lifecycle', lifecycle: 'aborted' });
  assert.deepEqual(drawn([l], [stop]), []);
  // A part that comes after either never brings it back.
  const late = { ...l, updatedAt: T + 60_000 };
  assert.deepEqual(drawn([late], [stop]), []);
  assert.deepEqual(drawn([late], [said('u3', '다시', 900, { kind: 'user' })]), []);
  // The request it answers, and one stopped before it, end nothing.
  assert.deepEqual(drawn([l], [said('u', '요청', -500, { kind: 'user' })]), [l.text]);
  assert.deepEqual(drawn([l], [{ ...stop, at: T - 300 }]), [l.text]);
  assert.deepEqual(drawn([l], [said('u2', '다시', 900, { kind: 'user' })]), []);
  // Finished, but the record has it in other words, or only what came after it.
  const done = { ...l, state: 'done' as const };
  assert.deepEqual(drawn([done], [said('e', '다르게 적힌 글', 450)]), []);
  assert.deepEqual(drawn([done], [said('t', 'Bash', 5000, { kind: 'tool' })]), []);
  assert.deepEqual(drawn([done], []), [l.text]);
  // Its end told only after the stop was recorded: it does not come back.
  assert.deepEqual(drawn([done], [stop]), []);
  // Taken as stopped: not drawn, whatever the record says.
  assert.deepEqual(drawn([{ ...l, state: 'dropped' }], []), []);
});

test('Another agent’s message in the middle neither ends, hides nor stands for a reply', () => {
  const note = (id: string, text: string, at: number, from = 'reviewer') =>
    said(id, text, at, { kind: 'agent', agent: { from } });
  const l = live('m1', '확인했습니다.', 0, { updatedAt: T + 400 });
  for (const at of [200, 600, 5000]) {
    const same = note('a', '확인했습니다.', at);
    for (const state of ['writing', 'done'] as const) {
      const r = reconcileLive([{ ...l, state }], [same]);
      assert.deepEqual([r.bubbles.map((b) => b.text), [...r.keys]], [[l.text], []]);
      const recorded = reconcileLive([{ ...l, state }], [same, said('e', '확인했습니다.', 450)]);
      assert.deepEqual([recorded.bubbles, [...recorded.keys]], [[], [['e', 'live:m1']]]);
    }
  }
  // Two agents, and the reply, in the same words: three messages.
  const all = [
    note('a', '확인했습니다.', 100),
    note('b', '확인했습니다.', 200, 'tester'),
    said('e', '확인했습니다.', 300),
  ];
  assert.equal(conversationEvents(all, 'claude').length, 3);
  assert.equal(conversationEvents([...all, note('c', '확인했습니다.', 400)], 'claude').length, 3);
});

test('Lost parts and long messages match their message by what is there', () => {
  const cut = live('m1', '앞부분만', 0, { state: 'done', partial: true });
  assert.deepEqual(drawn([cut], [said('e', '앞부분만 읽혔고 뒤는 잃었다', 480)]), []);
  const text = '가나다라마바사 '.repeat(1000);
  const long = live('m2', text.slice(0, LIVE_TEXT_MAX), 0, { state: 'done' });
  const r = reconcileLive([long], [said('e', text.slice(0, 5990) + '끝', 480)]);
  assert.deepEqual([r.bubbles.length, r.keys.get('e')], [0, 'live:m2']);
});
