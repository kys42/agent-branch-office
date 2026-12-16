import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Two update channels (#525). package.json "version" is the NEXT stable version:
 * - stable  → `<pkg>`; refused when `v<pkg>` already exists (bump package.json first).
 * - preview → `<pkg>-preview.N`, N = 1 + the highest existing `v<pkg>-preview.<int>` tag.
 *   Refused once `v<pkg>` is out: a preview of a released version would sort below it.
 * `tags` are tag names or refs (`refs/tags/v1.2.3`, peeled `^{}` included), in any order.
 */
const tagName = (tag) =>
  String(tag)
    .trim()
    .replace(/^refs\/tags\//, '')
    .replace(/\^\{\}$/, '');

/** `[major, minor, patch, preview N or Infinity for stable]`, or null for any other tag. */
function releaseKey(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-preview\.(0|[1-9]\d*))?$/.exec(version);
  return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]] : null;
}

/**
 * Release tags (stable or numbered preview) that sort above `version`. The publish job refuses
 * to release an older build once a newer one is out, e.g. a re-run of an old workflow run.
 */
export function newerReleaseTags(version, tags) {
  const mine = releaseKey(version);
  if (!mine) throw new Error(`Not a release version: "${version}".`);
  return [...new Set(tags.map(tagName))].filter((name) => {
    const key = releaseKey(name);
    if (!key || !name.startsWith('v')) return false;
    for (let i = 0; i < 4; i++) if (key[i] !== mine[i]) return key[i] > mine[i];
    return false;
  });
}

export function nextReleaseVersion(pkgVersion, channel, tags) {
  if (!/^\d+\.\d+\.\d+$/.test(pkgVersion))
    throw new Error(`package.json version must be a plain X.Y.Z, got "${pkgVersion}".`);
  if (channel !== 'preview' && channel !== 'stable')
    throw new Error(`Release channel must be preview or stable, got "${channel}".`);
  const names = new Set(tags.map(tagName).filter(Boolean));
  if (names.has(`v${pkgVersion}`))
    throw new Error(
      `v${pkgVersion} is already released. Bump package.json to the next stable version first.`,
    );
  if (channel === 'stable') return pkgVersion;
  const prefix = `v${pkgVersion}-preview.`;
  let highest = 0;
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const n = name.slice(prefix.length);
    if (/^(0|[1-9]\d*)$/.test(n)) highest = Math.max(highest, Number(n));
  }
  return `${pkgVersion}-preview.${highest + 1}`;
}

// CLI, tag list (refs or `git ls-remote` lines) on stdin:
//   node scripts/release-version.mjs <preview|stable>   prints the version to release
//   node scripts/release-version.mjs --newer-than <v>   fails, listing them, if newer tags exist
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const tags = readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.split(/\s+/).find((part) => part.startsWith('refs/tags/')) ?? line);
  if (process.argv[2] === '--newer-than') {
    const newer = newerReleaseTags(process.argv[3], tags);
    if (newer.length) {
      console.error(`Newer releases already exist: ${newer.join(', ')}`);
      process.exit(1);
    }
  } else {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    process.stdout.write(nextReleaseVersion(pkg.version, process.argv[2], tags) + '\n');
  }
}
