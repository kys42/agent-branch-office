import test from 'node:test';
import assert from 'node:assert/strict';
import { messagesFor } from '../src/shared/i18n';
import {
  SETTING_IDS,
  SETTINGS_NEEDS,
  SETTINGS_PAGES,
  pageOffered,
  settingItem,
  settingOffered,
  type SettingId,
  type SettingsEnv,
} from '../src/shared/settings';
import { searchSettings } from '../src/shared/settings-search';
import { menuText } from '../src/shared/settings-text';
import { settingsState, type SettingsStateInput } from '../src/shared/settings-state';
import type { Preferences } from '../src/shared/types';

const ko = messagesFor('ko');
const en = messagesFor('en');
const all = [ko, en];
const env = (over: Partial<SettingsEnv> = {}): SettingsEnv => ({
  ...(Object.fromEntries(SETTINGS_NEEDS.map((n) => [n, true])) as SettingsEnv),
  ...over,
});
const none = () => Object.fromEntries(SETTINGS_NEEDS.map((n) => [n, false])) as SettingsEnv;
const prefs = (over: Partial<Preferences> = {}) =>
  ({ excludedProjects: [], ...over }) as unknown as Preferences;
const find = (q: string, l: 'ko' | 'en' = 'ko', p = prefs(), e = env()) =>
  searchSettings(q, l === 'ko' ? ko : en, all, e, p);

test('Every menu and setting has a name and a short line in both languages', () => {
  for (const l of [ko, en]) {
    const menu = l.settingsMenu;
    for (const page of SETTINGS_PAGES) {
      assert.ok(menu.pages[page].label && menu.pages[page].hint && menu.pages[page].keywords);
    }
    for (const id of SETTING_IDS) {
      const text = menu.items[id];
      assert.ok(text.label, id);
      assert.ok(text.hint || text.warn, `${id} has a line`);
      const line = text.hint ?? '';
      assert.ok(line.length <= (l === ko ? 60 : 90), `${id}: ${line}`);
    }
  }
  // The two languages say the same amount: a warning or a fold in one is in the other.
  for (const id of SETTING_IDS) {
    const [a, b] = [ko.settingsMenu.items[id], en.settingsMenu.items[id]];
    assert.equal(!!a.warn, !!b.warn, id);
    assert.equal(!!a.more, !!b.more, id);
  }
});

test('What a person must know before turning something on is a warning, never folded', () => {
  for (const l of [ko, en])
    for (const id of [
      'brief',
      'tmux-skip',
      'terminal-send',
      'answer-questions',
      'answer-permissions',
    ] as const)
      assert.ok(l.settingsMenu.items[id].warn, id);
});

test('Either language finds a setting by its name or another word for it', () => {
  const cases: [string, SettingId][] = [
    ['글자 크기', 'text-size'],
    ['폰트', 'reading-font'],
    ['font', 'reading-font'],
    ['핀보드', 'brief'],
    ['yolo', 'tmux-skip'],
    ['데몬', 'builtin-terminal-daemon-update'],
    ['tailscale', 'mobile'],
    ['투명', 'glass'],
    ['language', 'language'],
    ['언어', 'language'],
    ['단축키', 'quick-switch-keys'],
  ];
  for (const [q, id] of cases)
    for (const l of ['ko', 'en'] as const)
      assert.ok(
        find(q, l).settings.some((s) => s.id === id),
        `${q} (${l}) → ${id}`,
      );
  assert.ok(find('알림').pages[0] === 'notifications');
  assert.deepEqual(find('   '), { pages: [], settings: [] });
  assert.deepEqual(find('zzqqxx'), { pages: [], settings: [] });
});

test('A name match comes before a match in the line under it', () => {
  const [first] = find('강조 색').settings;
  assert.equal(first.id, 'accent');
});

