import { briefSettings } from './brief';
import { cardReadSettings } from './card-reads';
import { nextTodoSetting, quickSwitchSetting } from './quick-switch';
import { builtinSleepChosen } from './term-list';
import type { Preferences, ViewMode } from './types';

/**
 * Settings as a home and one page per menu (#578): what menus there are, which setting sits on
 * which page, and what a setting needs to be shown. The home, the search, the deep links and the
 * command palette all read this one list; the pages only draw (src/components/settings/), and the
 * words are in the `settingsMenu` catalog under the same ids.
 */
export const SETTINGS_GROUPS = {
  features: ['brief', 'terminal', 'reply', 'quick', 'phone', 'federation'],
  screens: ['notifications', 'chat', 'views', 'character', 'look', 'rules'],
  data: ['data', 'privacy', 'app'],
} as const;
export type SettingsGroupId = keyof typeof SETTINGS_GROUPS;
export type SettingsPage = (typeof SETTINGS_GROUPS)[SettingsGroupId][number];
export const SETTINGS_PAGES: readonly SettingsPage[] = Object.values(SETTINGS_GROUPS).flat();
/** The screens of 'What each screen shows', each with a page of its own under it. */
export const SETTINGS_VIEWS = ['pet', 'dock', 'tiny', 'office'] as const satisfies ViewMode[];

/** What this window can do: a setting whose need is missing is not offered at all. */
export const SETTINGS_NEEDS = [
  /** The desktop app (not a browser). */
  'desktop',
  /** The desktop app with a real office (not the sample one). */
  'app',
  /** A real office. */
  'live',
  /** Where a notification can take a reply (macOS). */
  'notifyReply',
  'send',
  'answers',
  /** The built-in terminal (macOS and Linux). */
  'builtin',
  'builtinList',
  'terminalManager',
  'phone',
  'federation',
  'storage',
  'appHealth',
] as const;
export type SettingsNeed = (typeof SETTINGS_NEEDS)[number];
export type SettingsEnv = Record<SettingsNeed, boolean>;

interface SettingItem {
  page: SettingsPage;
  /** On this screen's own page under `views`. */
  view?: ViewMode;
  /** Rarely changed: under the page's Advanced. */
  advanced?: boolean;
  /** The switch it depends on: while that is off, this one is hidden. */
  parent?: string;
  /** Not always there (a list with nothing in it, a part loaded later): go to this one instead. */
  within?: string;
  needs?: SettingsNeed;
}

