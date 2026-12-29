import type { Preferences } from './types';
import { settingBlockedBy } from './settings';

/**
 * The built-in terminal's options (#535): one list for Settings › 내장 터미널 and the terminal
 * manager's ⚙ panel, so both draw the same rows from the same values and save them the same way
 * (`preferences`, the shared office preferences). Which rows show is decided here; the views only
 * draw them.
 */

/** The shared preferences these options write: the only ones the manager window may save. */
export const BUILTIN_OPTION_KEYS = [
  'builtinTerminalWindow',
  'builtinTerminalOpenIn',
  'builtinTerminalOnTop',
  'builtinTerminalPreview',
  'builtinTerminalRowLine',
  'builtinTerminalFoldAsleep',
  'builtinTerminalSleep',
  'builtinTerminalSleepMinutes',
  'builtinTerminalRestoreAfterRestart',
  'builtinTerminalRestoreResume',
  'builtinTerminalDaemonUpdate',
] as const satisfies readonly (keyof Preferences)[];
export type BuiltinOptionKey = (typeof BUILTIN_OPTION_KEYS)[number];

/**
 * Every row, in the order drawn. `term-font-size` and `term-theme` are this computer's own
 * (local storage, every terminal window), not shared preferences.
 */
export const BUILTIN_OPTION_ROWS = [
  'builtin-terminal-window',
  'builtin-terminal-open-in',
  'builtin-terminal-on-top',
  'builtin-terminal-row-line',
  'builtin-terminal-preview',
  'builtin-terminal-fold-asleep',
  'builtin-terminal-sleep',
  'builtin-terminal-sleep-minutes',
  'builtin-terminal-restore',
  'builtin-terminal-restore-resume',
  'builtin-terminal-daemon-update',
  'term-font-size',
  'term-theme',
] as const;
export type BuiltinOptionRow = (typeof BUILTIN_OPTION_ROWS)[number];

/**
 * The rows shown for these preferences: those no switch above them hides (src/shared/settings.ts,
 * the same rule as the settings page). The text size and theme always show (the mini terminal
 * uses them too).
 */
export const builtinOptionRows = (prefs: Partial<Preferences> | undefined): BuiltinOptionRow[] =>
  BUILTIN_OPTION_ROWS.filter((row) => settingBlockedBy(row, prefs) === null);

/**
 * A patch the terminal manager window may save (`office:call` `preferences`): a plain object of
 * one or more built-in terminal options and nothing else. The service still validates each value.
 */
export function builtinOptionsPatch(patch: unknown): patch is Partial<Preferences> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
  const keys = Object.keys(patch);
  return (
    keys.length > 0 && keys.every((k) => (BUILTIN_OPTION_KEYS as readonly string[]).includes(k))
  );
}
