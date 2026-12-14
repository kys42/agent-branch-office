import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Two update channels (#525). package.json "version" is the NEXT stable version:
 * - stable  → `<pkg>`; refused when `v<pkg>` already exists (bump package.json first).
 * - preview → `<pkg>-preview.N`, N = 1 + the highest existing `v<pkg>-preview.<int>` tag.
 *   Refused once `v<pkg>` is out: a preview of a released version would sort below it.
 * `tags` are tag names or refs (`refs/tags/v1.2.3`, peeled `^{}` included), in any order.
 */
export function nextReleaseVersion(pkgVersion, channel, tags) {
  if (!/^\d+\.\d+\.\d+$/.test(pkgVersion))
    throw new Error(`package.json version must be a plain X.Y.Z, got "${pkgVersion}".`);
  if (channel !== 'preview' && channel !== 'stable')
    throw new Error(`Release channel must be preview or stable, got "${channel}".`);
  const names = new Set(
    tags
      .map((tag) =>
        String(tag)
          .trim()
          .replace(/^refs\/tags\//, '')
          .replace(/\^\{\}$/, ''),
      )
      .filter(Boolean),
  );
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

// CLI: `<tag list on stdin> | node scripts/release-version.mjs <preview|stable>` prints the version.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const tags = readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.split(/\s+/).find((part) => part.startsWith('refs/tags/')) ?? line);
  process.stdout.write(nextReleaseVersion(pkg.version, process.argv[2], tags) + '\n');
}
