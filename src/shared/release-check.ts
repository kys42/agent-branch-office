import type { Preferences } from './types';

/**
 * Settings' "Check now" (#525). `unavailable`: this build cannot be checked (a development
 * build, a test run, or a platform without a published installer). `inconclusive`: the recent
 * releases had none for this computer, so it could not tell. Neither says "up to date".
 */
export type ReleaseCheck =
  | { status: 'available'; version: string; url: string }
  | { status: 'current' }
  | { status: 'unavailable' }
  | { status: 'inconclusive' };

/**
 * Settings › General › Updates (#369): may the installed app ask GitHub for a newer release?
 * Missing means on; preferences not loaded yet count as off, so nothing leaves before they are.
 */
export const wantsReleaseCheck = (p?: Pick<Preferences, 'startupUpdateCheck'> | null) =>
  !!p && p.startupUpdateCheck !== false;

/**
 * Settings › General › Updates (#525): also offer preview pre-releases (`vX.Y.Z-preview.N`).
 * Missing means off: only stable releases, which every installed app hears about.
 */
export const wantsPreviewUpdates = (p?: Pick<Preferences, 'updatePreviewChannel'> | null) =>
  !!p && p.updatePreviewChannel === true;
