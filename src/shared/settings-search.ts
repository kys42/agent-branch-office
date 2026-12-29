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

/** The words of one language the search reads. */
type Words = Pick<Messages, 'settingsMenu' | 'settings'>;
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
  words: Words,
  all: readonly Words[],
  env: SettingsEnv,
  prefs: Preferences | undefined,
): SettingsHits {
  const shown = words.settingsMenu;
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
          const { label, keywords } = menuText(page, l.settingsMenu, env);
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
    const { page, view } = settingItem(id);
    // Where it is, by name: '큰 사무실 브랜치' tells one screen's setting from another's.
    const placeIn = (l: Words) =>
      `${menuText(page, l.settingsMenu, env).label} ${view ? l.settings.views.modes[view].title : ''}`;
    const place = [words, ...all].map(placeIn).join(' ');
    const near = [
      text.hint ?? '',
      text.warn ?? '',
      ...all.flatMap(({ settingsMenu: { items } }) => [items[id].label, items[id].keywords ?? '']),
    ];
    const tier = tierOf([text.label], near, `${text.more ?? ''} ${place}`, q);
    if (tier === null) return [];
    // A typed word that only the long text shows. What is in sight is this language's name, lines
    // and place; the other words and the other languages' names only help to match.
    const inSight = searchNorm(
      [text.label, text.hint ?? '', text.warn ?? '', placeIn(words)].join(' '),
    );
    const more = searchNorm(text.more ?? '');
    const inMore = searchWords(q).some((w) => !inSight.includes(w) && more.includes(w));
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
