import type { Preferences } from './types';
import { builtinSleepChosen } from './term-list';

/**
 * The built-in terminal's options (#535): one list for Settings › 터미널 and the terminal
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
 * The rows shown for these preferences: the built-in terminal's own only while it is on, the
 * minutes only while sleeping is on, the restart's resume only while restoring is on; the text
 * size and theme always (the mini terminal uses them too).
 */
export function builtinOptionRows(
  prefs: Pick<Preferences, 'builtinTerminal' | BuiltinOptionKey> | undefined,
): BuiltinOptionRow[] {
  const on = prefs?.builtinTerminal === true;
  return BUILTIN_OPTION_ROWS.filter((row) => {
    if (row === 'term-font-size' || row === 'term-theme') return true;
    if (!on) return false;
    if (row === 'builtin-terminal-sleep-minutes') return builtinSleepChosen(prefs);
    if (row === 'builtin-terminal-restore-resume')
      return prefs?.builtinTerminalRestoreAfterRestart !== false;
    return true;
  });
}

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