/** Every setting, in the order its page shows it. */
export const SETTING_ITEMS = {
  brief: { page: 'brief' },
  'brief-engine': { page: 'brief', parent: 'brief' },
  'brief-model': { page: 'brief', parent: 'brief' },
  'brief-triggers': { page: 'brief', parent: 'brief' },
  'brief-sections': { page: 'brief', parent: 'brief' },
  'brief-collapsed': { page: 'brief', parent: 'brief' },
  'brief-usage': { page: 'brief', parent: 'brief', needs: 'live' },

  'builtin-terminal': { page: 'terminal', needs: 'builtin' },
  'builtin-terminal-window': { page: 'terminal', parent: 'builtin-terminal', needs: 'builtin' },
  'builtin-terminal-open-in': { page: 'terminal', parent: 'builtin-terminal', needs: 'builtin' },
  'builtin-terminal-sleep': { page: 'terminal', parent: 'builtin-terminal', needs: 'builtin' },
  'builtin-terminal-sleep-minutes': {
    page: 'terminal',
    parent: 'builtin-terminal-sleep',
    needs: 'builtin',
  },
  // Shown by itself while sessions still run with the terminal off (BuiltinTerminals).
  'builtin-terminal-list': {
    page: 'terminal',
    within: 'builtin-terminal',
    needs: 'builtinList',
  },
  'term-font-size': { page: 'terminal', needs: 'builtin' },
  'term-theme': { page: 'terminal', needs: 'builtin' },
  'tmux-skip': { page: 'terminal', needs: 'send' },
  'builtin-terminal-restore': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal',
    needs: 'builtin',
  },
  'builtin-terminal-restore-resume': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal-restore',
    needs: 'builtin',
  },
  'builtin-terminal-on-top': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal',
    needs: 'builtin',
  },
  'builtin-terminal-row-line': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal',
    needs: 'builtin',
  },
  'builtin-terminal-preview': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal',
    needs: 'builtin',
  },
  'builtin-terminal-fold-asleep': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal',
    needs: 'builtin',
  },
  'builtin-terminal-daemon-update': {
    page: 'terminal',
    advanced: true,
    parent: 'builtin-terminal',
    needs: 'builtin',
  },

  'terminal-send': { page: 'reply', needs: 'send' },
  'answer-questions': { page: 'reply', needs: 'answers' },
  'answer-permissions': { page: 'reply', needs: 'answers' },

  'quick-switch': { page: 'quick', needs: 'desktop' },
  'quick-switch-keys': { page: 'quick', parent: 'quick-switch', needs: 'desktop' },
  'next-todo': { page: 'quick', needs: 'desktop' },
  'next-todo-keys': { page: 'quick', parent: 'next-todo', needs: 'desktop' },

  mobile: { page: 'phone', needs: 'phone' },
  'mobile-address': { page: 'phone', within: 'mobile', needs: 'phone' },
  'mobile-code': { page: 'phone', within: 'mobile', needs: 'phone' },
  'mobile-help': { page: 'phone', within: 'mobile', needs: 'phone' },

  federation: { page: 'federation', needs: 'federation' },
  'federation-import': { page: 'federation', within: 'federation', needs: 'federation' },
  'federation-offices': { page: 'federation', within: 'federation', needs: 'federation' },

  'notify-finals': { page: 'notifications', needs: 'app' },
  'notify-calls': { page: 'notifications', needs: 'app' },
  'notify-reply': { page: 'notifications', needs: 'notifyReply' },
  'notify-sound': { page: 'notifications', needs: 'app' },
  'read-on-open': { page: 'notifications' },
  'read-dwell': { page: 'notifications', parent: 'read-on-open' },

  'live-reply': { page: 'chat', needs: 'desktop' },
  'latest-open': { page: 'chat' },
  'chat-outputs': { page: 'chat' },
  'card-outputs': { page: 'chat' },
  'restore-pinned': { page: 'chat', needs: 'desktop' },

  'pet-tally': { page: 'views', view: 'pet', needs: 'desktop' },
  'pet-name': { page: 'views', view: 'pet', needs: 'desktop' },
  'pet-groups': { page: 'views', view: 'pet', advanced: true, needs: 'desktop' },
  'pet-turn-effect': { page: 'views', view: 'pet', advanced: true, needs: 'desktop' },
  'pet-petting': { page: 'views', view: 'pet', advanced: true, needs: 'desktop' },
  'dock-pill': { page: 'views', view: 'dock', needs: 'desktop' },
  'dock-tally': { page: 'views', view: 'dock', needs: 'desktop' },
  'dock-hide-read': { page: 'views', view: 'dock', needs: 'desktop' },
  'dock-terminal-button': {
    page: 'views',
    view: 'dock',
    parent: 'builtin-terminal',
    needs: 'terminalManager',
  },
  'dock-branch': { page: 'views', view: 'dock', advanced: true, needs: 'desktop' },
  'dock-papers': { page: 'views', view: 'dock', advanced: true, needs: 'desktop' },
  'dock-beacon': { page: 'views', view: 'dock', advanced: true, needs: 'desktop' },
  'dock-focus': { page: 'views', view: 'dock', advanced: true, needs: 'desktop' },
  'dock-pill-reset': { page: 'views', view: 'dock', advanced: true, needs: 'desktop' },
  'tiny-tally': { page: 'views', view: 'tiny', needs: 'desktop' },
  'tiny-names': { page: 'views', view: 'tiny', needs: 'desktop' },
  'tiny-final-dot': { page: 'views', view: 'tiny', needs: 'desktop' },
  'tiny-effects': { page: 'views', view: 'tiny', advanced: true, needs: 'desktop' },
  'office-branch': { page: 'views', view: 'office' },
  'office-return': { page: 'views', view: 'office', needs: 'desktop' },
  'office-papers': { page: 'views', view: 'office', advanced: true },
  'office-beacon': { page: 'views', view: 'office', advanced: true },
  'office-focus': { page: 'views', view: 'office', advanced: true },

  characters: { page: 'character' },
  desks: { page: 'character' },
  'reduced-motion': { page: 'character' },

  'text-size': { page: 'look' },
  'reading-font': { page: 'look' },
  accent: { page: 'look' },
  glass: { page: 'look', needs: 'desktop' },
  'panel-reset': { page: 'look', advanced: true },

  standby: { page: 'rules' },
  'auto-archive': { page: 'rules' },
  'archive-days': { page: 'rules', parent: 'auto-archive' },
  'helper-desks': { page: 'rules' },
  zones: { page: 'rules' },
  bubble: { page: 'rules', advanced: true },
  ready: { page: 'rules', advanced: true },
  'helper-stack': { page: 'rules', advanced: true, parent: 'helper-desks' },
  'helper-retain': { page: 'rules', advanced: true },
  ranking: { page: 'rules', advanced: true },

  connectors: { page: 'data' },
  'max-sessions': { page: 'data' },
  storage: { page: 'data', needs: 'storage' },
  'claude-dirs': { page: 'data', advanced: true, needs: 'live' },
  mcp: { page: 'data', advanced: true },

  privacy: { page: 'privacy' },
  pause: { page: 'privacy' },
  exclude: { page: 'privacy' },
  'local-data': { page: 'privacy' },

  language: { page: 'app' },
  'update-check': { page: 'app', needs: 'app' },
  'update-startup': { page: 'app', needs: 'app' },
  'update-preview': { page: 'app', needs: 'app' },
  'app-health': { page: 'app', needs: 'appHealth' },
} as const satisfies Record<string, SettingItem>;
export type SettingId = keyof typeof SETTING_ITEMS;
export const SETTING_IDS = Object.keys(SETTING_ITEMS) as SettingId[];
export const settingItem = (
  id: SettingId,
): SettingItem & { parent?: SettingId; within?: SettingId } => SETTING_ITEMS[id];

