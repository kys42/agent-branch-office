import { createContext, useContext } from 'react';
import type { SettingsEnv, SettingsRoute } from '../../shared/settings';
import type { AnswerSettings, Preferences, Snapshot } from '../../shared/types';
import type { ReleaseCheck } from './useReleaseCheck';

/** What every settings page draws from: the office, what this window can do, and how to save. */
export interface SettingsValue {
  snapshot: Snapshot;
  prefs: Preferences;
  env: SettingsEnv;
  demo: boolean;
  onPrefs: (p: Partial<Preferences>) => Promise<boolean>;
  onRefresh: () => void;
  notify: (message: string) => void;
  terminalSend?: boolean;
  onTerminalSend?: () => void;
  answers?: AnswerSettings;
  onAnswers?: (key: keyof AnswerSettings) => void;
  /** The brief's switch asks once before the first time (from its page and from the home). */
  toggleBrief: () => void;
  release: ReleaseCheck;
  open: (route: SettingsRoute) => void;
}
export const SettingsContext = createContext<SettingsValue | null>(null);
export function useSettings(): SettingsValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('Settings pages are drawn inside <Settings>');
  return value;
}
/** The page being drawn is the one in sight (visited pages stay mounted, hidden). */
export const PageActive = createContext(false);
export const usePageActive = () => useContext(PageActive);
