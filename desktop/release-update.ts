import { compare, gt, prerelease, valid } from 'semver';
import { z } from 'zod';
import {
  wantsPreviewUpdates,
  wantsReleaseCheck,
  type ReleaseCheck,
} from '../src/shared/release-check.js';
import type { Preferences } from '../src/shared/types.js';

const repository = 'kys42/agent-branch-office';
const release = z.object({
  draft: z.boolean(),
  prerelease: z.boolean(),
  tag_name: z.string().max(128),
  assets: z.array(z.object({ name: z.string().max(256), state: z.string().optional() })).max(100),
});
type Release = z.infer<typeof release>;
export type ReleaseUpdate = { version: string; url: string };

type ReleasePrefs =
  Pick<Preferences, 'startupUpdateCheck' | 'updatePreviewChannel'> | null | undefined;

/**
 * The installer this computer would download (#525): the signed workflow names it
 * `Agent-Branch-Office-<version>-macOS-<arch>-<commit>.dmg`. Only Mac DMGs are published; the
 * Windows ZIP of the first preview keeps its own name. Any other platform has none.
 */
export function releaseAsset(platform: string, arch: string): RegExp | null {
  if (!/^[a-z0-9]+$/.test(arch)) return null;
  if (platform === 'darwin')
    return new RegExp(`^Agent-(?:Branch-)?Office-[\\w.-]+-macOS-${arch}-[a-f0-9]{7,40}\\.dmg$`);
  if (platform === 'win32')
    return new RegExp(`^Agent-(?:Branch-)?Office-[\\w.-]+-Windows-${arch}-[a-f0-9]{7,40}\\.zip$`);
  return null;
}

const fits = (a: { name: string; state?: string }, asset: RegExp | null) =>
  !!asset && (a.state ?? 'uploaded') === 'uploaded' && asset.test(a.name);

/**
 * Picks the release to offer, or null. Stable channel: only full releases. Preview channel:
 * pre-releases too, ordered by semver (0.2.0 > 0.2.0-preview.3 > 0.2.0-preview.2). Either way
 * a draft, an unparsable tag, a release without this computer's installer, or one not newer
 * than `current` is never offered. The link is always the official release page.
 */
