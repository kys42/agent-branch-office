import assert from 'node:assert/strict';
import test from 'node:test';
import { pickRelease, releaseAsset, releaseChecker } from '../desktop/release-update.js';
import { wantsPreviewUpdates, wantsReleaseCheck } from '../src/shared/release-check.js';

const dmg = (version: string, arch = 'arm64') => ({
  name: `Agent-Branch-Office-${version}-macOS-${arch}-a32ca77.dmg`,
  state: 'uploaded',
});
const item = (tag: string, extra: Record<string, unknown> = {}) => {
  const version = tag.replace(/^v/, '');
  return {
    tag_name: tag,
    draft: false,
    prerelease: version.includes('-'),
    assets: [dmg(version), dmg(version, 'x64'), { name: `${version}.json`, state: 'uploaded' }],
    ...extra,
  };
};
const published = item('v0.10.0');
const on = () => ({});
const mac = { platform: 'darwin', arch: 'arm64' };
const page = (url: string) => `https://github.com/kys42/agent-branch-office/releases/tag/${url}`;

test('startup checks once and compares numeric versions; only opens the official release URL', async () => {
  let calls = 0;
  const check = releaseChecker('0.9.9', on, {
    ...mac,
    request: async () => {
      calls++;
      return Response.json({ ...published, html_url: 'https://example.invalid/' });
    },
  });
  const [first, second] = await Promise.all([check.startup(), check.startup()]);
  assert.deepEqual(first, { version: '0.10.0', url: page('v0.10.0') });
  assert.deepEqual(second, first);
  assert.equal(calls, 1);
});

test('same, older, invalid, prerelease and unpublished versions do not notify', async () => {
  for (const override of [
    { tag_name: '0.9.9' },
    { tag_name: '0.8.2' },
    { tag_name: 'latest' },
    { tag_name: 'v1.0.0-beta.1' },
    { prerelease: true },
    { draft: true },
  ]) {
    const check = releaseChecker('0.9.9', on, {
      ...mac,
      request: async () => Response.json({ ...published, ...override }),
    });
    assert.equal(await check.startup(), null);
  }
});

test('first release absent, API rate limit, offline and bad JSON stay quiet at startup', async () => {
  for (const request of [
    async () => new Response(null, { status: 404 }),
    async () => new Response(null, { status: 403 }),
    async () => {
      throw Error('offline');
    },
    async () => new Response('not json'),
  ]) {
    assert.equal(await releaseChecker('0.1.0', on, { ...mac, request }).startup(), null);
  }
});

test('the setting off, or preferences not known yet, makes no request at all', async () => {
  let calls = 0;
  let prefs: { startupUpdateCheck?: boolean } | undefined;
  let unreadable = false;
  const check = releaseChecker(
    '0.9.9',
    async () => {
      if (unreadable) throw Error('collector down');
      return prefs;
    },
    {
      ...mac,
      request: async () => {
        calls++;
        return Response.json(published);
      },
    },
  );
  // Before the collector answers, then with the toggle off, then unreadable: never the network.
  assert.equal(await check.startup(), null);
  prefs = { startupUpdateCheck: false };
  assert.equal(await check.startup(), null);
  assert.equal(await check.startup(), null);
  unreadable = true;
  assert.equal(await check.startup(), null);
  assert.equal(calls, 0);
  // Missing means on (the default), and turning it on later still checks once.
  unreadable = false;
  prefs = {};
  assert.equal((await check.startup())?.version, '0.10.0');
  prefs = { startupUpdateCheck: true };
  await check.startup();
  assert.equal(calls, 1);
  // Off again hides the answer it already has.
  prefs = { startupUpdateCheck: false };
  assert.equal(await check.startup(), null);
});

test('the renderer and main read the settings the same way', () => {
  assert.equal(wantsReleaseCheck(undefined), false);
  assert.equal(wantsReleaseCheck(null), false);
  assert.equal(wantsReleaseCheck({}), true);
  assert.equal(wantsReleaseCheck({ startupUpdateCheck: true }), true);
  assert.equal(wantsReleaseCheck({ startupUpdateCheck: false }), false);
  assert.equal(wantsPreviewUpdates(undefined), false);
  assert.equal(wantsPreviewUpdates({}), false);
  assert.equal(wantsPreviewUpdates({ updatePreviewChannel: false }), false);
  assert.equal(wantsPreviewUpdates({ updatePreviewChannel: true }), true);
});

const feed = [
  item('v0.2.0-preview.2'),
  item('v0.2.0-preview.3'),
  item('v0.1.0-preview.1', { assets: [dmg('0.1.0').name].map((name) => ({ name })) }),
  item('v0.1.0'),
];
const arm = releaseAsset('darwin', 'arm64');

test('stable channel: only full releases, never a pre-release', () => {
  assert.equal(pickRelease(feed, '0.1.0', { preview: false, asset: arm }), null);
  assert.deepEqual(
    pickRelease([...feed, item('v0.2.0')], '0.1.0', { preview: false, asset: arm }),
    {
      version: '0.2.0',
      url: page('v0.2.0'),
    },
  );
  // A stable-looking tag GitHub marks as pre-release is still a pre-release.
  assert.equal(
    pickRelease([item('v0.2.0', { prerelease: true })], '0.1.0', { preview: false, asset: arm }),
    null,
  );
});

