import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync } from 'node:fs';
import path from 'node:path';
// @electron/packager's own asar reader.
import { extractFile } from '@electron/asar';

export function releaseArchitecture(value) {
  if (!['arm64', 'x64'].includes(value)) throw new Error('AGENT_OFFICE_ARCH must be arm64 or x64.');
  return value;
}

export function releaseStem(version, arch, commit) {
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version))
    throw new Error('Invalid release version.');
  releaseArchitecture(arch);
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('A full source commit is required.');
  return `Agent-Branch-Office-${version}-macOS-${arch}-${commit.slice(0, 7)}`;
}

/**
 * The version the packaged app reports (#525). The signed release workflow computes it
 * (`scripts/release-version.mjs`) and passes AGENT_OFFICE_RELEASE_VERSION, so the committed
 * tree stays clean; it must be package.json's version or a prerelease of it. Any other build
 * (ad-hoc DMG, Windows ZIP, a local signed build) is `<pkg>-dev`: package.json names the NEXT
 * stable version, and `dev` sorts below its `preview.N`, so such an install still hears about
 * the published previews and the stable release.
 */
export function releaseVersion(pkg, env = process.env) {
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version))
    throw new Error(`package.json version must be a plain X.Y.Z, got "${pkg.version}".`);
  const injected = env.AGENT_OFFICE_RELEASE_VERSION;
  if (injected === undefined) return `${pkg.version}-dev`;
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(injected))
    throw new Error(`Invalid AGENT_OFFICE_RELEASE_VERSION "${injected}".`);
  if (injected !== pkg.version && !injected.startsWith(`${pkg.version}-`))
    throw new Error(`Release version ${injected} does not match package.json ${pkg.version}.`);
  return injected;
}

/** release.json's `channel`: which update channel this build belongs to (stable, preview, dev). */
export function releaseChannel(version) {
  if (/^\d+\.\d+\.\d+$/.test(version)) return 'stable';
  return /^\d+\.\d+\.\d+-preview\.\d+$/.test(version) ? 'preview' : 'dev';
}

/**
 * OS bundle versions, numbers only. The full semver stays in the app's package.json
 * (`app.getVersion()`), release.json and file names. The build number N is the preview number,
 * 9999 for stable (after every preview), 0 for dev: dev < preview.1 < preview.2 < stable.
 * - macOS reads at most three components: CFBundleShortVersionString `X.Y.Z`, CFBundleVersion
 *   `X.Y.(Z*10000+N)`.
 * - Windows FileVersion has four 16-bit components: `X.Y.Z.N`.
 */
export function bundleVersions(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(version);
  if (!match) throw new Error('Invalid release version.');
  const [, major, minor, patch, pre] = match;
  const preview = pre && /^preview\.(\d+)$/.exec(pre);
  const n = pre ? (preview ? Number(preview[1]) : 0) : 9999;
  if (preview && (n < 1 || n >= 9999)) throw new Error('Preview number out of range.');
  const short = `${major}.${minor}.${patch}`;
  return {
    short,
    mac: `${major}.${minor}.${Number(patch) * 10000 + n}`,
    windows: `${short}.${n}`,
  };
}

/**
 * Every Info.plist @electron/packager stamped with `appVersion` (the app and its helpers):
 * the short version gets the numeric `X.Y.Z`. Run after packaging, before signing.
 */
export function stampMacBundleVersions(app, version) {
  const { short, mac } = bundleVersions(version);
  const frameworks = path.join(app, 'Contents/Frameworks');
  const plists = [
    path.join(app, 'Contents/Info.plist'),
    ...readdirSync(frameworks)
      .filter((name) => name.endsWith('.app'))
      .map((name) => path.join(frameworks, name, 'Contents/Info.plist')),
  ];
  for (const plist of plists) {
    execFileSync('plutil', ['-replace', 'CFBundleShortVersionString', '-string', short, plist]);
    execFileSync('plutil', ['-replace', 'CFBundleVersion', '-string', mac, plist]);
  }
}

/** The version the packaged app's own package.json says, which is what app.getVersion() is. */
export function packagedAppVersion(asarFile) {
  return JSON.parse(extractFile(asarFile, 'package.json').toString()).version;
}

export function releaseInfo(pkg, arch) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const sourceCommit = git('rev-parse', 'HEAD');
  const version = releaseVersion(pkg);
  releaseStem(version, arch, sourceCommit);
  return {
    product: pkg.productName,
    version,
    platform: 'darwin',
    arch,
    electronVersion: pkg.devDependencies.electron,
    sourceCommit,
    sourceBranch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    sourceDirty: !!git('status', '--porcelain'),
    builtAt: new Date().toISOString(),
    channel: releaseChannel(version),
    signing: 'ad-hoc',
    notarized: false,
  };
}

export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
