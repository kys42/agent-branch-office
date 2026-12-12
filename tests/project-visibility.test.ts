import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OfficeService } from '../server/service.js';
import { OfficeStore } from '../server/store.js';
import { parseRecords } from '../server/adapters/normalize.js';
import { projectScopeId } from '../server/project-scope.js';
import { projectHidden, projectOptions, toggleProject } from '../src/shared/project-visibility.js';
import type { ProjectChoice, Session, Snapshot } from '../src/shared/types.js';

function record(id: string, cwd: string): Session {
  const session = parseRecords(
    [
      { type: 'session_meta', payload: { id, cwd } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'common task ' + id } },
    ],
    { provider: 'codex', sourcePath: '/sample/' + id + '.jsonl', mtime: Date.now() },
  );
  return {
    ...session,
    project: 'api',
    outputs: [
      { kind: 'file', via: 'write', key: path.join(os.tmpdir(), id + '.md'), at: Date.now() },
    ],
  };
}
async function office(fn: (svc: OfficeService, data: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-project-'));
  const data = path.join(dir, 'data');
  const svc = new OfficeService(data, dir);
  try {
    await fn(svc, data);
  } finally {
    await svc.stop();
    await rm(dir, { recursive: true, force: true });
  }
}

test('Hide one namesake, not both: SQLite, read-only readers, identities and saved copies', () =>
  office(async (svc, data) => {
    const s = svc.store;
    const a = record('first', '/alpha/api'),
      b = record('second', '/beta/api');
    s.upsert([a, b], 'codex');
    const marked = [a, b].map((x) => s.bookmark(x.id, x.events[0].id));
    const output = s.outputs().outputs.find((o) => o.sessionId === a.id)!;
    const choices = (await svc.call('projectChoices')) as ProjectChoice[];
    assert.equal(choices.length, 2);
    assert.deepEqual(choices.map((c) => c.hint).sort(), ['alpha', 'beta']);
    const alpha = choices.find((c) => c.hint === 'alpha')!;
    assert.match(alpha.id, /^[0-9a-f]{64}$/);
    const rule = toggleProject(alpha, s.preferences());
    assert.ok(!JSON.stringify(rule).includes('alpha'), 'the rule carries no parent folder');
    await assert.rejects(
      svc.call('preferences', [
        { projectVisibility: [{ id: 'api', project: 'api', hidden: true }] },
      ]),
    );
    const snapshot = (await svc.call('preferences', [{ projectVisibility: rule }])) as Snapshot;
    assert.deepEqual(
      snapshot.sessions.map((x) => x.id),
      [b.id],
    );
    assert.deepEqual(
      s.identities([a.id, b.id]).map((x) => x.id),
      [b.id],
    );
    assert.equal(s.officeRow(a.id), null);
    assert.equal(s.officeRow(b.id)?.projectScopeId, projectScopeId(b));
    assert.equal(s.bookmarkById(marked[0].id), null);
    assert.equal(s.outputTarget(output.id), null);
    assert.throws(() => s.get(a.id));
    assert.throws(() => s.handoff(a.id, a.revision));
    assert.equal(s.get(b.id).project, 'api');
    const reader = new OfficeStore(data, true);
    try {
      assert.deepEqual(
        reader.list().map((x) => x.id),
        [b.id],
      );
      assert.deepEqual(
        reader.search('common').map((x) => x.session.id),
        [b.id],
      );
      assert.deepEqual(
        reader.bookmarks().bookmarks.map((x) => x.sessionId),
        [b.id],
      );
    } finally {
      reader.close();
    }
    const later = record('later', a.cwd!);
    s.upsert([a, b, later], 'codex');
    assert.equal(s.search('later').length, 0);
    assert.equal(s.storedRecords('codex').length, 3, 'this is hiding, not a collection block');
    s.preferences({ paused: true, projectVisibility: [] });
    assert.equal(s.search('later').length, 1, 'showing a project needs no re-collection');
    s.preferences({ projectVisibility: rule });
    s.upsert([], 'codex');
    assert.deepEqual(
      s.bookmarks().bookmarks.map((x) => x.sessionId),
      [b.id],
    );
    assert.deepEqual(
      s.outputs().outputs.map((x) => x.sessionId),
      [b.id],
    );
    assert.equal(projectOptions(s.projectChoices(), s.preferences())[0]?.id, alpha.id);
  }));

test('One repository shares its rule across linked worktrees, not across clones or areas', () =>
  office(async ({ store: s }) => {
    const git = (id: string, root: string, worktree: string): Session => ({
      ...record(id, worktree),
      workspace: {
        key: 'git:' + root + '/.git',
        evidence: 'git-common-dir',
        root,
        worktree,
        name: 'api',
      },
    });
    const main = git('main', '/alpha/api', '/alpha/api');
    const branch = git('patch', '/alpha/api', '/some/linked/path');
    const other = git('clone', '/beta/api', '/beta/api');
    s.upsert([main, branch, other], 'codex');
    assert.equal(s.projectChoices().length, 2);
    assert.equal(projectScopeId(main), projectScopeId(branch));
    assert.notEqual(projectScopeId(main), projectScopeId(other));
    const alpha = s.projectChoices().find((c) => c.id === projectScopeId(main))!;
    s.preferences({ projectVisibility: toggleProject(alpha, s.preferences()) });
    assert.deepEqual(
      s.identities([main.id, branch.id, other.id]).map((x) => x.id),
      [other.id],
    );
    assert.deepEqual(
      s.search('common').map((x) => x.session.id),
      [other.id],
    );
    const remote = { ...other, remote: { officeId: 'example' } as Session['remote'] };
    assert.notEqual(projectScopeId(remote), projectScopeId(other));
  }));

test('Legacy name rules remain in force until an explicit per-project exception or removal', () =>
  office(async ({ store: s }) => {
    const a = record('first', '/alpha/api'),
      b = record('second', '/beta/api');
    s.upsert([a, b], 'codex');
    s.preferences({ excludedProjects: ['api'] });
    assert.equal(s.list().length, 0);
    const options = s.projectChoices();
    assert.equal(options.length, 2);
    const beta = options.find((c) => c.hint === 'beta')!;
    s.preferences({ projectVisibility: toggleProject(beta, s.preferences()) });
    s.upsert([a, b, record('later', '/later/api')], 'codex');
    assert.deepEqual(
      s.list().map((x) => x.id),
      [b.id],
    );
    assert.deepEqual(s.preferences().excludedProjects, ['api']);
    assert.equal(
      projectHidden({ project: 'api' }, s.preferences()),
      true,
      'unknown copies are not exceptions',
    );
    s.preferences({ privacy: true });
    assert.ok(s.projectChoices().every((c) => !c.hint));
    s.preferences({ excludedProjects: [] });
    assert.equal(s.preferences().projectVisibility, undefined);
    assert.equal(s.list().length, 3);
    s.preferences({ excludedProjects: ['api'] });
    assert.equal(s.list().length, 0, 'the exception was retired with the earlier rule');
  }));
