import type { Preferences } from './types';

/**
 * Only an explicit choice permits account lookups. Missing (including old profiles), unread
 * preferences and screen privacy all fail closed. This is not the local token ranking or the
 * collector pause switch. An enabled-provider change invalidates the previous set of readings.
 */
export function accountLookupKey(
  prefs?: Pick<Preferences, 'accountQuotaLookup' | 'privacy' | 'enabledProviders'> | null,
): string | null {
  return prefs?.accountQuotaLookup === true && prefs.privacy === false
    ? JSON.stringify(prefs.enabledProviders)
    : null;
}
