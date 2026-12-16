import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
// @ts-expect-error The release helpers run as plain Node scripts.
import { newerReleaseTags, nextReleaseVersion } from '../scripts/release-version.mjs';
import semver from 'semver';
// @ts-expect-error The release helpers run as plain Node scripts.
import * as utils from '../scripts/release-utils.mjs';

const { bundleVersions, releaseChannel, releaseStem, releaseVersion } = utils;

test('preview takes the next number after the highest existing preview tag', () => {
  assert.equal(nextReleaseVersion('0.2.0', 'preview', []), '0.2.0-preview.1');
  assert.equal(
    nextReleaseVersion('0.2.0', 'preview', [
      'refs/tags/v0.1.0-preview.1',
      'refs/tags/v0.2.0-preview.2',
      'refs/tags/v0.2.0-preview.10',
      'refs/tags/v0.2.0-preview.10^{}',
      'refs/tags/v0.2.0-preview.9',
      // Not this version's numbered previews.
      'refs/tags/v0.2.0-preview.x',
      'refs/tags/v0.2.0-preview.3.1',
      'refs/tags/v0.20.0-preview.40',
      'refs/tags/v1.2.0-preview.50',
    ]),
    '0.2.0-preview.11',
  );
});

test('stable is package.json as is, refused once that tag exists', () => {
  assert.equal(nextReleaseVersion('0.2.0', 'stable', ['v0.1.0', 'v0.2.0-preview.3']), '0.2.0');
  assert.throws(() => nextReleaseVersion('0.2.0', 'stable', ['refs/tags/v0.2.0']), /Bump/);
  // After a stable release a preview would sort below it: bump package.json first.
  assert.throws(() => nextReleaseVersion('0.2.0', 'preview', ['v0.2.0']), /Bump/);
});

test('bad package version or channel is refused', () => {
  for (const version of ['0.2', '0.2.0-preview.1', 'v0.2.0', ''])
    assert.throws(() => nextReleaseVersion(version, 'preview', []));
  for (const channel of ['', 'beta', 'Stable', undefined])
    assert.throws(() => nextReleaseVersion('0.2.0', channel, []));
});

test('the workflow CLI reads `git ls-remote` or ref lines from stdin', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const out = execFileSync(process.execPath, ['scripts/release-version.mjs', 'preview'], {
    input: `abc123\trefs/tags/v${version}-preview.4\nrefs/tags/v${version}-preview.2\n`,
    encoding: 'utf8',
  });
  assert.equal(out.trim(), `${version}-preview.5`);
  assert.throws(() =>
    execFileSync(process.execPath, ['scripts/release-version.mjs', 'stable'], {
      input: `refs/tags/v${version}\n`,
      stdio: 'pipe',
    }),
  );
});

test('the packaged app and its file names carry the injected release version', () => {
  const pkg = { version: '0.2.0' };
  assert.equal(
    releaseVersion(pkg, { AGENT_OFFICE_RELEASE_VERSION: '0.2.0-preview.3' }),
    '0.2.0-preview.3',
  );
  assert.equal(releaseVersion(pkg, { AGENT_OFFICE_RELEASE_VERSION: '0.2.0' }), '0.2.0');
  // Set but empty is a workflow mistake, not "no version given".
  for (const version of ['', '0.3.0', '0.2.1-preview.1', '0.2.0/../x', 'v0.2.0'])
    assert.throws(() => releaseVersion(pkg, { AGENT_OFFICE_RELEASE_VERSION: version }));
  assert.throws(() => releaseVersion({ version: '0.2.0-preview.1' }, {}));
  assert.equal(
    releaseStem('0.2.0-preview.3', 'arm64', 'b'.repeat(40)),
    'Agent-Branch-Office-0.2.0-preview.3-macOS-arm64-bbbbbbb',
  );
});

