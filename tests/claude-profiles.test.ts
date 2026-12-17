import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OfficeService } from '../server/service.js';
import { discoverClaudeProfiles, profileScanDirs } from '../server/claude-profiles.js';
import { readClaudeProcesses, readClaudeProcessesCached } from '../server/adapters/claude-live.js';
import { isSupportFolder, setClaudeProfileRoots } from '../server/adapters/working-location.js';
import {
  activeClaudeProfiles,
  freeProfileId,
  launcherFor,
  profileBadge,
  profileForPath,
  profileIdFor,
  profileLabelFor,
  normalizeProfileRoot,
  profileLaunchChanged,
  resumeProfile,
} from '../src/shared/claude-profiles.js';
import { agentRuns, useClaudeProfileLaunchers } from '../desktop/launch/agents.js';
import { attachCommand } from '../desktop/terminals.js';
import { TmuxResume, summonSession } from '../desktop/tmux-resume.js';
import { pendingLaunchKey } from '../desktop/pending-launch.js';
import {
  launchProfile,
  profileLaunch,
  profileShellPrefix,
  withProfile,
} from '../desktop/launch/profiles.js';
import { builtinEnv, folderCommand, tmuxSession } from '../desktop/launch/destinations.js';
import { draftIntent } from '../src/shared/launch-sheet.js';
import { launchIntentSchema } from '../src/shared/launch.js';
import type { LaunchTarget } from '../desktop/launch/core.js';
import type { Preferences } from '../src/shared/types.js';
import { quotaExhaustion } from '../src/shared/quota.js';

/*
 * Claude profiles: extra Claude config folders (custom Claude launchers that set
 * CLAUDE_CONFIG_DIR). Every folder here is a synthetic one made in a temporary directory; no
 * real ~/.claude* folder, launcher or agent is touched.
 */