export function pickRelease(
  releases: readonly Release[],
  current: string,
  { preview, asset }: { preview: boolean; asset: RegExp | null },
): ReleaseUpdate | null {
  if (!valid(current) || !asset) return null;
  let best: { version: string; tag: string } | undefined;
  for (const item of releases) {
    const version = valid(item.tag_name);
    if (!version || item.draft) continue;
    if (!preview && (item.prerelease || prerelease(version))) continue;
    if (!item.assets.some((a) => fits(a, asset))) continue;
    if (!gt(version, current)) continue;
    if (!best || compare(version, best.version) > 0) best = { version, tag: item.tag_name };
  }
  return best
    ? {
        version: best.version,
        url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(best.tag)}`,
      }
    : null;
}

const PAGE = 30;
/** Pages of the release list read at most, when no fitting build turns up sooner. */
const PAGES = 3;

/**
 * Anonymous GitHub release checks; no office data leaves the app. The startup check is one
 * check per launch and channel, shared by renderer reloads: `preferences` is read on every
 * ask, so with the setting off (or not known yet) nothing is fetched, and switching the
 * preview channel asks again. `now()` is Settings' "Check now": it asks even with the startup
 * check off, says when this build cannot be checked, and rejects when GitHub could not be
 * asked so the person hears it failed.
 *
 * Stable: `releases/latest`. When that release has no installer for this computer, the release
 * list is read for the highest stable one that has. Preview: the release list. The list is read
 * a page at a time up to PAGES, keeping the best fit across all of them; only a short page
 * means the whole list was read. Nothing found before the cap: `now()` says it could not tell
 * (`inconclusive`), never "up to date".
 * A malformed answer is a failed check; the startup check stays silent either way.
 */
export function releaseChecker(
  current: string,
  preferences: () => ReleasePrefs | Promise<ReleasePrefs>,
  {
    request = fetch,
    platform = process.platform,
    arch = process.arch,
  }: { request?: typeof fetch; platform?: string; arch?: string } = {},
) {
  const asset = releaseAsset(platform, arch);
  const checkable = !!valid(current) && !!asset;
  const pending = new Map<boolean, Promise<ReleaseUpdate | null>>();
  /** Answered: newer release found, or none (`current`). `inconclusive`: gave up paging. */
  type Outcome = ReleaseUpdate | 'current' | 'inconclusive';
  const none = Symbol('no release published');
  /** The parsed JSON answer, or `none` when the repository has no such release yet (404). */
  async function ask(endpoint: string): Promise<unknown> {
    const response = await request(`https://api.github.com/repos/${repository}/${endpoint}`, {
      headers: { Accept: 'application/vnd.github+json' },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) return none;
    if (!response.ok) throw Error(`GitHub answered ${response.status}`);
    return response.json(); // Not JSON: rejects, a failed check.
  }
  async function fetchRelease(preview: boolean): Promise<Outcome> {
    if (!preview) {
      const body = await ask('releases/latest');
      if (body === none) return 'current'; // No stable release yet.
      const latest = release.parse(body); // Not a release: a failed check, not "up to date".
      if (latest.assets.some((a) => fits(a, asset)))
        return pickRelease([latest], current, { preview, asset }) ?? 'current';
    }
    // The list is newest-created first, not semver order: read it all (up to PAGES) and keep
    // the best fitting release across every page read.
    const seen: Release[] = [];
    for (let page = 1; page <= PAGES; page++) {
      const body = await ask(`releases?per_page=${PAGE}&page=${page}`);
      if (body === none) return pickRelease(seen, current, { preview, asset }) ?? 'current';
      const items = z.array(z.unknown()).max(100).parse(body);
      // One odd entry does not spoil the list; a list that is not a list does (above), and so
      // does a page where not one entry reads as a release.
      const list = items.flatMap((item) => {
        const parsed = release.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      });
      if (items.length && !list.length) throw Error('Unreadable release list');
      seen.push(...list);
      // A short page is the end of the list: the search is complete.
      if (items.length < PAGE) return pickRelease(seen, current, { preview, asset }) ?? 'current';
    }
    // Stopped at the cap on a full page: there may be more. Offer what was found, else say so.
    return pickRelease(seen, current, { preview, asset }) ?? 'inconclusive';
  }
  async function readPrefs(): Promise<ReleasePrefs> {
    try {
      return await preferences();
    } catch {
      return undefined; // Preferences unreadable: stay off the network.
    }
  }
  return {
    async startup(): Promise<ReleaseUpdate | null> {
      const prefs = await readPrefs();
      if (!wantsReleaseCheck(prefs)) return null;
      const preview = wantsPreviewUpdates(prefs);
      let answer = pending.get(preview);
      if (!answer) {
        // Offline, rate limited, or a bad answer: keep the office usable, try next launch.
        answer = checkable
          ? fetchRelease(preview).then(
              (outcome) => (typeof outcome === 'string' ? null : outcome),
              () => null,
            )
          : Promise.resolve(null);
        pending.set(preview, answer);
      }
      return answer;
    },
    async now(): Promise<ReleaseCheck> {
      // No installer is published for this platform, or the build has no comparable version.
      if (!checkable) return { status: 'unavailable' };
      // Asked for: the channel must be known. Preferences unread (or unreadable) is a failed
      // check, never a silent fall back to the stable channel.
      const prefs = await preferences();
      if (!prefs) throw Error('Preferences not loaded');
      const preview = wantsPreviewUpdates(prefs);
      const outcome = await fetchRelease(preview);
      if (outcome === 'inconclusive') return { status: 'inconclusive' };
      const answer = outcome === 'current' ? null : outcome;
      pending.set(preview, Promise.resolve(answer));
      return answer ? { status: 'available', ...answer } : { status: 'current' };
    },
  };
}
