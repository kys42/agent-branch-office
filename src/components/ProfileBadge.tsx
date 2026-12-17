import { createContext, useContext } from 'react';
import { useI18n } from '../lib/i18n';
import { profileBadge, profileBadgesOn } from '../shared/claude-profiles';
import type { Preferences, Session } from '../shared/types';

type ProfilePrefs =
  | (Pick<Preferences, 'claudeProfiles' | 'claudeProfileBadge'> &
      Partial<Pick<Preferences, 'privacy'>>)
  | undefined;

/** The settings a profile badge reads: each window's root provides its preferences. */
export const ClaudeProfileContext = createContext<ProfilePrefs>(undefined);

/** The badge text of `s` in this window, or null (no profile, or badges off). */
export function useProfileBadge(
  s:
    | (Pick<Session, 'provider' | 'profile'> & Partial<Pick<Session, 'sourcePath' | 'sourcePaths'>>)
    | null
    | undefined,
) {
  const prefs = useContext(ClaudeProfileContext);
  // A profile's name may say whose account it is: hidden while the screen is shared, and where
  // the window's settings are not known.
  return prefs && profileBadgesOn(prefs) && !prefs.privacy ? profileBadge(prefs, s) : null;
}

/**
 * A Claude profile's small badge (`H100`) beside where a session's agent is shown
 * (src/shared/claude-profiles.ts). Nothing for the default Claude folder or other agents.
 */
export function ProfileBadge({
  session,
}: {
  session: Pick<Session, 'provider' | 'profile'> &
    Partial<Pick<Session, 'sourcePath' | 'sourcePaths'>>;
}) {
  const { t } = useI18n();
  const label = useProfileBadge(session);
  if (!label) return null;
  return (
    <span className="profile-badge" title={t.claudeProfiles.badgeTitle(label)}>
      {label}
    </span>
  );
}