const now = Date.now();
const quote = (w: string) => `'${w.replace(/'/g, `'\\''`)}'`;
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
function transcript(id: string, text: string, cwd = '/tmp/office-profile-demo') {
  return jsonl([
    {
      type: 'user',
      uuid: `u-${id}`,
      parentUuid: null,
      isSidechain: false,
      sessionId: id,
      cwd,
      timestamp: new Date(now - 5000).toISOString(),
      message: { role: 'user', content: text },
    },
    {
      type: 'assistant',
      uuid: `a-${id}`,
      isSidechain: false,
      sessionId: id,
      cwd,
      timestamp: new Date(now - 4000).toISOString(),
      message: {
        id: `m-${id}`,
        role: 'assistant',
        model: 'claude-opus',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: `${text}: done` }],
      },
    },
  ]);
}

/** A temporary home with a default Claude folder and two profile folders. */
async function homes() {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-profiles-'));
  const claude = path.join(temp, '.claude');
  const h100 = path.join(temp, '.claude-h100');
  const glm = path.join(temp, '.claude-glm');
  for (const root of [claude, h100, glm])
    await mkdir(path.join(root, 'projects', '-tmp-office-profile-demo'), { recursive: true });
  return { temp, claude, h100, glm };
}

/** Runs `fn` with the Claude env variable cleared, so the service's default folder is `home`'s. */
async function withoutClaudeEnv<T>(fn: () => Promise<T>): Promise<T> {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}

test('Discovery offers ~/.claude-* folders that look like Claude folders, by name only', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-profile-scan-'));
  try {
    await mkdir(path.join(temp, '.claude-h100', 'projects'), { recursive: true });
    await mkdir(path.join(temp, '.claude-local', 'projects'), { recursive: true });
    // Not a Claude config folder: nothing a Claude folder holds.
    await mkdir(path.join(temp, '.claude-notes'), { recursive: true });
    // The default folder never offers itself.
    await mkdir(path.join(temp, '.claude', 'projects'), { recursive: true });
    await writeFile(path.join(temp, '.claude-file'), 'not a folder');
    const bin = path.join(temp, '.local', 'bin');
    await mkdir(bin, { recursive: true });
    for (const name of ['claude-h100', 'claude-glm', 'codex-x']) {
      await writeFile(path.join(bin, name), '#!/bin/sh\nexit 0\n');
      await chmod(path.join(bin, name), 0o755);
    }
    // Not executable: not a launcher.
    await writeFile(path.join(bin, 'claude-readme'), 'text');
    const env = { AGENT_OFFICE_CLAUDE_PROFILE_SCAN_DIR: temp, PATH: '/usr/bin:/bin' };
    // The test's own folder only: the real home and PATH are never looked at.
    assert.deepEqual(profileScanDirs({ home: '/nowhere', env }), {
      folders: temp,
      launchers: [bin],
    });
    const found = await discoverClaudeProfiles({
      home: '/nowhere',
      env,
      defaultRoot: path.join(temp, '.claude'),
    });
    assert.deepEqual(
      found.folders.map((f) => [f.name, f.id, f.label, f.command]),
      [
        ['.claude-h100', 'h100', 'H100', 'claude-h100'],
        ['.claude-local', 'local', 'LOCAL', undefined],
      ],
    );
    assert.deepEqual(
      found.launchers.map((l) => l.name),
      ['claude-glm', 'claude-h100'],
    );
    assert.equal(found.launchers[1].path, path.join(bin, 'claude-h100'));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('Profile helpers: ids, badges, launcher names and the active list', () => {
  assert.equal(profileIdFor('.claude-h100'), 'h100');
  assert.equal(profileIdFor('.claude-My Work!'), 'my-work');
  assert.equal(profileIdFor('.claude-'), null);
  assert.equal(profileLabelFor('.claude-glm'), 'GLM');
  assert.equal(launcherFor('.claude-h100', ['claude-local', 'claude-h100']), 'claude-h100');
  assert.equal(launcherFor('.claude-h100', ['claude-local']), undefined);
  assert.equal(freeProfileId('h100', ['h100', 'h100-2']), 'h100-3');
  const prefs: Pick<Preferences, 'claudeProfiles'> = {
    claudeProfiles: [
      { id: 'h100', label: 'H100', root: '/u/.claude-h100/' },
      { id: 'off', label: 'OFF', root: '/u/.claude-off', enabled: false },
      // The default folder itself, a folder inside another profile's, a repeated id, a relative path.
      { id: 'dflt', label: 'X', root: '/u/.claude' },
      { id: 'inner', label: 'X', root: '/u/.claude-h100/inner' },
      { id: 'h100', label: 'X', root: '/u/.claude-other' },
      { id: 'rel', label: 'X', root: 'claude-rel' },
      { id: 'glm', label: 'GLM', root: '/u/.claude-glm' },
    ],
  };
  const active = activeClaudeProfiles(prefs, '/u/.claude');
  assert.deepEqual(
    active.map((p) => [p.id, p.root]),
    [
      ['h100', '/u/.claude-h100'],
      ['glm', '/u/.claude-glm'],
    ],
  );
  assert.equal(profileForPath(active, '/u/.claude-h100/projects/x/a.jsonl')?.id, 'h100');
  assert.equal(profileForPath(active, '/u/.claude-h100x/projects/a.jsonl'), undefined);
  assert.equal(profileBadge(prefs, { provider: 'claude', profile: 'h100' }), 'H100');
  // A profile gone from the settings still names where its session came from.
  assert.equal(profileBadge(prefs, { provider: 'claude', profile: 'gone' }), 'GONE');
  assert.equal(profileBadge(prefs, { provider: 'claude' }), null);
  assert.equal(profileBadge(prefs, { provider: 'codex', profile: 'h100' }), null);
  // A folder however it was typed is the folder its files are under.
  assert.equal(normalizeProfileRoot('/u//./.claude-w/../.claude-work/'), '/u/.claude-work');
  const typed = activeClaudeProfiles({
    claudeProfiles: [{ id: 'w', label: 'W', root: '/u/./.claude-work//' }],
  });
  assert.equal(profileForPath(typed, '/u/.claude-work/projects/p/a.jsonl')?.id, 'w');
  // An id given to another folder after its profile was removed never takes the first one's
  // sessions: the badge falls back to the id, a copied resume is refused.
  const reused: Pick<Preferences, 'claudeProfiles'> = {
    claudeProfiles: [{ id: 'work', label: 'NEW', root: '/b/.claude-work' }],
  };
  const old = {
    provider: 'claude' as const,
    profile: 'work',
    sourcePath: '/a/.claude-work/projects/p/x.jsonl',
  };
  assert.equal(profileBadge(reused, old), 'WORK');
  assert.equal(
    profileBadge(reused, { ...old, sourcePath: '/b/.claude-work/projects/p/x.jsonl' }),
    'NEW',
  );
  assert.throws(() => resumeProfile(reused, old, (id) => new Error(`off ${id}`)), /off work/);
  assert.throws(() => launchProfile(reused, 'claude', old));
  assert.equal(
    resumeProfile(reused, { provider: 'claude' }, () => new Error()),
    undefined,
  );
  // Only the desktop app chooses what a profile runs: a new profile, another folder or
  // command is such a change; a label, on/off or removal is not.
  const set = [{ id: 'h', label: 'H', root: '/u/.claude-h', command: 'claude-h' }];
  assert.equal(profileLaunchChanged(set, [{ ...set[0], label: 'X', enabled: false }]), false);
  assert.equal(profileLaunchChanged(set, []), false);
  assert.equal(profileLaunchChanged(set, [{ ...set[0], root: '/u/.claude-h/' }]), false);
  assert.equal(profileLaunchChanged(set, [{ ...set[0], command: '/tmp/x' }]), true);
  assert.equal(profileLaunchChanged(set, [{ ...set[0], root: '/tmp/other' }]), true);
  assert.equal(
    profileLaunchChanged(set, [...set, { id: 'n', label: 'N', root: '/u/.claude-n' }]),
    true,
  );
});

test("A profile's launcher counts as Claude for sleep and restore; nothing else does", () => {
  assert.equal(agentRuns('claude', '/home/u/.local/bin/claude-h100'), false);
  useClaudeProfileLaunchers(() => ['claude-h100', '/opt/x/claude-glm']);
  try {
    assert.equal(agentRuns('claude', '/home/u/.local/bin/claude-h100'), true);
    assert.equal(agentRuns('claude', '/opt/x/claude-glm'), true);
    assert.equal(agentRuns('claude', '/elsewhere/claude-glm'), false);
    assert.equal(agentRuns('codex', '/home/u/.local/bin/claude-h100'), false);
    assert.equal(agentRuns('claude', '/bin/zsh'), false);
  } finally {
    useClaudeProfileLaunchers(() => []);
  }
});

test('Sessions of two Claude folders are collected, each with its profile and its own id', async () => {
  await withoutClaudeEnv(async () => {
    const { temp, claude, h100, glm } = await homes();
    const service = new OfficeService(path.join(temp, 'data'), temp);
    try {
      assert.equal(service.claudeHome, claude);
      const A = 'aaaaaaaa-1111-4111-8111-111111111111';
      const B = 'bbbbbbbb-2222-4222-8222-222222222222';
      const C = 'cccccccc-3333-4333-8333-333333333333';
      const project = '-tmp-office-profile-demo';
      await writeFile(path.join(claude, 'projects', project, `${A}.jsonl`), transcript(A, '기본'));
      await writeFile(path.join(h100, 'projects', project, `${B}.jsonl`), transcript(B, 'h100'));
      await writeFile(path.join(glm, 'projects', project, `${C}.jsonl`), transcript(C, 'glm'));
      service.store.preferences({ enabledProviders: ['claude'] });
      // Without profiles: the default folder only, as before.
      let snapshot = await service.refresh();
      assert.deepEqual(
        snapshot.sessions.map((s) => s.nativeId),
        [A],
      );
      assert.equal(snapshot.sessions[0].profile, undefined);
      assert.equal(snapshot.connectors.find((c) => c.provider === 'claude')?.profiles, undefined);
      // Settings persist through the RPC, and the next pass reads the profile's folder too.
      await service.call('preferences', [
        {
          claudeProfiles: [
            { id: 'h100', label: 'H100', root: h100, command: 'claude-h100' },
            { id: 'glm', label: 'GLM', root: glm, enabled: false },
          ],
        },
      ]);
      assert.deepEqual(
        service.store.preferences().claudeProfiles?.map((p) => [p.id, p.command, p.enabled]),
        [
          ['h100', 'claude-h100', undefined],
          ['glm', undefined, false],
        ],
      );
      snapshot = await service.refresh();
      const byNative = new Map(snapshot.sessions.map((s) => [s.nativeId, s]));
      assert.deepEqual([...byNative.keys()].sort(), [A, B]);
      // The default folder's ids and rows are unchanged; the profile's carry the profile.
      assert.equal(byNative.get(A)!.id, `claude:${A}`);
      assert.equal(byNative.get(A)!.profile, undefined);
      assert.equal(byNative.get(B)!.id, `claude:${B}`);
      assert.equal(byNative.get(B)!.profile, 'h100');
      assert.deepEqual(snapshot.connectors.find((c) => c.provider === 'claude')?.profiles, [
        { id: 'h100', state: 'connected', count: 1 },
      ]);
      // Turned on, the second profile is read as well.
      await service.call('preferences', [
        {
          claudeProfiles: [
            { id: 'h100', label: 'H100', root: h100, command: 'claude-h100' },
            { id: 'glm', label: 'GLM', root: glm },
          ],
        },
      ]);
      snapshot = await service.refresh();
      const ids = snapshot.sessions.map((s) => s.id);
      assert.equal(new Set(ids).size, ids.length);
      assert.equal(snapshot.sessions.find((s) => s.nativeId === C)?.profile, 'glm');
      // The desktop's terminal lookup gets the profile with the identity.
      const identities = new Map(
        service.store.identities([`claude:${B}`, `claude:${A}`]).map((i) => [i.nativeId, i]),
      );
      assert.equal(identities.get(B)?.profile, 'h100');
      assert.equal('profile' in identities.get(A)!, false);
      // Turned off (scheduled passes too, before the next discovery): its sessions are never read
      // again, so none of them comes back as the default folder's.
      await service.call('preferences', [
        {
          claudeProfiles: [
            { id: 'h100', label: 'H100', root: h100, enabled: false },
            { id: 'glm', label: 'GLM', root: glm },
          ],
        },
      ]);
      await writeFile(
        path.join(h100, 'projects', project, `${B}.jsonl`),
        transcript(B, 'h100 again'),
      );
      await (service as unknown as { collect(s: boolean): Promise<unknown> }).collect(true);
      snapshot = await service.refresh();
      assert.equal(snapshot.sessions.find((s) => s.nativeId === B)?.profile, 'h100');
      // Even a file the last pass (or the hot path) still holds is refused.
      const file = path.join(h100, 'projects', project, `${B}.jsonl`);
      const read = (
        service as unknown as {
          readSession(p: string, f: object, m: Map<string, unknown>): Promise<unknown>;
        }
      ).readSession('claude', { path: file, size: 1, mtime: now }, new Map());
      assert.equal(await read, null);
      // A full pass with the profile off never marks its sessions' records as missing.
      await service.refresh();
      const missing = (id: string) =>
        Number(
          service.store.db.prepare('SELECT missing FROM source_state WHERE id=?').get(id)
            ?.missing ?? 0,
        );
      assert.equal(missing(`claude:${B}`), 0);
      // Its folder under another profile: its unchanged records are read again as that one's.
      await service.call('preferences', [
        {
          claudeProfiles: [
            { id: 'gpu', label: 'GPU', root: `${h100}/./` },
            { id: 'glm', label: 'GLM', root: glm },
          ],
        },
      ]);
      // Kept written one way.
      assert.equal(service.store.preferences().claudeProfiles?.[0].root, h100);
      snapshot = await service.refresh();
      assert.equal(snapshot.sessions.find((s) => s.nativeId === B)?.profile, 'gpu');
      assert.equal(missing(`claude:${B}`), 0);
      // Removed (not only off): what is kept of its sessions is still not called missing.
      await service.call('preferences', [
        { claudeProfiles: [{ id: 'glm', label: 'GLM', root: glm }] },
      ]);
      await service.refresh();
      assert.equal(missing(`claude:${B}`), 0);
      // The default folder can never be a profile of itself.
      await assert.rejects(
        service.call('preferences', [{ claudeProfiles: [{ id: 'd', label: 'D', root: claude }] }]),
      );
      // Repeated ids are refused.
      await assert.rejects(
        service.call('preferences', [
          {
            claudeProfiles: [
              { id: 'x', label: 'X', root: h100 },
              { id: 'x', label: 'Y', root: glm },
            ],
          },
        ]),
      );
    } finally {
      service.stop();
      await rm(temp, { recursive: true, force: true });
    }
  });
});

test('A profile folder linked to another root is read once: ids stay unique', async () => {
  await withoutClaudeEnv(async () => {
    const { temp, claude } = await homes();
    const linked = path.join(temp, '.claude-linked');
    await mkdir(linked);
    // The profile's `projects` is the default folder's own (a shared history).
    await symlink(path.join(claude, 'projects'), path.join(linked, 'projects'));
    const missing = path.join(temp, '.claude-missing');
    const service = new OfficeService(path.join(temp, 'data'), temp);
    try {
      const A = 'aaaaaaaa-1111-4111-8111-111111111111';
      await writeFile(
        path.join(claude, 'projects', '-tmp-office-profile-demo', `${A}.jsonl`),
        transcript(A, '공유'),
      );
      service.store.preferences({
        enabledProviders: ['claude'],
        claudeProfiles: [
          { id: 'linked', label: 'L', root: linked },
          { id: 'missing', label: 'M', root: missing },
        ],
      });
      const snapshot = await service.refresh();
      assert.equal(snapshot.sessions.length, 1);
      assert.equal(snapshot.sessions[0].id, `claude:${A}`);
      // Found through the default folder first: it stays the default folder's.
      assert.equal(snapshot.sessions[0].profile, undefined);
      const connector = snapshot.connectors.find((c) => c.provider === 'claude')!;
      assert.equal(connector.state, 'connected');
      assert.deepEqual(
        connector.profiles?.map((p) => [p.id, p.state]),
        [
          ['linked', 'connected'],
          ['missing', 'missing'],
        ],
      );
    } finally {
      service.stop();
      await rm(temp, { recursive: true, force: true });
    }
  });
});

test('Live process records are read from every profile folder, each PID once', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-profile-live-'));
  try {
    const a = path.join(temp, 'a');
    const b = path.join(temp, 'b');
    await mkdir(a);
    await mkdir(b);
    const record = (pid: number, sessionId: string, procStart = 'x') =>
      JSON.stringify({ pid, sessionId, procStart, status: 'busy', updatedAt: now });
    await writeFile(path.join(a, '101.json'), record(101, 'aaaaaaaa-1111'));
    await writeFile(path.join(b, '202.json'), record(202, 'bbbbbbbb-2222'));
    await writeFile(path.join(b, '101.json'), record(101, 'aaaaaaaa-1111'));
    // A stale record of a recycled PID never hides the live one in the other folder.
    await writeFile(path.join(a, '303.json'), record(303, 'cccccccc-old', 'then'));
    await writeFile(path.join(b, '303.json'), record(303, 'dddddddd-new', 'now'));
    const records = await readClaudeProcesses([a, b, path.join(temp, 'none')]);
    assert.deepEqual(records.map((r) => `${r.pid}:${r.sessionId}`).sort(), [
      '101:aaaaaaaa-1111',
      '202:bbbbbbbb-2222',
      '303:cccccccc-old',
      '303:dddddddd-new',
    ]);
    const cached = await readClaudeProcessesCached([a, b], new Map());
    assert.equal(cached.length, 4);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('Profile folders are support folders, never where the work is', () => {
  assert.equal(isSupportFolder('/u/.claude-h100/projects/x', '/u', {}), true);
  assert.equal(isSupportFolder('/u/work/.claude-h100', '/u', {}), false);
  setClaudeProfileRoots(['/data/claude-work']);
  try {
    assert.equal(isSupportFolder('/data/claude-work/plans/a.md', '/u', {}), true);
  } finally {
    setClaudeProfileRoots([]);
  }
});

test('A profile launch runs its launcher in its folder; without one, claude in its folder', async () => {
  const resolved: string[] = [];
  const binary = async (name: string) => {
    resolved.push(name);
    if (name === 'claude-h100') return '/home/u/.local/bin/claude-h100';
    throw new Error('missing');
  };
  assert.deepEqual(
    await profileLaunch({ root: '/home/u/.claude-h100', command: 'claude-h100' }, binary),
    { home: '/home/u/.claude-h100', executable: '/home/u/.local/bin/claude-h100' },
  );
  assert.deepEqual(await profileLaunch({ root: '/home/u/.claude-local' }, binary), {
    home: '/home/u/.claude-local',
  });
  // A launcher that cannot be found is said, never replaced by the default `claude`.
  await assert.rejects(profileLaunch({ root: '/home/u/.claude-x', command: 'claude-x' }, binary));
  // Shell words are no launcher.
  await assert.rejects(
    profileLaunch({ root: '/home/u/.claude-x', command: 'claude; rm -rf /' }, binary),
  );
  assert.deepEqual(resolved, ['claude-h100', 'claude-x']);

  const prefs: Pick<Preferences, 'claudeProfiles'> = {
    claudeProfiles: [
      { id: 'h100', label: 'H100', root: '/home/u/.claude-h100', command: 'claude-h100' },
      { id: 'off', label: 'OFF', root: '/home/u/.claude-off', enabled: false },
    ],
  };
  // A resume or fork follows its conversation; a new session the person's pick.
  assert.equal(launchProfile(prefs, 'claude', { provider: 'claude', profile: 'h100' })?.id, 'h100');
  assert.equal(launchProfile(prefs, 'claude', { provider: 'claude' }), undefined);
  assert.equal(launchProfile(prefs, 'claude', undefined, 'h100')?.id, 'h100');
  assert.equal(launchProfile(prefs, 'codex', undefined, 'h100'), undefined);
  assert.throws(() => launchProfile(prefs, 'claude', { provider: 'claude', profile: 'off' }));

  const base: LaunchTarget = {
    kind: 'resume',
    provider: 'claude',
    cwd: '/tmp/office-profile-demo',
    nativeId: 'bbbbbbbb-2222-4222-8222-222222222222',
    from: { provider: 'claude', profile: 'h100' } as LaunchTarget['from'],
  };
  const target = await withProfile(base, prefs, binary);
  assert.equal(target.home, '/home/u/.claude-h100');
  assert.equal(target.executable, '/home/u/.local/bin/claude-h100');
  assert.equal(target.profileLabel, 'H100');
  // The default folder's conversation is left exactly as it was.
  const plain = { ...base, from: { provider: 'claude' } as LaunchTarget['from'] };
  assert.equal(await withProfile(plain, prefs, binary), plain);

  // Every destination takes the folder and the program.
  const env = { CLAUDE_CONFIG_DIR: '/home/u/.claude', PATH: '/usr/bin' };
  const command = folderCommand(target, env, target.executable);
  assert.match(command, /CLAUDE_CONFIG_DIR=\/home\/u\/\.claude-h100'/);
  assert.match(command, /'\/home\/u\/\.local\/bin\/claude-h100' '--resume'/);
  assert.deepEqual(
    [tmuxSession(target).home, tmuxSession(target).executable],
    ['/home/u/.claude-h100', '/home/u/.local/bin/claude-h100'],
  );
  assert.equal(
    builtinEnv(env, target.executable!, 'claude', 'ao-1', undefined, target.home).CLAUDE_CONFIG_DIR,
    '/home/u/.claude-h100',
  );
  assert.equal(
    builtinEnv(env, '/bin/claude', 'claude', 'ao-1').CLAUDE_CONFIG_DIR,
    '/home/u/.claude',
  );
  // A copied resume command.
  assert.equal(
    profileShellPrefix(prefs.claudeProfiles![0], quote),
    `CLAUDE_CONFIG_DIR='/home/u/.claude-h100' 'claude-h100'`,
  );
  assert.equal(
    profileShellPrefix({ root: '/home/u/.claude-local' }, quote),
    `CLAUDE_CONFIG_DIR='/home/u/.claude-local' claude`,
  );
  assert.equal(profileShellPrefix(undefined, quote), 'claude');
  // A background job of a profile is attached in its folder.
  assert.equal(attachCommand('abcd1234'), 'claude attach abcd1234');
  assert.equal(
    attachCommand('abcd1234', "/u/.claude-it's"),
    `CLAUDE_CONFIG_DIR='/u/.claude-it'\\''s' claude attach abcd1234`,
  );
});