test('builds outside the signed workflow are dev builds that sort below the next releases', () => {
  assert.equal(releaseVersion({ version: '0.2.0' }, {}), '0.2.0-dev');
  assert.ok(semver.lt('0.2.0-dev', '0.2.0-preview.1'));
  assert.ok(semver.lt('0.2.0-dev', '0.2.0'));
  assert.ok(semver.gt('0.2.0-dev', '0.1.0'));
  assert.equal(releaseChannel('0.2.0'), 'stable');
  assert.equal(releaseChannel('0.2.0-preview.3'), 'preview');
  assert.equal(releaseChannel('0.2.0-dev'), 'dev');
});

test('macOS/Windows bundle fields get numbers only, ordered like the releases', () => {
  assert.deepEqual(bundleVersions('0.2.0-dev'), {
    short: '0.2.0',
    mac: '0.2.0',
    windows: '0.2.0.0',
  });
  assert.deepEqual(bundleVersions('0.2.0-preview.3'), {
    short: '0.2.0',
    mac: '0.2.3',
    windows: '0.2.0.3',
  });
  assert.deepEqual(bundleVersions('0.2.0'), {
    short: '0.2.0',
    mac: '0.2.9999',
    windows: '0.2.0.9999',
  });
  assert.deepEqual(bundleVersions('1.4.2-preview.12'), {
    short: '1.4.2',
    mac: '1.4.20012',
    windows: '1.4.2.12',
  });
  // macOS reads three components; every one is numeric. dev < preview.1 < preview.2 < stable,
  // and the next patch's dev build sorts after this patch's stable.
  const order = [
    '0.2.0-dev',
    '0.2.0-preview.1',
    '0.2.0-preview.2',
    '0.2.0',
    '0.2.1-dev',
    '0.3.0-dev',
  ];
  for (const key of ['mac', 'windows'] as const) {
    const numbers: number[][] = order.map((v) =>
      (bundleVersions(v)[key] as string).split('.').map(Number),
    );
    for (const n of numbers) assert.ok(n.every(Number.isSafeInteger));
    assert.equal(numbers[0].length, key === 'mac' ? 3 : 4);
    for (let i = 1; i < numbers.length; i++) {
      const [a, b] = [numbers[i - 1], numbers[i]];
      const k = a.findIndex((x, j) => x !== b[j]);
      assert.ok(k >= 0 && a[k] < b[k], `${key}: ${order[i - 1]} < ${order[i]}`);
    }
    for (const n of numbers) if (key === 'windows') assert.ok(n.every((x) => x <= 65535));
  }
  for (const version of ['0.2.0-preview.9999', '0.2.0-preview.0', 'v0.2.0'])
    assert.throws(() => bundleVersions(version));
});

test('publish refuses an older build once a newer release is out (re-run of an old run)', () => {
  const tags = [
    'refs/tags/v0.1.0',
    'refs/tags/v0.1.0-preview.1',
    'refs/tags/v0.2.0-preview.4',
    'refs/tags/v0.2.0-preview.4^{}',
    'refs/tags/v0.2.0-beta.9',
    'refs/tags/latest',
  ];
  assert.deepEqual(newerReleaseTags('0.2.0-preview.5', tags), []);
  assert.deepEqual(newerReleaseTags('0.2.0-preview.3', tags), ['v0.2.0-preview.4']);
  assert.deepEqual(newerReleaseTags('0.2.0', tags), []);
  assert.deepEqual(newerReleaseTags('0.1.9', ['v0.2.0-preview.1', 'v0.10.0']), [
    'v0.2.0-preview.1',
    'v0.10.0',
  ]);
  assert.throws(() => newerReleaseTags('latest', tags));
  const run = (version: string, input: string) =>
    execFileSync(process.execPath, ['scripts/release-version.mjs', '--newer-than', version], {
      input,
      stdio: 'pipe',
    });
  run('0.2.0-preview.5', tags.join('\n'));
  assert.throws(() => run('0.2.0-preview.3', tags.join('\n')));
});