test('preview channel: highest semver wins, pre-releases included, drafts ignored', () => {
  assert.deepEqual(pickRelease(feed, '0.1.0', { preview: true, asset: arm }), {
    version: '0.2.0-preview.3',
    url: page('v0.2.0-preview.3'),
  });
  // 0.2.0 > 0.2.0-preview.3, in any order of the feed.
  assert.equal(
    pickRelease([item('v0.2.0'), ...feed], '0.1.0', { preview: true, asset: arm })?.version,
    '0.2.0',
  );
  // preview.10 sorts numerically above preview.9.
  assert.equal(
    pickRelease([item('v0.2.0-preview.10'), item('v0.2.0-preview.9')], '0.1.0', {
      preview: true,
      asset: arm,
    })?.version,
    '0.2.0-preview.10',
  );
  // A draft is never offered, however high.
  assert.equal(
    pickRelease([...feed, item('v0.3.0', { draft: true })], '0.1.0', { preview: true, asset: arm })
      ?.version,
    '0.2.0-preview.3',
  );
  // Running preview.3 already: nothing newer until preview.4 or 0.2.0.
  assert.equal(pickRelease(feed, '0.2.0-preview.3', { preview: true, asset: arm }), null);
  // A preview build with the channel off still hears about the stable release.
  assert.equal(
    pickRelease([item('v0.2.0')], '0.2.0-preview.3', { preview: false, asset: arm })?.version,
    '0.2.0',
  );
});

test('only releases carrying this computer’s installer are offered', () => {
  const armOnly = item('v0.2.0-preview.4', { assets: [dmg('0.2.0-preview.4')] });
  const x64 = releaseAsset('darwin', 'x64');
  assert.equal(
    pickRelease([armOnly, ...feed], '0.1.0', { preview: true, asset: arm })?.version,
    '0.2.0-preview.4',
  );
  assert.equal(
    pickRelease([armOnly, ...feed], '0.1.0', { preview: true, asset: x64 })?.version,
    '0.2.0-preview.3',
  );
  // Without any DMG, or with an upload still in progress, the release is skipped.
  for (const assets of [
    [],
    [{ name: 'SHA256SUMS-arm64.txt' }],
    [{ ...dmg('0.2.0'), state: 'new' }],
  ])
    assert.equal(
      pickRelease([item('v0.2.0', { assets })], '0.1.0', { preview: true, asset: arm }),
      null,
    );
  // No published installer for this platform: nothing to offer.
  assert.equal(releaseAsset('linux', 'x64'), null);
  assert.equal(pickRelease(feed, '0.1.0', { preview: true, asset: null }), null);
  assert.ok(releaseAsset('darwin', 'arm64')?.test('Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg'));
  assert.ok(
    !releaseAsset('darwin', 'arm64')?.test('Agent-Branch-Office-0.2.0-macOS-x64-a32ca77.dmg'),
  );
});

test('the preview channel reads the release list; switching channel asks again', async () => {
  const urls: string[] = [];
  let prefs: { updatePreviewChannel?: boolean } = {};
  const check = releaseChecker('0.1.0', () => prefs, {
    ...mac,
    request: async (url, init) => {
      urls.push(String(url));
      assert.equal(init?.credentials, 'omit');
      assert.ok(init?.signal);
      return String(url).endsWith('/releases/latest')
        ? Response.json(item('v0.1.0'))
        : Response.json([...feed, { tag_name: 'broken' }]);
    },
  });
  assert.equal(await check.startup(), null);
  prefs = { updatePreviewChannel: true };
  assert.equal((await check.startup())?.version, '0.2.0-preview.3');
  await check.startup();
  prefs = {};
  assert.equal(await check.startup(), null);
  assert.deepEqual(urls, [
    'https://api.github.com/repos/kys42/agent-branch-office/releases/latest',
    'https://api.github.com/repos/kys42/agent-branch-office/releases?per_page=30',
  ]);
});

test('check now asks even with the startup check off, and reports failure', async () => {
  let calls = 0;
  let fail = false;
  const check = releaseChecker('0.1.0', () => ({ startupUpdateCheck: false }), {
    ...mac,
    request: async () => {
      calls++;
      return fail ? new Response(null, { status: 403 }) : Response.json(item('v0.2.0'));
    },
  });
  assert.equal(await check.startup(), null);
  assert.equal(calls, 0);
  assert.equal((await check.now())?.version, '0.2.0');
  assert.equal((await check.now())?.version, '0.2.0');
  assert.equal(calls, 2);
  fail = true;
  await assert.rejects(check.now());
  // No release published yet is an answer, not a failure.
  const empty = releaseChecker('0.1.0', on, {
    ...mac,
    request: async () => new Response(null, { status: 404 }),
  });
  assert.equal(await empty.now(), null);
});