test("A profile's new tmux slot and pending launch are its own; the default's unchanged", () => {
  const tmux = new TmuxResume({ platform: 'darwin' } as never) as unknown as {
    describe(s: object): { token: string; name: string };
  };
  const plain = summonSession('/tmp/office-profile-demo', 'claude', 'Ada');
  const h100 = { ...plain, home: '/home/u/.claude-h100' };
  assert.notEqual(tmux.describe(plain).token, tmux.describe(h100).token);
  assert.notEqual(tmux.describe(plain).name, tmux.describe(h100).name);
  // Its slot is known again as one of our summons from the folder it records.
  const summoned = (row: object) =>
    (tmux as unknown as { summoned(r: object, p: string): boolean }).summoned(row, 'claude');
  const row = { ...tmux.describe(h100), native: '', cwd: plain.cwd, alias: 'Ada' };
  assert.equal(summoned({ ...row, home: '/home/u/.claude-h100' }), true);
  assert.equal(summoned({ ...row, home: '' }), false);
  // Resuming a known conversation is found by its id, whatever the folder.
  const resume = { provider: 'claude' as const, nativeId: 'abc', cwd: '/tmp/x' };
  assert.equal(
    tmux.describe(resume).token,
    tmux.describe({ ...resume, home: '/home/u/.claude-h100' }).token,
  );
  const key = { provider: 'claude', nativeId: 'new', cwd: '/tmp/x', fresh: true, name: 'Ada' };
  assert.equal(pendingLaunchKey(key), 'new:claude:/tmp/x:Ada');
  assert.equal(
    pendingLaunchKey({ ...key, home: '/home/u/.claude-h100' }),
    'new:claude:/tmp/x:Ada:home:/home/u/.claude-h100',
  );
});