test('A setting whose feature is off says which switch brings it back', () => {
  const hit = (p: Preferences) =>
    find('재우기까지', 'ko', p).settings.find((s) => s.id === 'builtin-terminal-sleep-minutes');
  assert.equal(hit(prefs())?.blockedBy, 'builtin-terminal');
  assert.equal(hit(prefs({ builtinTerminal: true }))?.blockedBy, null);
});

test('Picking a hidden setting goes to the page of the switch above it', () => {
  const hit = (p: Preferences) =>
    find('터미널 관리 버튼', 'ko', p).settings.find((s) => s.id === 'dock-terminal-button')!;
  assert.deepEqual(hit(prefs()).target, {
    route: { page: 'terminal' },
    setting: 'builtin-terminal',
  });
  assert.deepEqual(hit(prefs({ builtinTerminal: true })).target, {
    route: { page: 'views', view: 'dock' },
    setting: 'dock-terminal-button',
    more: false,
  });
});

test('Each line says what its own setting changes: no two on a page say the same', () => {
  for (const l of [ko, en])
    for (const page of SETTINGS_PAGES) {
      const lines = SETTING_IDS.filter(
        (id) => settingItem(id).page === page && !settingItem(id).view,
      )
        .map((id) => l.settingsMenu.items[id].hint)
        .filter(Boolean);
      assert.equal(new Set(lines).size, lines.length, page);
    }
});

test('On Windows the terminal menu is about permission prompts, never a terminal that is on', () => {
  const windows = env({ builtin: false, builtinList: false, terminalManager: false });
  for (const l of [ko, en]) {
    const text = menuText('terminal', l.settingsMenu, windows);
    assert.equal(text.label, l.settingsMenu.terminalPrompts.label);
    assert.equal(text.tag, null);
    for (const skip of [true, false]) {
      const state = settingsState(
        'terminal',
        l,
        now({ env: windows, prefs: prefs({ tmuxSkipPermissions: skip }) }),
      );
      const { promptsSkipped, promptsAsked } = l.settingsMenu.states;
      assert.equal(state, skip ? promptsSkipped : promptsAsked);
    }
    assert.equal(
      menuText('terminal', l.settingsMenu, env()).label,
      l.settingsMenu.pages.terminal.label,
    );
  }
  assert.ok(find('권한', 'ko', prefs(), windows).pages.includes('terminal'));
});

test('What this window cannot do is not found', () => {
  const none = env({ builtin: false, phone: false });
  assert.ok(!find('테마', 'ko', prefs(), none).settings.some((s) => s.id === 'term-theme'));
  assert.ok(!find('휴대폰', 'ko', prefs(), none).pages.includes('phone'));
});

const now = (over: Partial<SettingsStateInput> = {}): SettingsStateInput => ({
  prefs: prefs(),
  env: env(),
  connectors: [],
  ...over,
});

test('The home says each menu’s state from what is set', () => {
  assert.equal(settingsState('reply', ko, now()), ko.settingsMenu.states.off);
  assert.equal(
    settingsState(
      'reply',
      ko,
      now({ terminalSend: true, answers: { questions: 'on', permissions: 'on' } as never }),
    ),
    ko.settingsMenu.states.allOn,
  );
  assert.equal(settingsState('phone', ko, now()), null, 'not read yet');
  assert.equal(
    settingsState(
      'phone',
      ko,
      now({ mobile: { enabled: true, running: false, address: '127.0.0.1' } }),
    ),
    ko.settingsMenu.states.phoneStopped,
  );
  assert.equal(
    settingsState('data', en, now({ connectors: [{ state: 'connected' }, { state: 'missing' }] })),
    en.settingsMenu.states.tools(1),
  );
  for (const page of SETTINGS_PAGES)
    for (const l of [ko, en]) assert.notEqual(settingsState(page, l, now()), '');
});

