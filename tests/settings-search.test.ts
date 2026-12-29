import test from 'node:test';
import assert from 'node:assert/strict';
import { messagesFor } from '../src/shared/i18n';
import {
  SETTING_IDS,
  SETTINGS_NEEDS,
  SETTINGS_PAGES,
  type SettingId,
  type SettingsEnv,
} from '../src/shared/settings';
import { searchSettings } from '../src/shared/settings-search';
import { settingsState, type SettingsStateInput } from '../src/shared/settings-state';
import type { Preferences } from '../src/shared/types';

const ko = messagesFor('ko');
const en = messagesFor('en');
const all = [ko.settingsMenu, en.settingsMenu];
const env = (over: Partial<SettingsEnv> = {}): SettingsEnv => ({
  ...(Object.fromEntries(SETTINGS_NEEDS.map((n) => [n, true])) as SettingsEnv),
  ...over,
});
const prefs = (over: Partial<Preferences> = {}) =>
  ({ excludedProjects: [], ...over }) as unknown as Preferences;
const find = (q: string, l: 'ko' | 'en' = 'ko', p = prefs(), e = env()) =>
  searchSettings(q, (l === 'ko' ? ko : en).settingsMenu, all, e, p);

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
    settingsState('phone', ko, now({ mobile: { enabled: true, running: false } })),
    ko.settingsMenu.states.phoneStopped,
  );
  assert.equal(
    settingsState('data', en, now({ connectors: [{ state: 'connected' }, { state: 'missing' }] })),
    en.settingsMenu.states.tools(1),
  );
  for (const page of SETTINGS_PAGES)
    for (const l of [ko, en]) assert.notEqual(settingsState(page, l, now()), '');
});

test('No state names a project, even without privacy mode', () => {
  const p = prefs({ excludedProjects: ['secret-project'] });
  for (const page of SETTINGS_PAGES)
    assert.ok(!settingsState(page, ko, now({ prefs: p }))?.includes('secret-project'), page);
});