test('A new Claude session carries the picked profile; other agents never do', () => {
  const draft = {
    kind: 'new' as const,
    at: 'claude:x',
    provider: 'claude' as const,
    profile: 'h100',
    name: '새 동료',
    forkName: '',
    message: '',
  };
  const intent = draftIntent(draft);
  assert.deepEqual(intent && 'profile' in intent && intent.profile, 'h100');
  assert.ok(launchIntentSchema.safeParse(intent).success);
  const codex = draftIntent({ ...draft, provider: 'codex' });
  assert.ok(codex && !('profile' in codex));
  assert.equal(launchIntentSchema.safeParse({ ...intent, profile: '../escape' }).success, false);
});

test("The default folder's usage limits never mark a profile's session", () => {
  const checkedAt = Date.now();
  const quotas = [
    {
      provider: 'claude' as const,
      state: 'ok' as const,
      checkedAt,
      windows: [
        { key: 'five_hour', label: '5h', usedPercent: 100, resetsAt: checkedAt + 3600_000 },
      ],
    },
  ] as unknown as Parameters<typeof quotaExhaustion>[1];
  const s = { provider: 'claude', model: 'claude-opus' } as Parameters<typeof quotaExhaustion>[0];
  assert.ok(quotaExhaustion(s, quotas, checkedAt));
  assert.equal(quotaExhaustion({ ...s, profile: 'h100' }, quotas, checkedAt), undefined);
});