type Prefs = Partial<Preferences> | undefined;
/** The switches other settings depend on, as they are now. */
const SWITCHES: Partial<Record<SettingId, (p: Prefs) => boolean>> = {
  brief: (p) => briefSettings(p?.sessionBrief).enabled,
  'builtin-terminal': (p) => p?.builtinTerminal === true,
  'builtin-terminal-sleep': (p) => builtinSleepChosen(p),
  'builtin-terminal-restore': (p) => p?.builtinTerminalRestoreAfterRestart !== false,
  'quick-switch': (p) => quickSwitchSetting(p).enabled,
  'next-todo': (p) => nextTodoSetting(p).enabled,
  'read-on-open': (p) => cardReadSettings(p).enabled,
  'auto-archive': (p) => p?.autoArchive !== false,
  'helper-desks': (p) => p?.helperDesks !== false,
};

/** This window can offer the setting at all: what it needs, and every switch above it. */
export const settingOffered = (id: SettingId, env: SettingsEnv): boolean => {
  const { needs, parent } = settingItem(id);
  return (!needs || env[needs]) && (!parent || settingOffered(parent, env));
};
/** The outermost switch that is off above a setting: what brings it back. Null: it shows. */
export function settingBlockedBy(id: SettingId, prefs: Prefs): SettingId | null {
  let blocked: SettingId | null = null;
  for (let up = settingItem(id).parent; up; up = settingItem(up).parent) {
    const on = SWITCHES[up];
    if (on && !on(prefs)) blocked = up;
  }
  return blocked;
}
export const settingShown = (id: SettingId, env: SettingsEnv, prefs: Prefs) =>
  settingOffered(id, env) && settingBlockedBy(id, prefs) === null;

/** A menu is offered when any of its settings is. */
export const pageOffered = (page: SettingsPage, env: SettingsEnv, view?: ViewMode) =>
  SETTING_IDS.some((id) => {
    const item = settingItem(id);
    return item.page === page && (!view || item.view === view) && settingOffered(id, env);
  });
/** The settings under a page's Advanced now. */
export const advancedSettings = (route: SettingsRoute, env: SettingsEnv, prefs: Prefs) =>
  SETTING_IDS.filter((id) => {
    const item = settingItem(id);
    return (
      item.advanced &&
      item.page === route.page &&
      item.view === route.view &&
      settingShown(id, env, prefs)
    );
  });

