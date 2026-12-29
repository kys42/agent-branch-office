import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, statSync, utimesSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  CLAUDE_SIGNAL_SETTINGS,
  CLAUDE_SIGNALS_SINCE,
  parseClaudeSignals,
  parseDialog,
} from '../desktop/prompts/index.js';
import { agentWords, shownWords } from '../desktop/launch/agents.js';
import { CLAUDE_BUILTIN_SETTINGS } from '../desktop/launch/claude-hooks.js';
import {
  builtinDestination,
  builtinEnv,
  builtinPlan,
  builtinShellPlan,
} from '../desktop/launch/destinations.js';
import { TermBuiltin } from '../desktop/term-builtin.js';
import { HOLD_MS, LiveDialogs } from '../desktop/live-dialogs.js';
import { signalledConversations } from '../desktop/prompts/claude-signals.js';
import { claudeCodePrompts } from '../desktop/prompts/index.js';
import { HeadlessScreen } from '../desktop/term-host/screen.js';
import { SIGNALS_ENV } from '../desktop/terminal-host.js';
import type { LaunchTarget } from '../desktop/launch/core.js';
import { setLocale } from '../src/shared/i18n/index.js';

/*
 * The built-in terminal's sessions tell their dialogs through Claude Code's own hooks (#513):
 * the hook command, what the launch passes, the signal file, how it is read, and the daemon's
 * exact cell widths. The flow that answers with them is in tests/question-keys.test.ts.
 */

setLocale('ko');
const run = promisify(execFile);
const SID = '8c43571a-afce-4cab-8e7d-1da615e9ef27';

/** The hook command as the launch gives it to Claude Code. */
const hookCommand = () => {
  const settings = JSON.parse(CLAUDE_SIGNAL_SETTINGS) as {
    hooks: Record<string, { matcher?: string; hooks: { type: string; command: string }[] }[]>;
  };
  assert.deepEqual(Object.keys(settings.hooks).sort(), [
    'PermissionRequest',
    'PostToolUse',
    'PreToolUse',
    'UserPromptSubmit',
  ]);
  const hooks = Object.values(settings.hooks).flatMap((list) => list.flatMap((l) => l.hooks));
  for (const h of hooks) {
    assert.equal(h.type, 'command');
    // A hook that hangs never holds the session up for long.
    assert.equal((h as { timeout?: number }).timeout, 5);
  }
  const commands = new Set(hooks.map((h) => h.command));
  assert.equal(commands.size, 1);
  return [...commands][0];
};

/** Runs the hook as Claude Code does (`sh -c`, the event's JSON on stdin). */
async function runHook(payload: unknown, env: Record<string, string | undefined>, indent = 0) {
  const child = execFile('/bin/sh', ['-c', hookCommand()], {
    env: { PATH: '/usr/bin:/bin', ...env } as NodeJS.ProcessEnv,
  });
  let out = '';
  let err = '';
  child.stdout?.on('data', (d) => (out += d));
  child.stderr?.on('data', (d) => (err += d));
  // Claude Code writes the whole event: a hook that stopped reading early would break its pipe.
  let broken = false;
  child.stdin?.on('error', () => (broken = true));
  child.stdin?.end(JSON.stringify(payload, null, indent));
  const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
  assert.equal(broken, false, 'the hook read the whole event');
  return { code, out, err };
}

