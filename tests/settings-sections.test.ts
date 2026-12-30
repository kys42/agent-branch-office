import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SETTING_IDS,
  SETTINGS_NEEDS,
  SETTINGS_PAGES,
  SETTINGS_SECTIONS,
  SETTINGS_VIEWS,
  advancedSettings,
  isSettingsSection,
  pageOffered,
  parseRoute,
  routeKey,
  sectionTarget,
  settingBlockedBy,
  settingItem,
  settingShown,
  settingsHashSection,
  type SettingsEnv,
} from '../src/shared/settings';
import { OLD_CONTROLS, OLD_SECTIONS } from './settings-inventory';

const env = (over: Partial<SettingsEnv> = {}): SettingsEnv => ({
  ...(Object.fromEntries(SETTINGS_NEEDS.map((n) => [n, true])) as SettingsEnv),
  ...over,
});

test('Every control from before has a place, and every setting is on the list', () => {
  for (const { was, id } of OLD_CONTROLS) assert.ok(SETTING_IDS.includes(id), `${was} → ${id}`);
  const listed = new Set(OLD_CONTROLS.map((c) => c.id));
  // Only what the menus themselves added has no older control.
  assert.deepEqual(
    SETTING_IDS.filter((id) => !listed.has(id)),
    [],
  );
  // One line of the list per old control.
  assert.equal(new Set(OLD_CONTROLS.map((c) => c.was)).size, OLD_CONTROLS.length);
});

test('Every menu is a section that opens itself', () => {
  for (const page of SETTINGS_PAGES) {
    assert.ok(isSettingsSection(page));
    assert.equal(sectionTarget(page).route.page, page);
  }
});

test('Deep links from before keep working and land on the right page and part', () => {
  for (const [id, [route, at]] of Object.entries(OLD_SECTIONS)) {
    assert.ok(isSettingsSection(id), id);
    const target = sectionTarget(id);
    assert.equal(routeKey(target.route), route, id);
    assert.equal(
      target.setting
        ? `setting:${target.setting}`
        : target.section
          ? `section:${target.section}`
          : '',
      at,
      id,
    );
  }
  assert.equal(isSettingsSection('toString'), false);
  assert.equal(isSettingsSection(undefined), false);
});

test('A deep link to one setting names a setting of the page it opens', () => {
  for (const id of SETTINGS_SECTIONS) {
    const { route, setting } = sectionTarget(id);
    if (setting) assert.equal(settingItem(setting).page, route.page, id);
  }
});

test('The settings window reads its section from the hash', () => {
  assert.equal(settingsHashSection('#settings'), undefined);
  assert.equal(settingsHashSection('#settings=office'), 'office');
  assert.equal(settingsHashSection('#settings=nope'), undefined);
  assert.equal(settingsHashSection('#card'), undefined);
});

test('A page is remembered by a key that reads back, and nonsense is no page', () => {
  for (const page of SETTINGS_PAGES) assert.deepEqual(parseRoute(page), { page });
  for (const view of SETTINGS_VIEWS)
    assert.deepEqual(parseRoute(`views/${view}`), { page: 'views', view });
  for (const bad of [null, undefined, '', 'nope', 'look/pet', 'views/nope', 'views/pet/x'])
    assert.equal(parseRoute(bad), null);
});

test('Settings under a switch that is off hide, and name the outermost one', () => {
  const off = { builtinTerminal: false } as const;
  const on = { builtinTerminal: true } as const;
  assert.equal(settingBlockedBy('builtin-terminal-sleep-minutes', off), 'builtin-terminal');
  assert.equal(
    settingBlockedBy('builtin-terminal-sleep-minutes', { ...on, builtinTerminalSleep: false }),
    'builtin-terminal-sleep',
  );
  assert.equal(settingBlockedBy('builtin-terminal-sleep-minutes', on), null);
  // What applies whatever the switch says stays: the text size, theme and prompt-free starts.
  for (const id of ['term-font-size', 'term-theme', 'tmux-skip', 'builtin-terminal-list'] as const)
    assert.ok(settingShown(id, env(), off), id);
  assert.equal(settingBlockedBy('brief-engine', undefined), 'brief');
  assert.equal(settingBlockedBy('quick-switch-keys', undefined), null);
});

test('No setting depends on a switch of another need or on itself', () => {
  for (const id of SETTING_IDS) {
    const seen = new Set([id]);
    for (let up = settingItem(id).parent; up; up = settingItem(up).parent) {
      assert.ok(SETTING_IDS.includes(up), `${id} → ${up}`);
      assert.ok(!seen.has(up), id);
      seen.add(up);
    }
    const { within } = settingItem(id);
    if (within) assert.equal(settingItem(within).page, settingItem(id).page, id);
  }
});

test('A browser with the sample office is offered only what it can do', () => {
  const none = Object.fromEntries(SETTINGS_NEEDS.map((n) => [n, false])) as SettingsEnv;
  assert.deepEqual(
    SETTINGS_PAGES.filter((page) => pageOffered(page, none)),
    [
      'brief',
      'notifications',
      'chat',
      'views',
      'character',
      'look',
      'rules',
      'data',
      'privacy',
      'app',
    ],
  );
  assert.deepEqual(
    SETTINGS_VIEWS.filter((view) => pageOffered('views', none, view)),
    ['office'],
  );
  // Windows: no built-in terminal, but starting without prompts keeps its page.
  assert.ok(pageOffered('terminal', env({ builtin: false, builtinList: false })));
  assert.deepEqual(advancedSettings({ page: 'terminal' }, env({ builtin: false }), {}), []);
});

test('Next to-do has its own switch, whatever the quick switch says', () => {
  assert.equal(settingBlockedBy('next-todo-keys', { quickSwitch: false }), null);
  assert.equal(settingBlockedBy('next-todo-keys', { nextTodoShortcut: false }), 'next-todo');
  assert.equal(settingBlockedBy('quick-switch-keys', { nextTodoShortcut: false }), null);
  for (const id of ['next-todo', 'next-todo-keys'] as const) {
    assert.ok(settingShown(id, env(), undefined), id);
    assert.equal(settingShown(id, env({ desktop: false }), undefined), false, id);
  }
});

test('The row details are under Advanced, beside the preview, while the terminal is on', () => {
  const page = { page: 'terminal' } as const;
  const fine = advancedSettings(page, env(), { builtinTerminal: true });
  const at = fine.indexOf('builtin-terminal-row-line');
  assert.ok(at >= 0);
  assert.equal(fine[at + 1], 'builtin-terminal-preview');
  assert.ok(!advancedSettings(page, env(), {}).includes('builtin-terminal-row-line'));
});
