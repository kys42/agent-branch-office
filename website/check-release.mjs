// Offline checks for the public preview. No credentials, implicit network requests or installers.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checksums, commit, downloads, release, repo, tag } from './release.mjs';

export function checkReadme(text, name) {
  // Restrict the check to the preview, not the separate build-from-source instructions.
  const intro = text.split('<a id="build">')[0];
  for (const link of [release, checksums, repo + '/tree/' + commit]) {
    assert.ok(intro.includes('](' + link + ')'), name + ': missing ' + link);
  }
  for (const { url, sha256 } of downloads) {
    assert.ok(intro.includes('](' + url + ')'), name + ': missing ' + url);
    const file = url.split('/').at(-1);
    assert.ok(
      intro.split(/\r?\n/).includes(sha256 + '  ' + file),
      name + ': check SHA-256 for ' + file,
    );
  }
}

export async function checkReadmes() {
  for (const name of ['README.md', 'README.ko.md']) {
    checkReadme(await readFile(new URL('../' + name, import.meta.url), 'utf8'), name);
  }
}

// The release manager supplies a GitHub releases/tags/<tag> API response (not a binary).
export function checkMetadata(metadata) {
  assert.equal(metadata.draft, false, 'must be published');
  assert.equal(metadata.tag_name, tag, 'release tag');
  assert.equal(metadata.target_commitish, commit, 'release commit');
  assert.equal(metadata.html_url, release, 'release URL');
  for (const { url, sha256 } of downloads) {
    const asset = metadata.assets.find((a) => a.browser_download_url === url);
    assert.equal(asset?.digest, 'sha256:' + sha256, 'release asset ' + url);
  }
  assert.ok(
    metadata.assets.some((a) => a.browser_download_url === checksums),
    'missing SHA256SUMS.txt',
  );
}

if (import.meta.main) {
  await checkReadmes();
  const json = process.argv[2];
  if (json) checkMetadata(JSON.parse((await readFile(json, 'utf8')).replace(/^\uFEFF/, '')));
  console.log(
    tag,
    'README and download links match' +
      (json ? ' the supplied release metadata' : ' the pinned manifest (offline)'),
  );
}
