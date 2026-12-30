import type { Messages } from './i18n';
import type { SettingsEnv, SettingsPage } from './settings';

type Menu = Messages['settingsMenu'];

const TAGS: Partial<Record<SettingsPage, keyof Menu['tags']>> = {
  brief: 'beta',
  terminal: 'experimental',
  federation: 'beta',
};

/** Windows: the terminal menu holds only whether new sessions ask for permission. */
export const promptsOnly = (env: SettingsEnv) => env.send && !env.builtin;

/** A menu's name, line, other words and tag: the same on the home, its page and in the search. */
export function menuText(
  page: SettingsPage,
  menu: Menu,
  env: SettingsEnv,
): { label: string; hint: string; keywords: string; tag: string | null } {
  if (page === 'terminal' && promptsOnly(env)) return { ...menu.terminalPrompts, tag: null };
  const tag = TAGS[page];
  return { ...menu.pages[page], tag: tag ? menu.tags[tag] : null };
}
