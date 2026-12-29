import type { Messages } from './i18n';
import { namesTier, searchNorm, searchWords } from './search-match';
import {
  SETTING_IDS,
  SETTINGS_PAGES,
  pageOffered,
  settingBlockedBy,
  settingItem,
  settingOffered,
  settingRoute,
  type SettingId,
  type SettingsEnv,
  type SettingsPage,
  type SettingsRoute,
  type SettingsTarget,
} from './settings';
import { menuText } from './settings-text';
import type { Preferences } from './types';

type Menu = Messages['settingsMenu'];
export interface SettingHit {
  id: SettingId;
  /** Where it is. */
  route: SettingsRoute;
  /** Hidden now: the switch that brings it back. */
  blockedBy: SettingId | null;
  /** Only the text behind the info button says what was typed. */
  inMore: boolean;
  /** Where picking it goes: the setting (its long text open when that is what matched), or the
   * switch that brings it back, on the switch's own page. */
  target: SettingsTarget & { more?: boolean };
}
export interface SettingsHits {
  pages: SettingsPage[];
  settings: SettingHit[];
}

/** After every name match (`MATCH`): the line under it and its other words, then the long text. */
const HINT = 10;
const MORE = 20;

function tierOf(names: readonly string[], near: readonly string[], far: string, q: string) {
  const name = namesTier(names, q);
  if (name !== null) return name;
  const words = searchWords(q);
  const holds = (text: string) => words.every((w) => text.includes(w));
  const line = searchNorm([...names, ...near].join(' '));
  if (line.includes(q)) return HINT;
  if (holds(line)) return HINT + 1;
  return holds(`${line} ${searchNorm(far)}`) ? MORE : null;
}

/**
 * The menus and settings a typed word finds, best first: by name, line, other words and long
 * text in the reader's language, and by name and other words in the others (`all`), so either
 * language finds a setting. Only this app's own words are searched, never a project or a path.
 */
export function searchSettings(
  query: string,
  shown: Menu,
  all: readonly Menu[],
  env: SettingsEnv,
  prefs: Preferences | undefined,
): SettingsHits {
  const q = searchNorm(query);
  if (!q) return { pages: [], settings: [] };
  const pages = SETTINGS_PAGES.flatMap((page) => {
    if (!pageOffered(page, env)) return [];
    const text = menuText(page, shown, env);
    const tier = tierOf(
      [text.label],
      [
        text.hint,
        ...all.flatMap((l) => {
          const { label, keywords } = menuText(page, l, env);
          return [label, keywords];
        }),
      ],
      '',
      q,
    );
    return tier === null ? [] : [{ page, tier }];
  });
  const settings = SETTING_IDS.flatMap((id) => {
    if (!settingOffered(id, env)) return [];
    const text = shown.items[id];
    const place = menuText(settingItem(id).page, shown, env).label;
    const tier = tierOf(
      [text.label],
      [
        text.hint ?? '',
        text.warn ?? '',
        ...all.flatMap((l) => [l.items[id].label, l.items[id].keywords ?? '']),
      ],
      `${text.more ?? ''} ${place}`,
      q,
    );
    if (tier === null) return [];
    const inMore =
      tier === MORE && searchWords(q).some((w) => searchNorm(text.more ?? '').includes(w));
    const blockedBy = settingBlockedBy(id, prefs);
    const target = blockedBy
      ? { route: settingRoute(blockedBy), setting: blockedBy }
      : { route: settingRoute(id), setting: id, more: inMore };
    return [{ id, route: settingRoute(id), blockedBy, inMore, target, tier }];
  });
  return {
    pages: pages.sort((a, b) => a.tier - b.tier).map((x) => x.page),
    settings: settings.sort((a, b) => a.tier - b.tier).map(({ tier: _, ...hit }) => hit),
  };
}