test('A phone connection open on this computer only does not say a phone can connect', () => {
  for (const [address, state] of [
    ['127.0.0.1', 'phoneLocal'],
    ['100.64.0.10', 'phoneOn'],
  ] as const)
    for (const l of [ko, en])
      assert.equal(
        settingsState('phone', l, now({ mobile: { enabled: true, running: true, address } })),
        l.settingsMenu.states[state],
      );
});

test('No result leads to a setting or a page this window does not offer', () => {
  // The desktop app's sample office, and an app without any one of its parts.
  const sample = env({ ...none(), desktop: true, terminalManager: true });
  const windows = env({ builtin: false, builtinList: false });
  for (const e of [sample, windows, ...SETTINGS_NEEDS.map((n) => env({ [n]: false }))])
    for (const id of SETTING_IDS)
      for (const hit of find(ko.settingsMenu.items[id].label, 'ko', prefs(), e).settings) {
        const { setting, route } = hit.target;
        assert.ok(settingOffered(setting!, e), `${hit.id} → ${setting}`);
        assert.ok(pageOffered(route.page, e, route.view), `${hit.id} → ${route.page}`);
      }
  assert.ok(
    !find('터미널 관리 버튼', 'ko', prefs(), sample).settings.some(
      (s) => s.id === 'dock-terminal-button',
    ),
  );
});

test('The screen a setting is on is part of finding it', () => {
  for (const [q, l] of [
    ['큰 사무실 브랜치', 'ko'],
    ['Big office Branch tags', 'en'],
    ['big office branch', 'ko'],
  ] as const) {
    const ids = find(q, l).settings.map((s) => s.id);
    assert.ok(ids.includes('office-branch'), q);
    assert.ok(!ids.includes('dock-branch'), q);
  }
  // Found by where it is, not by its long text: that stays folded.
  assert.equal(find('데스크 펫 셀 항목').settings[0].inMore, false);
});

test('A word that only the long text shows opens it, even when a hidden word matched too', () => {
  const skip = (q: string, l: 'ko' | 'en') =>
    find(q, l).settings.find((s) => s.id === 'tmux-skip')!;
  assert.equal(skip('terminal yolo', 'en').inMore, true);
  assert.equal(skip('terminal yolo', 'en').target.more, true);
  assert.equal(skip('yolo', 'en').inMore, true);
  assert.equal(skip('yolo', 'ko').inMore, true);
  // In sight, or in no text at all: nothing to open.
  assert.equal(skip('permission prompts', 'en').inMore, false);
  assert.equal(skip('욜로', 'ko').inMore, false);
});

test('A line under a menu’s or a screen’s title has no full stop', () => {
  for (const l of [ko, en])
    for (const { hint } of [
      ...Object.values(l.settingsMenu.pages),
      l.settingsMenu.terminalPrompts,
      ...Object.values(l.settings.views.modes),
    ])
      assert.doesNotMatch(hint, /[.。]$/);
});

test('No state names a project, even without privacy mode', () => {
  const p = prefs({ excludedProjects: ['secret-project'] });
  for (const page of SETTINGS_PAGES)
    assert.ok(!settingsState(page, ko, now({ prefs: p }))?.includes('secret-project'), page);
});

test('The settings that came with next to-do and the row details are found, in either language', () => {
  const on = prefs({ builtinTerminal: true });
  const first = (q: string, l: 'ko' | 'en', p = prefs()) => find(q, l, p).settings[0]?.id;
  assert.equal(first('다음 할 일 단축키', 'ko'), 'next-todo-keys');
  assert.equal(first('next up', 'en'), 'next-todo-keys');
  assert.equal(first('다음 할 일 사용', 'en'), 'next-todo');
  assert.equal(first('관리 창 줄 정보', 'ko', on), 'builtin-terminal-row-line');
  assert.equal(first('row details', 'en', on), 'builtin-terminal-row-line');
  // Under a switch that is off, a hit goes to the switch.
  const off = find('다음 할 일 단축키', 'ko', prefs({ nextTodoShortcut: false })).settings[0];
  assert.equal(off.target.setting, 'next-todo');
});