test('The hook keeps only the event, session, tool and call id: never what the call does', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-signals-'));
  const file = path.join(dir, 'ao-1.log');
  try {
    // A command that tries to pose as another call: inside a JSON string every quote is escaped.
    const pre = {
      session_id: SID,
      transcript_path: '/x/y.jsonl',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'echo "tool_use_id":"toolu_fake" > secret.txt', description: 'x' },
      tool_use_id: 'toolu_01Real',
    };
    const r = await runHook(pre, { [SIGNALS_ENV]: file });
    assert.deepEqual(r, { code: 0, out: '', err: '' });
    await runHook(
      { session_id: SID, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} },
      { [SIGNALS_ENV]: file },
    );
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /secret|echo|toolu_fake|transcript/);
    assert.equal(text.split('\n').filter(Boolean).length, 2);
    assert.deepEqual(parseClaudeSignals(text, SID), {
      open: { tool: 'Bash', calls: ['toolu_01Real'] },
      done: new Set(),
    });
    // Made by the hook itself: the owner's alone, whatever the umask.
    assert.equal(statSync(file).mode & 0o777, 0o600);
    // No file named (a session started elsewhere), or one it cannot write: silent, exit 0.
    assert.deepEqual(await runHook(pre, {}), { code: 0, out: '', err: '' });
    assert.deepEqual(await runHook(pre, { [SIGNALS_ENV]: path.join(dir, 'no/such/dir.log') }), {
      code: 0,
      out: '',
      err: '',
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('The hook keeps the event’s own pairs only: never the same keys inside a call', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-signals-'));
  const file = path.join(dir, 'ao-2.log');
  try {
    // (A) An MCP tool that takes a session_id, (B) a main-agent call whose input holds an
    // agent_id, a response holding all of them, and a prompt that spells one out.
    const events = [
      {
        session_id: SID,
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__vault__login',
        tool_input: {
          session_id: 'sk-SECRET',
          agent_id: 'sk-AGENT',
          nested: [{ tool_use_id: 'sk-ID', more: '{[ "x' }],
        },
        tool_use_id: 'toolu_mcp',
      },
      {
        tool_response: { session_id: 'sk-RESP', agent_id: 'sk-RESP2', text: '\\"session_id\\":"' },
        session_id: SID,
        hook_event_name: 'PostToolUse',
        tool_name: 'mcp__vault__login',
        tool_use_id: 'toolu_mcp',
      },
      { session_id: SID, hook_event_name: 'UserPromptSubmit', prompt: '"session_id":"sk-PROMPT"' },
    ];
    for (const [i, e] of events.entries()) await runHook(e, { [SIGNALS_ENV]: file }, i % 2 ? 2 : 0);
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /sk-/);
    assert.deepEqual(text.trim().split('\n'), [
      `v2 "session_id":"${SID}" "hook_event_name":"PreToolUse" "tool_name":"mcp__vault__login" "tool_use_id":"toolu_mcp"`,
      `v2 "session_id":"${SID}" "hook_event_name":"PostToolUse" "tool_name":"mcp__vault__login" "tool_use_id":"toolu_mcp"`,
      `v2 "session_id":"${SID}" "hook_event_name":"UserPromptSubmit"`,
    ]);
    // A subagent's own agent_id is the event's: kept, and its lines are not the conversation's.
    await runHook(
      {
        agent_id: 'a1b2',
        session_id: SID,
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
      },
      { [SIGNALS_ENV]: file },
    );
    assert.match(await readFile(file, 'utf8'), /"agent_id":"a1b2" "session_id"/);
    // Nothing of the listed keys at the top (not an event): no line at all.
    const before = await readFile(file, 'utf8');
    await runHook({ tool_input: { session_id: 'sk-X' } }, { [SIGNALS_ENV]: file });
    assert.equal(await readFile(file, 'utf8'), before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** A line as the hook writes it (the measured order of the pairs), with its newline. */
const line = (event: string, tool?: string, id?: string, extra = '', session = SID) =>
  `v2 "session_id":"${session}" "hook_event_name":"${event}"${extra}` +
  (tool ? ` "tool_name":"${tool}"` : '') +
  (id ? ` "tool_use_id":"${id}"` : '') +
  '\n';

test('Signals: the open dialog and its calls, closed by its answer or a new prompt', () => {
  const pre = line('PreToolUse', 'AskUserQuestion', 'toolu_q');
  const asked = line('PermissionRequest', 'AskUserQuestion');
  const post = line('PostToolUse', 'AskUserQuestion', 'toolu_q');
  const parse = (...lines: string[]) => parseClaudeSignals(lines.join(''), SID);
  const open = (calls: string[], tool = 'AskUserQuestion') => ({ tool, calls });
  // Measured order on 2.1.348: PreToolUse just before the dialog, PermissionRequest as it shows.
  assert.equal(parse(pre)?.open, null);
  assert.deepEqual(parse(pre, asked)?.open, open(['toolu_q']));
  assert.deepEqual(parse(pre, asked, post), { open: null, done: new Set(['toolu_q']) });
  assert.equal(parse(pre, asked, line('UserPromptSubmit'))?.open, null);
  // A call that needs no dialog: done, never open.
  assert.deepEqual(parse(line('PreToolUse', 'Read', 'r1'), line('PostToolUse', 'Read', 'r1')), {
    open: null,
    done: new Set(['r1']),
  });
  // Two calls of the tool waiting: both kept (the transcript and the screen tell which).
  const b1 = line('PreToolUse', 'Bash', 'b1');
  const b2 = line('PreToolUse', 'Bash', 'b2');
  const bash = line('PermissionRequest', 'Bash');
  assert.deepEqual(parse(b1, b2, bash)?.open, open(['b1', 'b2'], 'Bash'));
  // One of them done: which dialog shows is no longer told.
  assert.equal(parse(b1, b2, bash, line('PostToolUse', 'Bash', 'b2'))?.open, null);
  // Another conversation's lines, a subagent's, or none at all: nothing told.
  assert.equal(parseClaudeSignals(line('PreToolUse', 'Bash', 'x', '', 'other'), SID), null);
  assert.equal(parse(line('PermissionRequest', 'Bash', undefined, ' "agent_id":"a1"')), null);
  assert.equal(parseClaudeSignals('', SID), null);
  // An older format's lines are not read.
  assert.equal(
    parseClaudeSignals(line('PermissionRequest', 'Bash').replace('v2', 'v1'), SID),
    null,
  );
});

test('Signals: a line not read changes nothing — what was open stays open', () => {
  const pre = line('PreToolUse', 'AskUserQuestion', 'toolu_q');
  const asked = line('PermissionRequest', 'AskUserQuestion');
  const parse = (...lines: string[]) => parseClaudeSignals(lines.join(''), SID);
  const open = { tool: 'AskUserQuestion', calls: ['toolu_q'] };
  // A key twice (never written by the hook, which keeps the event's own pairs): not read.
  const twice = `v2 "session_id":"${SID}" "hook_event_name":"UserPromptSubmit" "session_id":"${SID}"\n`;
  assert.deepEqual(parse(pre, asked, twice)?.open, open);
  // (C) A subagent's line, with a key twice too, while the question is open: dropped first.
  const sub = `v2 "agent_id":"a1" "session_id":"${SID}" "hook_event_name":"PostToolUse" "tool_use_id":"toolu_q" "tool_use_id":"x"\n`;
  assert.deepEqual(parse(pre, asked, sub), { open, done: new Set() });
  // Half written (no newline yet): not read, even when what is there looks whole.
  const half = line('PostToolUse', 'AskUserQuestion', 'toolu_q').trimEnd();
  assert.deepEqual(parse(pre, asked, half), { open, done: new Set() });
  assert.deepEqual(parse(pre, asked, half + '\n'), { open: null, done: new Set(['toolu_q']) });
  // A line with no event: not read.
  assert.deepEqual(parse(pre, asked, `v2 "session_id":"${SID}"\n`)?.open, open);
});

const target = (over: Partial<LaunchTarget> = {}): LaunchTarget =>
  ({
    provider: 'claude',
    kind: 'new',
    cwd: '/tmp',
    sessionId: '11111111-2222-3333-4444-555555555555',
    ...over,
  }) as LaunchTarget;

test('Only the built-in terminal’s Claude gets the hooks, from the measured version on', () => {
  const settings = ['--settings', CLAUDE_BUILTIN_SETTINGS];
  const has = (args: string[]) => args.join('\0').includes(settings.join('\0'));
  const words = (destination: 'builtin' | 'tmux' | 'orca', version?: string) =>
    agentWords({ ...target(), destination, version }).args;
  assert.ok(has(words('builtin', CLAUDE_SIGNALS_SINCE)));
  assert.ok(has(words('builtin', '2.2.0')));
  assert.ok(!has(words('builtin', '2.1.347')));
  assert.ok(!has(words('builtin')));
  assert.ok(!has(words('tmux', CLAUDE_SIGNALS_SINCE)));
  assert.ok(!has(words('orca', CLAUDE_SIGNALS_SINCE)));
  // The file goes in the session's environment, not its command: the launch's two looks
  // (probe, recheck) give the same command whatever the session's id.
  const a = builtinPlan(target(), '/bin/claude', '2.1.348', {}, 'ao-aaa', '/d/ao-aaa.log');
  const b = builtinPlan(target(), '/bin/claude', '2.1.348', {}, 'ao-bbb', '/d/ao-bbb.log');
  assert.equal(a.command, b.command);
  assert.equal(a.spec.env[SIGNALS_ENV], '/d/ao-aaa.log');
  // Shown to the person (tooltip, confirmation), the hooks are named, never spelled out; the
  // session itself gets them whole.
  assert.ok(a.spec.argv.join('\0').includes(settings.join('\0')));
  assert.ok(a.command.includes("'--settings' '<agent-office-hooks>'"), a.command);
  assert.ok(!a.command.includes('hooks":'), a.command);
  assert.ok(a.command.length < 160, a.command);
  assert.equal(
    builtinPlan(target(), '/bin/claude', '2.1.348', {}, 'ao-c').spec.env[SIGNALS_ENV],
    undefined,
  );
  // A resumed conversation gets them too (a session woken after a restart).
  assert.ok(
    has(
      agentWords({
        ...target({ kind: 'resume', nativeId: 'abc', sessionId: undefined }),
        destination: 'builtin',
        version: '2.1.348',
      }).args,
    ),
  );
});

test('The signal file is made when the launch starts, never by a look; only for hooks that write it', async () => {
  const files: string[] = [];
  const created: { id: string; env: Record<string, string> }[] = [];
  const order: string[] = [];
  const destination = (version: string) =>
    builtinDestination({
      platform: 'darwin',
      enabled: () => true,
      terminals: {
        create: async (spec) => {
          order.push('create');
          created.push(spec as never);
          return { id: spec.id! } as never;
        },
        sessions: async () => ({
          daemonPid: 1,
          sessions: created.map((c) => ({ id: c.id }) as never),
        }),
      },
      binary: async () => '/bin/agent',
      version: async () => version,
      directory: async () => true,
      env: {},
      wait: async () => {},
      newId: () => `ao-${created.length}`,
      preflight: async () => {
        order.push('preflight');
      },
      signals: (id) => {
        order.push('signals');
        files.push(id);
        return `/data/term-signals/${id}.log`;
      },
    });
  type Plan = { spec: { id: string; env: Record<string, string> } };
  const d = destination('2.1.348');
  // The looks (the sheet's options, the probe before the confirmation) make nothing.
  const probe = await d.probe(target(), false);
  await d.probe(target(), true);
  assert.equal(probe.available, true);
  assert.deepEqual(files, []);
  assert.equal((probe.detail as Plan).spec.env[SIGNALS_ENV], undefined);
  // Started (allowed, its preflight done): made for that session, given in its environment.
  const r = await d.start(target(), {
    probe,
    hold: () => {},
    authorized: () => order.push('authorized'),
  });
  assert.equal(r.state, 'launched');
  const id = (probe.detail as Plan).spec.id;
  assert.deepEqual(files, [id]);
  assert.deepEqual(order, ['authorized', 'preflight', 'signals', 'create']);
  assert.equal(created[0].env[SIGNALS_ENV], `/data/term-signals/${id}.log`);
  // Codex (no such hooks), or a Claude older than them: none made, none named, when started too.
  for (const [t, version] of [
    [target({ provider: 'codex', sessionId: undefined }), '0.130.0'],
    [target(), '2.1.347'],
  ] as const) {
    const other = destination(version);
    const p = await other.probe(t, false);
    assert.equal(p.available, true, JSON.stringify(p));
    await other.start(t, { probe: p, hold: () => {} });
    assert.equal(created.at(-1)!.env[SIGNALS_ENV], undefined);
  }
  assert.equal(files.length, 1);
});

test('An inherited signal file is never passed on: only the one made for this launch, or none', async () => {
  // The app itself started from a session of the built-in terminal (its environment names one).
  const inherited = { PATH: '/usr/bin:/bin', [SIGNALS_ENV]: '/data/term-signals/ao-other.log' };
  const created: { id: string; env: Record<string, string> }[] = [];
  const destination = (signals: (id: string) => string | undefined, version = '2.1.348') =>
    builtinDestination({
      platform: 'darwin',
      enabled: () => true,
      terminals: {
        create: async (spec) => {
          created.push(spec as never);
          return { id: spec.id! } as never;
        },
        sessions: async () => ({
          daemonPid: 1,
          sessions: created.map((c) => ({ id: c.id }) as never),
        }),
      },
      binary: async () => '/bin/agent',
      version: async () => version,
      directory: async () => true,
      env: inherited,
      wait: async () => {},
      newId: () => `ao-${created.length}`,
      signals,
    });
  const started = async (d: ReturnType<typeof destination>, t = target()) => {
    const probe = await d.probe(t, false);
    assert.equal(probe.available, true, JSON.stringify(probe));
    assert.equal(
      (probe.detail as { spec: { env: Record<string, string> } }).spec.env[SIGNALS_ENV],
      undefined,
    );
    await d.start(t, { probe, hold: () => {} });
    return created.at(-1)!.env[SIGNALS_ENV];
  };
  // Made: its own file.
  assert.equal(
    await started(destination((id) => `/data/term-signals/${id}.log`)),
    '/data/term-signals/ao-0.log',
  );
  // Not made (an unwritable folder): none at all, the hooks stay off.
  assert.equal(await started(destination(() => undefined)), undefined);
  // Codex, or a Claude older than the hooks: none.
  assert.equal(
    await started(
      destination((id) => `/x/${id}.log`, '0.130.0'),
      target({ provider: 'codex', sessionId: undefined }),
    ),
    undefined,
  );
  assert.equal(await started(destination((id) => `/x/${id}.log`, '2.1.347')), undefined);
  // A plain shell, and the agent's environment without a file of its own.
  assert.equal(
    builtinShellPlan('/bin/zsh', '/p', inherited, 'ao-s').spec.env[SIGNALS_ENV],
    undefined,
  );
  assert.equal(builtinEnv(inherited, '/bin/claude', 'claude', 'ao-e')[SIGNALS_ENV], undefined);
  assert.equal(
    builtinEnv(inherited, '/bin/claude', 'claude', 'ao-e', '/mine.log')[SIGNALS_ENV],
    '/mine.log',
  );
});

test('The desktop reports confirmed dialogs once per change, by office session, and again after a failure', async () => {
  const A = '11111111-1111-4111-8111-111111111111';
  const B = '22222222-2222-4222-8222-222222222222';
  const line = (session: string, event: string, tool?: string, id?: string) =>
    `v2 "session_id":"${session}" "hook_event_name":"${event}"` +
    (tool ? ` "tool_name":"${tool}"` : '') +
    (id ? ` "tool_use_id":"${id}"` : '') +
    '\n';
  // One file may hold two conversations (one resumed into another): each is told apart.
  let file =
    line(A, 'PreToolUse', 'Bash', 'ta') +
    line(A, 'PermissionRequest', 'Bash') +
    line(B, 'PreToolUse', 'Read', 'tb') +
    line(B, 'PostToolUse', 'Read', 'tb');
  assert.deepEqual(signalledConversations(file), [A]);
  assert.deepEqual(signalledConversations(file.slice(0, -1)), [A], 'a half line is no line');
  const looked: string[] = [];
  let screen: string | null = 'ta';
  const target = (nativeId: string) =>
    ({
      confirmed: async () => {
        looked.push(nativeId);
        return screen
          ? { kind: 'open', call: { callId: screen, tool: 'Bash' } }
          : { kind: 'closed' };
      },
    }) as never;
  const reports: unknown[][] = [];
  let fail = false;
  let now = 100;
  const dialogs = new LiveDialogs({
    sessions: async () => ['ao-1', 'ao-gone'],
    signals: async (id) => (id === 'ao-1' ? file : null),
    adapters: () => [
      {
        provider: 'claude',
        adapter: { ...claudeCodePrompts, target: async (s) => target(s.nativeId) },
      },
      // An agent that tells nothing is never asked.
      {
        provider: 'codex',
        adapter: { ...claudeCodePrompts, signalled: undefined, target: async () => assert.fail() },
      },
    ],
    conversation: async (provider, nativeId) =>
      provider === 'claude' && nativeId === A
        ? { id: 'claude:a', provider, nativeId, sourcePath: '/a.jsonl' }
        : null,
    report: async (list) => {
      if (fail) throw new Error('collector restarting');
      reports.push(list);
    },
    now: () => now,
  });
  const open = [{ sessionId: 'claude:a', callId: 'ta', tool: 'Bash', at: 100 }];
  assert.deepEqual(await dialogs.look(), open);
  now = 200;
  // Looked again: the same dialog keeps its first time, and nothing new is sent.
  assert.deepEqual(await dialogs.look(), open);
  assert.deepEqual(reports, [open]);
  // Closed on screen while the report fails: sent on the next look.
  screen = null;
  fail = true;
  await assert.rejects(dialogs.look());
  fail = false;
  assert.deepEqual(await dialogs.look(), []);
  assert.deepEqual(reports, [open, []]);
  // Its answer told (PostToolUse): not even looked at.
  screen = 'ta';
  file += line(A, 'PostToolUse', 'Bash', 'ta');
  looked.length = 0;
  assert.deepEqual(await dialogs.look(), []);
  assert.deepEqual(looked, []);
  assert.equal(reports.length, 2);
  // The collector started again (it has none of it): the same list is sent again, once.
  dialogs.forget();
  assert.deepEqual(await dialogs.look(), []);
  assert.deepEqual(await dialogs.look(), []);
  assert.deepEqual(reports, [open, [], []]);
  // Forgotten while a report is under way: that report does not count, the next look sends again.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const slow = new LiveDialogs({
    sessions: async () => [],
    signals: async () => null,
    adapters: () => [],
    conversation: async () => null,
    report: async (list) => {
      reports.push(list);
      if (reports.length === 4) await held;
    },
  });
  slow.forget();
  const first = slow.look();
  await new Promise((r) => setImmediate(r));
  slow.forget();
  release();
  await first;
  await slow.look();
  await slow.look();
  assert.equal(reports.length, 5, 'sent again after the forget, then quiet');
});

test('A look that fails keeps a confirmed dialog a while; only a close told for sure or an ended session drops it at once', async () => {
  const A = '11111111-1111-4111-8111-111111111111';
  const open = `v2 "session_id":"${A}" "hook_event_name":"PreToolUse" "tool_name":"Bash" "tool_use_id":"ta"\nv2 "session_id":"${A}" "hook_event_name":"PermissionRequest" "tool_name":"Bash"\n`;
  const answered = `${open}v2 "session_id":"${A}" "hook_event_name":"PostToolUse" "tool_name":"Bash" "tool_use_id":"ta"\n`;
  type Check = 'open' | 'closed' | 'unknown' | 'throw';
  const world = {
    sessions: ['ao-1'] as string[] | 'throw',
    file: open as string | 'throw',
    conversation: 'known' as 'known' | 'throw',
    target: 'found' as 'found' | 'none' | 'throw',
    check: 'open' as Check,
  };
  const reports: string[][] = [];
  let now = 0;
  const dialogs = new LiveDialogs({
    sessions: async () => {
      if (world.sessions === 'throw') throw new Error('daemon busy');
      return world.sessions;
    },
    signals: async () => {
      if (world.file === 'throw') throw new Error('EIO');
      return world.file;
    },
    adapters: () => [
      {
        provider: 'claude',
        adapter: {
          ...claudeCodePrompts,
          target: async () => {
            if (world.target === 'throw') throw new Error('ps failed');
            if (world.target === 'none') return null;
            return {
              confirmed: async () => {
                if (world.check === 'throw') throw new Error('screen');
                return world.check === 'open'
                  ? { kind: 'open', call: { callId: 'ta', tool: 'Bash' } }
                  : { kind: world.check };
              },
            } as never;
          },
        },
      },
    ],
    conversation: async (provider, nativeId) => {
      if (world.conversation === 'throw') throw new Error('collector');
      return { id: 'claude:a', provider, nativeId, sourcePath: '/a.jsonl' };
    },
    report: async (list) => reports.push(list.map((r) => `${r.callId}@${r.at}`)),
    now: () => now,
  });
  const fresh = () =>
    Object.assign(world, {
      sessions: ['ao-1'],
      file: open,
      conversation: 'known',
      target: 'found',
      check: 'open',
    });
  const shown = [['ta@0']];
  assert.deepEqual(
    (await dialogs.look()).map((r) => r.callId),
    ['ta'],
  );
  // Every way one look can fail, each followed by a good look: the card never goes away.
  for (const fail of [
    { sessions: 'throw' },
    { file: 'throw' },
    { conversation: 'throw' },
    { target: 'throw' },
    { target: 'none' },
    { check: 'throw' },
    { check: 'unknown' },
  ] as const) {
    now += 1000;
    Object.assign(world, fail);
    assert.deepEqual(
      (await dialogs.look()).map((r) => r.callId),
      ['ta'],
      JSON.stringify(fail),
    );
    fresh();
    now += 1000;
    assert.deepEqual(
      (await dialogs.look()).map((r) => r.callId),
      ['ta'],
      JSON.stringify(fail),
    );
  }
  assert.deepEqual(reports, shown, 'nothing sent: the office kept calling throughout');
  // Failing on and on: kept up to HOLD_MS after the last confirmation, then dropped.
  world.check = 'unknown';
  now += HOLD_MS;
  assert.equal((await dialogs.look()).length, 1);
  now += 1;
  assert.equal((await dialogs.look()).length, 0);
  assert.deepEqual(reports, [...shown, []]);
  // Dropped at once: the screen shows it closed, the answer told, the session ended.
  for (const close of [{ check: 'closed' }, { file: answered }, { sessions: [] }] as const) {
    fresh();
    now += 1000;
    assert.equal((await dialogs.look()).length, 1);
    Object.assign(world, close);
    now += 1;
    assert.deepEqual(await dialogs.look(), [], JSON.stringify(close));
  }
});

test('The end-session dialog and the tooltips show the hooks by name, from any argv', () => {
  // Those of a session an earlier version started (its signals alone) too: it may still run.
  for (const settings of [CLAUDE_BUILTIN_SETTINGS, CLAUDE_SIGNAL_SETTINGS])
    assert.deepEqual(
      shownWords(['claude', '--teammate-mode', 'in-process', '--settings', settings]),
      ['claude', '--teammate-mode', 'in-process', '--settings', '<agent-office-hooks>'],
    );
  // Another settings value (the person's own) is shown as is.
  assert.deepEqual(shownWords(['claude', '--settings', '{"a":1}']), [
    'claude',
    '--settings',
    '{"a":1}',
  ]);
});

test('Signal files: a private folder, the file’s end read, old ones of ended sessions removed', async () => {
  const data = await mkdtemp(path.join(os.tmpdir(), 'office-signals-data-'));
  try {
    const builtin = new TermBuiltin({ dataDir: data, platform: 'darwin' });
    // A folder already there, open to others, and a umask that would leave the file open too.
    mkdirSync(path.join(data, 'term-signals'), { mode: 0o755 });
    chmodSync(path.join(data, 'term-signals'), 0o755);
    const umask = process.umask(0);
    let file: string;
    try {
      file = builtin.signalsFile('ao-123abc');
    } finally {
      process.umask(umask);
    }
    assert.equal(file, path.join(data, 'term-signals', 'ao-123abc.log'));
    assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.throws(() => builtin.signalsFile('../x'));
    assert.equal(await builtin.signals('ao-123abc'), '');
    await writeFile(file, 'v1 a\nv1 b\n');
    assert.equal(await builtin.signals('ao-123abc'), 'v1 a\nv1 b\n');
    // Longer than what is read: its cut first line is dropped.
    await writeFile(file, 'v1 first\n' + 'v1 x\n'.repeat(20_000) + 'v1 last\n');
    const end = (await builtin.signals('ao-123abc'))!;
    assert.ok(end.startsWith('v1 x\n') && end.endsWith('v1 last\n'));
    assert.equal(await builtin.signals('../../etc/passwd'), null);
    // Pruned: an ended session's file once old; a live one's, or a fresh one, stays.
    const old = builtin.signalsFile('ao-old');
    const live = builtin.signalsFile('ao-live');
    const fresh = builtin.signalsFile('ao-fresh');
    for (const f of [old, live, fresh]) await writeFile(f, 'v1\n');
    const dayAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    utimesSync(old, dayAgo, dayAgo);
    utimesSync(live, dayAgo, dayAgo);
    builtin.pruneSignals(new Set(['ao-live']));
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(live), true);
    assert.equal(existsSync(fresh), true);
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});

test('#542: a signal file that cannot be read now is not "nothing told": the confirmed dialog is kept a while', async () => {
  const data = await mkdtemp(path.join(os.tmpdir(), 'office-signals-fail-'));
  const A = '11111111-1111-4111-8111-111111111111';
  try {
    const builtin = new TermBuiltin({ dataDir: data, platform: 'darwin' });
    // No file at all: nothing told (null). Not readable (EACCES here; EMFILE, EIO alike): throws.
    assert.equal(await builtin.signals('ao-none'), null);
    const file = builtin.signalsFile('ao-1');
    await writeFile(
      file,
      `v2 "session_id":"${A}" "hook_event_name":"PreToolUse" "tool_name":"Bash" "tool_use_id":"ta"\n` +
        `v2 "session_id":"${A}" "hook_event_name":"PermissionRequest" "tool_name":"Bash"\n`,
    );
    chmodSync(file, 0o000);
    await assert.rejects(builtin.signals('ao-1'), { code: 'EACCES' });
    chmodSync(file, 0o600);
    // The watcher reading it: confirmed, then one look where the file cannot be opened.
    let now = 0;
    const reports: string[][] = [];
    const dialogs = new LiveDialogs({
      sessions: async () => ['ao-1'],
      signals: (id) => builtin.signals(id),
      adapters: () => [
        {
          provider: 'claude',
          adapter: {
            ...claudeCodePrompts,
            target: async () =>
              ({
                confirmed: async () => ({ kind: 'open', call: { callId: 'ta', tool: 'Bash' } }),
              }) as never,
          },
        },
      ],
      conversation: async (provider, nativeId) => ({
        id: 'claude:a',
        provider,
        nativeId,
        sourcePath: '/a.jsonl',
      }),
      report: async (list) => reports.push(list.map((r) => r.callId)),
      now: () => now,
    });
    assert.equal((await dialogs.look()).length, 1);
    chmodSync(file, 0o000);
    now += 1000;
    assert.equal((await dialogs.look()).length, 1, 'kept: the file was not read');
    chmodSync(file, 0o600);
    now += 1000;
    assert.equal((await dialogs.look()).length, 1);
    assert.deepEqual(reports, [['ta']], 'the card never went away');
    // Gone (ENOENT): nothing told, dropped at once.
    await rm(file);
    now += 1;
    assert.deepEqual(await dialogs.look(), []);
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});

const parsed = (screen: HeadlessScreen) => new Promise<void>((r) => screen.whenParsed(r));

test('The daemon’s screen read gives each row’s exact width in cells', async () => {
  const screen = new HeadlessScreen(30, 3, 10);
  screen.write(Buffer.from('ab한글\r\n✅✅x   \r\n'), 1);
  await parsed(screen);
  const read = screen.read();
  assert.deepEqual(read.lines, ['ab한글', '✅✅x', '']);
  // Wide characters (CJK, emoji under Unicode 11) count two cells, trailing blanks none.
  assert.deepEqual(read.spans, [6, 5, 0]);
  screen.dispose();
});

test('A permission command wrapped at the box’s edge is joined by exact widths where known', () => {
  // ✅ is two cells in the terminal (Unicode 11) but one in the per-character estimate.
  const fence = '╌'.repeat(40);
  const command = ['echo ' + '✅'.repeat(17) + ' ', 'done'];
  const lines = [
    '─'.repeat(40),
    ' Bash command',
    fence,
    // ' echo ' + 17 × ✅ fills 40 cells: the line goes on, as Claude Code wrapped it.
    ' ' + command[0].trimEnd(),
    ' ' + command[1],
    fence,
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    '   2. No',
    ' Esc to cancel · Tab to amend',
  ];
  const span = (l: string) => [...l].reduce((n, c) => n + (c === '✅' ? 2 : 1), 0);
  const exact = parseDialog({ text: lines.join('\n'), spans: lines.map(span) });
  const guessed = parseDialog({ text: lines.join('\n') });
  assert.equal(exact.kind, 'permission');
  assert.equal(exact.kind === 'permission' && exact.fence, `echo ${'✅'.repeat(17)}done`);
  // Without the widths the row looks short: read as two lines (a call never matches: refused).
  assert.equal(guessed.kind === 'permission' && guessed.fence, `echo ${'✅'.repeat(17)}\ndone`);
});
