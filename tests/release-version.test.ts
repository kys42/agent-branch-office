import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
// @ts-expect-error The release helpers run as plain Node scripts.
import { nextReleaseVersion } from '../scripts/release-version.mjs';
// @ts-expect-error The release helpers run as plain Node scripts.
import { releaseStem, releaseVersion } from '../scripts/release-utils.mjs';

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
  assert.equal(releaseVersion(pkg, {}), '0.2.0');
  assert.equal(
    releaseVersion(pkg, { AGENT_OFFICE_RELEASE_VERSION: '0.2.0-preview.3' }),
    '0.2.0-preview.3',
  );
  for (const version of ['0.3.0', '0.2.1-preview.1', '0.2.0/../x', 'v0.2.0'])
    assert.throws(() => releaseVersion(pkg, { AGENT_OFFICE_RELEASE_VERSION: version }));
  assert.equal(
    releaseStem('0.2.0-preview.3', 'arm64', 'b'.repeat(40)),
    'Agent-Branch-Office-0.2.0-preview.3-macOS-arm64-bbbbbbb',
  );
});
