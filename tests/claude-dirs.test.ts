import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OfficeService } from '../server/service.js';
import { readClaudeProcesses, readClaudeProcessesCached } from '../server/adapters/claude-live.js';
import { isSupportFolder, setClaudeExtraRoots } from '../server/adapters/working-location.js';
import { claudeDirFor, claudeExtraDirs, normalizeDir } from '../src/shared/claude-dirs.js';
import { builtinEnv, tmuxSession } from '../desktop/launch/destinations.js';
import { shellCommand } from '../desktop/orca-launch.js';
import { attachCommand } from '../desktop/terminals.js';
import type { LaunchTarget } from '../desktop/launch/core.js';

/*
 * Extra Claude config folders (`Preferences.claudeExtraDirs`): read like the default folder.
 * Every folder here is a synthetic one in a temporary directory; no real ~/.claude* folder or
 * agent is touched.
 */

const now = Date.now();
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
function transcript(id: string, text: string, cwd = '/tmp/office-claude-dirs-demo') {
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
const PROJECT = '-tmp-office-claude-dirs-demo';

/** A temporary home with the default Claude folder and two other config folders. */
async function homes() {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-claude-dirs-'));
  const claude = path.join(temp, '.claude');
  const work = path.join(temp, 'config', 'claude-work');
  const other = path.join(temp, 'config', 'claude-other');
  for (const root of [claude, work, other])
    await mkdir(path.join(root, 'projects', PROJECT), { recursive: true });
  return { temp, claude, work, other };
}

/** Runs `fn` with the Claude env variable cleared, so the default folder is the temp home's. */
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

test('Extra folders: absolute, written one way, each once, never the default folder', () => {
  assert.equal(normalizeDir('/u//./a/../b/'), '/u/b');
  assert.deepEqual(
    claudeExtraDirs(
      {
        claudeExtraDirs: [
          '/u/work/',
          'relative',
          '/u/.claude',
          '/u/.claude/inner',
          '/u/work/inner',
          '/u/./other',
        ],
      },
      '/u/.claude',
    ),
    ['/u/work', '/u/other'],
  );
  assert.deepEqual(claudeExtraDirs(undefined), []);
  assert.equal(claudeDirFor(['/u/work'], '/u/work/projects/p/a.jsonl'), '/u/work');
  assert.equal(claudeDirFor(['/u/work'], '/u/workshop/projects/a.jsonl'), undefined);
  assert.equal(claudeDirFor(['/u/work'], undefined), undefined);
});

test('Sessions of extra folders are collected like the default one, with their own ids', async () => {
  await withoutClaudeEnv(async () => {
    const { temp, claude, work, other } = await homes();
    const service = new OfficeService(path.join(temp, 'data'), temp);
    try {
      const A = 'aaaaaaaa-1111-4111-8111-111111111111';
      const B = 'bbbbbbbb-2222-4222-8222-222222222222';
      const C = 'cccccccc-3333-4333-8333-333333333333';
      await writeFile(path.join(claude, 'projects', PROJECT, `${A}.jsonl`), transcript(A, '기본'));
      await writeFile(path.join(work, 'projects', PROJECT, `${B}.jsonl`), transcript(B, 'work'));
      await writeFile(path.join(other, 'projects', PROJECT, `${C}.jsonl`), transcript(C, 'other'));
      service.store.preferences({ enabledProviders: ['claude'] });
      // Without extra folders: the default folder only, as before.
      let snapshot = await service.refresh();
      assert.deepEqual(
        snapshot.sessions.map((s) => s.nativeId),
        [A],
      );
      // Settings persist through the RPC, written one way; the next pass reads the folder too.
      await service.call('preferences', [{ claudeExtraDirs: [`${work}/./`] }]);
      assert.deepEqual(service.store.preferences().claudeExtraDirs, [work]);
      snapshot = await service.refresh();
      const byNative = new Map(snapshot.sessions.map((s) => [s.nativeId, s]));
      assert.deepEqual([...byNative.keys()].sort(), [A, B]);
      assert.equal(byNative.get(A)!.id, `claude:${A}`);
      assert.equal(byNative.get(B)!.id, `claude:${B}`);
      assert.equal(byNative.get(B)!.sourcePath, path.join(work, 'projects', PROJECT, `${B}.jsonl`));
      await service.call('preferences', [{ claudeExtraDirs: [work, other] }]);
      snapshot = await service.refresh();
      const ids = snapshot.sessions.map((s) => s.id);
      assert.equal(new Set(ids).size, ids.length);
      assert.equal(ids.length, 3);
      // Removed: not read any more, and what is kept of its sessions is not called missing.
      await service.call('preferences', [{ claudeExtraDirs: [other] }]);
      await service.refresh();
      const missing = service.store.db
        .prepare('SELECT missing FROM source_state WHERE id=?')
        .get(`claude:${B}`) as { missing: number } | undefined;
      assert.equal(missing?.missing ?? 0, 0);
      // The default folder, or a folder inside it, is refused.
      await assert.rejects(service.call('preferences', [{ claudeExtraDirs: [claude] }]));
      await assert.rejects(
        service.call('preferences', [{ claudeExtraDirs: [path.join(claude, 'x')] }]),
      );
      await assert.rejects(service.call('preferences', [{ claudeExtraDirs: ['relative'] }]));
    } finally {
      service.stop();
      await rm(temp, { recursive: true, force: true });
    }
  });
});

test('A folder linked into the default one is read once; a missing one changes nothing', async () => {
  await withoutClaudeEnv(async () => {
    const { temp, claude } = await homes();
    const linked = path.join(temp, 'config', 'linked');
    await mkdir(linked, { recursive: true });
    await symlink(path.join(claude, 'projects'), path.join(linked, 'projects'));
    const service = new OfficeService(path.join(temp, 'data'), temp);
    try {
      const A = 'aaaaaaaa-1111-4111-8111-111111111111';
      await writeFile(path.join(claude, 'projects', PROJECT, `${A}.jsonl`), transcript(A, '공유'));
      service.store.preferences({
        enabledProviders: ['claude'],
        claudeExtraDirs: [linked, path.join(temp, 'config', 'missing')],
      });
      const snapshot = await service.refresh();
      assert.deepEqual(
        snapshot.sessions.map((s) => [s.id, s.sourcePath]),
        [[`claude:${A}`, path.join(claude, 'projects', PROJECT, `${A}.jsonl`)]],
      );
      assert.equal(snapshot.connectors.find((c) => c.provider === 'claude')?.state, 'connected');
    } finally {
      service.stop();
      await rm(temp, { recursive: true, force: true });
    }
  });
});

test('Live process records are read from every folder; a recycled PID never hides another', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-claude-dirs-live-'));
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
    await writeFile(path.join(a, '303.json'), record(303, 'cccccccc-old', 'then'));
    await writeFile(path.join(b, '303.json'), record(303, 'dddddddd-new', 'now'));
    const records = await readClaudeProcesses([a, b, path.join(temp, 'none')]);
    assert.deepEqual(records.map((r) => `${r.pid}:${r.sessionId}`).sort(), [
      '101:aaaaaaaa-1111',
      '202:bbbbbbbb-2222',
      '303:cccccccc-old',
      '303:dddddddd-new',
    ]);
    assert.equal((await readClaudeProcessesCached([a, b], new Map())).length, 4);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('Extra folders are support folders, never where the work is', () => {
  assert.equal(isSupportFolder('/data/claude-work/plans/a.md', '/u', {}), false);
  setClaudeExtraRoots(['/data/claude-work']);
  try {
    assert.equal(isSupportFolder('/data/claude-work/plans/a.md', '/u', {}), true);
  } finally {
    setClaudeExtraRoots([]);
  }
});

test('A launch in an extra folder sets CLAUDE_CONFIG_DIR at every destination', () => {
  const target: LaunchTarget = {
    kind: 'resume',
    provider: 'claude',
    cwd: '/tmp/office-claude-dirs-demo',
    nativeId: 'bbbbbbbb-2222-4222-8222-222222222222',
    home: '/data/claude-work',
  };
  const env = { CLAUDE_CONFIG_DIR: '/home/u/.claude', PATH: '/usr/bin' };
  assert.equal(tmuxSession(target).home, '/data/claude-work');
  assert.equal(
    builtinEnv(env, '/bin/claude', 'claude', 'ao-1', undefined, target.home).CLAUDE_CONFIG_DIR,
    '/data/claude-work',
  );
  assert.equal(
    builtinEnv(env, '/bin/claude', 'claude', 'ao-1').CLAUDE_CONFIG_DIR,
    '/home/u/.claude',
  );
  assert.match(
    shellCommand({ provider: 'claude', nativeId: target.nativeId!, home: target.home }, env),
    /CLAUDE_CONFIG_DIR=\/data\/claude-work/,
  );
});

test('One unreadable folder never keeps the others from being read', async () => {
  await withoutClaudeEnv(async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'office-claude-dirs-broken-'));
    // No default folder; the first extra one's `projects` is a file, the second is fine.
    const broken = path.join(temp, 'broken');
    const good = path.join(temp, 'good');
    await mkdir(broken);
    await writeFile(path.join(broken, 'projects'), 'not a folder');
    await mkdir(path.join(good, 'projects', PROJECT), { recursive: true });
    const B = 'bbbbbbbb-2222-4222-8222-222222222222';
    await writeFile(path.join(good, 'projects', PROJECT, `${B}.jsonl`), transcript(B, 'good'));
    const service = new OfficeService(path.join(temp, 'data'), temp);
    try {
      service.store.preferences({ enabledProviders: ['claude'], claudeExtraDirs: [broken, good] });
      const snapshot = await service.refresh();
      assert.deepEqual(
        snapshot.sessions.map((s) => s.id),
        [`claude:${B}`],
      );
    } finally {
      service.stop();
      await rm(temp, { recursive: true, force: true });
    }
  });
});

test('A background job of an extra folder is attached in that folder', () => {
  assert.equal(attachCommand('abcd1234'), 'claude attach abcd1234');
  assert.equal(
    attachCommand('abcd1234', "/data/it's"),
    `CLAUDE_CONFIG_DIR='/data/it'\\''s' claude attach abcd1234`,
  );
});
