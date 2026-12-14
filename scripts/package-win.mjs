import { packager } from '@electron/packager';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  bundleVersions,
  packagedAppVersion,
  releaseInfo,
  releaseVersion,
} from './release-utils.mjs';
if (process.platform !== 'win32') throw new Error('Windows packaging requires a Windows host.');
const arch = process.env.AGENT_OFFICE_ARCH ?? process.arch;
if (!['x64', 'arm64'].includes(arch)) throw new Error('Windows architecture must be x64 or arm64.');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
// Not published by the signed workflow: `<pkg>-dev`, so it sorts below the next releases (#525).
const version = releaseVersion(pkg);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();
const commit = git('rev-parse', 'HEAD');
const stamp = `${commit.slice(0, 7)}${git('status', '--porcelain') ? '-dirty' : ''}`;
await mkdir('.local', { recursive: true });
// A build of the same dirty HEAD can contain different code. Never merge staging trees or
// let packager silently skip an older output directory.
const source = await mkdtemp(path.resolve('.local', `windows-${arch}-${stamp}-`));
for (const folder of ['dist', 'dist-desktop'])
  await cp(folder, path.join(source, folder), { recursive: true });
await writeFile(
  path.join(source, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      productName: pkg.productName,
      version,
      main: pkg.main,
      description: pkg.description,
      author: pkg.author,
      license: pkg.license,
    },
    null,
    2,
  ),
);
const metadata = {
  ...releaseInfo(pkg, arch),
  platform: 'win32',
  signing: 'unsigned',
  notarized: false,
};
await writeFile(path.join(source, 'release.json'), JSON.stringify(metadata, null, 2) + '\n');
const result = await packager({
  dir: source,
  name: pkg.productName,
  platform: 'win32',
  arch,
  electronVersion: pkg.devDependencies.electron,
  // Packager writes appVersion into the app's package.json (app.getVersion()): the full semver.
  // ProductVersion keeps that string (its numeric field reads the leading numbers); FileVersion
  // is the numeric X.Y.Z.N.
  appVersion: version,
  buildVersion: bundleVersions(version).windows,
  out: path.resolve('release', path.basename(source)),
  overwrite: false,
  asar: true,
  prune: true,
  icon: 'public/icon.ico',
  extraResource: [path.join(source, 'release.json'), 'LICENSE.md', 'THIRD_PARTY_NOTICES.md'],
  win32metadata: {
    CompanyName: pkg.author,
    ProductName: pkg.productName,
    FileDescription: pkg.description,
  },
});
if (result.length !== 1)
  throw new Error('No Windows package was produced; existing output was not replaced.');
const reported = packagedAppVersion(path.join(result[0], 'resources', 'app.asar'));
if (reported !== version) throw new Error(`Packaged app reports ${reported}, not ${version}.`);
console.log(result.join('\n'));