// ── Where a page or a setting is ──

export interface SettingsRoute {
  page: SettingsPage;
  view?: ViewMode;
}
export const routeKey = (r: SettingsRoute) => (r.view ? `${r.page}/${r.view}` : r.page);
export function parseRoute(key: string | null | undefined): SettingsRoute | null {
  const [page, view, ...rest] = (key ?? '').split('/');
  if (rest.length || !(SETTINGS_PAGES as readonly string[]).includes(page)) return null;
  if (view === undefined) return { page: page as SettingsPage };
  return page === 'views' && (SETTINGS_VIEWS as readonly string[]).includes(view)
    ? { page, view: view as ViewMode }
    : null;
}
export const settingRoute = (id: SettingId): SettingsRoute => {
  const { page, view } = settingItem(id);
  return view ? { page, view } : { page };
};

/** Where to go: a page, and there a section (`data-guide-section`) or a setting. */
export interface SettingsTarget {
  route: SettingsRoute;
  section?: SettingsSection;
  setting?: SettingId;
}

/**
 * Sections are the deep-link names (`#settings=<id>`, `settings.open(id)`): every menu, and every
 * name used before the menus existed (the seven tabs and the parts inside them).
 */
const SECTIONS = {
  ...(Object.fromEntries(SETTINGS_PAGES.map((page) => [page, { route: { page } }])) as Record<
    SettingsPage,
    { route: SettingsRoute }
  >),
  // The tabs from before.
  general: { route: { page: 'app' } },
  appearance: { route: { page: 'character' }, section: 'appearance' },
  office: { route: { page: 'rules' }, section: 'office' },
  spaces: { route: { page: 'rules' }, section: 'zones' },
  connections: { route: { page: 'data' }, section: 'connections' },
  records: { route: { page: 'data' }, section: 'records' },
  // The parts inside them.
  language: { route: { page: 'app' }, setting: 'language' },
  updates: { route: { page: 'app' }, section: 'updates' },
  privacy: { route: { page: 'privacy' }, section: 'privacy' },
  // The single long page called pause, motion, privacy and terminal "rhythm".
  rhythm: { route: { page: 'privacy' }, section: 'privacy' },
  exclude: { route: { page: 'privacy' }, setting: 'exclude' },
  notifications: { route: { page: 'notifications' }, section: 'notifications' },
  reading: { route: { page: 'notifications' }, section: 'reading' },
  answers: { route: { page: 'reply' }, section: 'answers' },
  builtin: { route: { page: 'terminal' }, section: 'builtin' },
  // Each global shortcut's own row.
  'quick-switch': { route: { page: 'quick' }, setting: 'quick-switch' },
  'next-todo': { route: { page: 'quick' }, setting: 'next-todo' },
  desks: { route: { page: 'character' }, section: 'desks' },
  motion: { route: { page: 'character' }, setting: 'reduced-motion' },
  dock: { route: { page: 'views', view: 'dock' } },
  text: { route: { page: 'look' }, section: 'text' },
  accent: { route: { page: 'look' }, setting: 'accent' },
  glass: { route: { page: 'look' }, setting: 'glass' },
  panels: { route: { page: 'look' }, setting: 'panel-reset' },
  helpers: { route: { page: 'rules' }, setting: 'helper-desks' },
  zones: { route: { page: 'rules' }, section: 'zones' },
  mobile: { route: { page: 'phone' } },
  mcp: { route: { page: 'data' }, setting: 'mcp' },
} as const satisfies Record<string, { route: SettingsRoute; section?: string; setting?: string }>;
export type SettingsSection = keyof typeof SECTIONS;
export const SETTINGS_SECTIONS = Object.keys(SECTIONS) as SettingsSection[];

export const isSettingsSection = (v: unknown): v is SettingsSection =>
  typeof v === 'string' && Object.hasOwn(SECTIONS, v);
export const sectionTarget = (section: SettingsSection): SettingsTarget => SECTIONS[section];
/** `#settings` or `#settings=<section>` opens the settings window (see main.tsx). */
export const settingsHashSection = (hash: string): SettingsSection | undefined => {
  const section = /^#settings(?:=([\w-]+))?$/.exec(hash)?.[1];
  return isSettingsSection(section) ? section : undefined;
};
