import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshot } from '../src/lib/demo.js';
import {
  paletteNorm,
  paletteSessions,
  paletteStep,
  residentsByActivity,
  SWITCH_LIMIT,
} from '../src/shared/palette.js';
import {
  acceleratorFromKeys,
  acceleratorLabel,
  isPaletteKey,
  normalAccelerator,
  parseAccelerator,
  QUICK_SWITCH_DEFAULT,
  quickSwitchBounds,
  quickSwitchHelpers,
  quickSwitchLists,
  quickSwitchSetting,
  quickSwitchWanted,
} from '../src/shared/quick-switch.js';
import type { Session } from '../src/shared/types.js';
import {
  isSwitchCommand,
  paletteCommandMatches,
  paletteCommands,
  paletteListsCommands,
} from '../src/shared/palette-commands.js';
import { messagesFor } from '../src/shared/i18n/index.js';

const press = (
  code: string,
  mods: Partial<Record<'meta' | 'ctrl' | 'alt' | 'shift', boolean>>,
) => ({
  code,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

test('quick switch lists every session newest first; ⌘K keeps its triage order', () => {
  const s = demoSnapshot();
  const sessions = s.sessions.map((x, i) => ({ ...x, updatedAt: 1000 + ((i * 7) % 11) }));
  const recent = paletteSessions(sessions, s.notices ?? [], '', false, 'recent');
  assert.equal(recent.length, Math.min(sessions.length, SWITCH_LIMIT));
  for (let i = 1; i < recent.length; i++)
    assert.ok(recent[i - 1].updatedAt >= recent[i].updatedAt, 'sorted by last activity');
  const office = paletteSessions(sessions, s.notices ?? [], '', false, 'office');
  assert.ok(office.length <= 6);
});

test('quick switch filters with the palette matcher; hidden content searches providers only', () => {
  const base = demoSnapshot().sessions[0];
  const mk = (id: string, title: string, updatedAt: number): Session => ({
    ...base,
    id,
    title,
    alias: '',
    project: 'demo',
    area: undefined,
    remote: undefined,
    updatedAt,
  });
  const sessions = [mk('a', 'Payment bug', 1), mk('b', 'Login page', 3), mk('c', 'payment API', 2)];
  assert.deepEqual(
    paletteSessions(sessions, [], '  PAYMENT ', false, 'recent').map((s) => s.id),
    ['c', 'a'],
  );
  assert.deepEqual(paletteSessions(sessions, [], 'payment', true, 'recent'), []);
});

test('↑/↓ stop at either end of the list', () => {
  assert.equal(paletteStep(0, -1, 5), 0);
  assert.equal(paletteStep(0, 1, 5), 1);
  assert.equal(paletteStep(4, 1, 5), 4);
  assert.equal(paletteStep(3, 1, 0), 0);
});

test('shortcut strings parse, normalize and reject what would steal typing', () => {
  assert.equal(normalAccelerator(QUICK_SWITCH_DEFAULT), 'Alt+CommandOrControl+K');
  assert.equal(normalAccelerator('cmd+option+k'), 'Alt+Command+K');
  assert.equal(normalAccelerator('Shift+Ctrl+space'), 'Control+Shift+Space');
  assert.equal(normalAccelerator('CmdOrCtrl+F12'), 'CommandOrControl+F12');
  for (const bad of [
    'K',
    'Shift+K',
    'Alt+',
    '+K',
    'Alt+Alt+K',
    'Hyper+K',
    'Alt+KK',
    'Cmd+CmdOrCtrl+K',
    'constructor+K',
    'toString+Alt+K',
    '',
  ])
    assert.equal(parseAccelerator(bad), null, bad);
});

test('the setting falls back to the default keys and is on unless turned off', () => {
  assert.deepEqual(quickSwitchSetting(undefined), { enabled: true, keys: QUICK_SWITCH_DEFAULT });
  assert.deepEqual(quickSwitchSetting({ quickSwitch: false, quickSwitchKeys: 'Shift+K' }), {
    enabled: false,
    keys: QUICK_SWITCH_DEFAULT,
  });
  assert.equal(quickSwitchSetting({ quickSwitchKeys: 'ctrl+alt+j' }).keys, 'Control+Alt+J');
  assert.equal(quickSwitchWanted({ enabled: true, keys: QUICK_SWITCH_DEFAULT }, true), true);
  assert.equal(quickSwitchWanted({ enabled: true, keys: QUICK_SWITCH_DEFAULT }, false), false);
  assert.equal(quickSwitchWanted({ enabled: false, keys: QUICK_SWITCH_DEFAULT }, true), false);
});

test('recording reads physical keys (Korean input on) and writes ⌘ as CommandOrControl', () => {
  assert.equal(
    acceleratorFromKeys(press('KeyK', { meta: true, alt: true }), true),
    QUICK_SWITCH_DEFAULT,
  );
  assert.equal(
    acceleratorFromKeys(press('KeyK', { ctrl: true, alt: true }), false),
    QUICK_SWITCH_DEFAULT,
  );
  assert.equal(
    acceleratorFromKeys(press('Space', { ctrl: true, alt: true }), true),
    'Control+Alt+Space',
  );
  assert.equal(
    acceleratorFromKeys(press('Digit1', { meta: true, shift: true }), true),
    'Shift+CommandOrControl+1',
  );
  // Modifiers only, Shift only, or nothing: still recording.
  assert.equal(acceleratorFromKeys(press('MetaLeft', { meta: true }), true), null);
  assert.equal(acceleratorFromKeys(press('KeyK', { shift: true }), true), null);
  assert.equal(acceleratorFromKeys(press('KeyK', {}), true), null);
});

test('labels read as each system writes them', () => {
  assert.equal(acceleratorLabel(QUICK_SWITCH_DEFAULT, true), '⌥⌘K');
  assert.equal(acceleratorLabel(QUICK_SWITCH_DEFAULT, false), 'Ctrl+Alt+K');
  assert.equal(acceleratorLabel('Control+Alt+Shift+Space', true), '⌃⌥⇧Space');
});

test('plain ⌘K (Ctrl+K) in a dock or card opens the switch; composition never does', () => {
  assert.equal(isPaletteKey(press('KeyK', { meta: true }), true), true);
  assert.equal(isPaletteKey(press('KeyK', { ctrl: true }), false), true);
  assert.equal(isPaletteKey(press('KeyK', { ctrl: true }), true), false);
  assert.equal(isPaletteKey(press('KeyK', { meta: true, alt: true }), true), false);
  assert.equal(isPaletteKey({ ...press('KeyK', { meta: true }), isComposing: true }, true), false);
});

test('the window opens centred across the display under the pointer, within its work area', () => {
  assert.deepEqual(quickSwitchBounds({ x: 0, y: 25, width: 1440, height: 875 }), {
    x: 400,
    y: 25 + Math.round((875 - 460) * 0.3),
    width: 640,
    height: 460,
  });
  const small = quickSwitchBounds({ x: -800, y: 0, width: 500, height: 400 });
  assert.deepEqual(small, { x: -800, y: 0, width: 500, height: 400 });
});

test('a colleague is dated by the latest of the runs it stands for', () => {
  const base = demoSnapshot().sessions[0];
  const lead = {
    ...base,
    id: 'lead',
    updatedAt: 10,
    resident: { sessionIds: ['lead', 'old', 'new'] },
  } as Session;
  const solo = { ...base, id: 'solo', updatedAt: 20, resident: undefined } as Session;
  const runs = [
    lead,
    solo,
    { ...base, id: 'old', updatedAt: 5 },
    { ...base, id: 'new', updatedAt: 30 },
  ] as Session[];
  const dated = residentsByActivity([lead, solo], runs);
  assert.deepEqual(
    dated.map((s) => [s.id, s.updatedAt]),
    [
      ['lead', 30],
      ['solo', 20],
    ],
  );
  assert.equal(dated[1], solo, 'unchanged colleagues are passed through');
  assert.deepEqual(
    paletteSessions(dated, [], '', false, 'recent').map((s) => s.id),
    ['lead', 'solo'],
  );
});

// Helpers (#466 follow-up): before typing only the main sessions; a search still finds helpers.
const helperOf = (s: Session, kind: 'subagent' | 'child' | 'fork', i: number): Session => ({
  ...s,
  id: `${s.id}-${kind}-${i}`,
  title: `helper-${kind}-${i}`,
  updatedAt: 10_000 + i,
  relation: { kind, parentNativeId: s.nativeId, source: 'test' },
});

test('quick switch leaves subagents and child runs out of the recent list', () => {
  const s = demoSnapshot();
  const main = s.sessions.slice(0, 3).map((x, i) => ({ ...x, updatedAt: 1000 + i }));
  const helpers = [
    helperOf(main[0], 'subagent', 1),
    helperOf(main[1], 'child', 2),
    // A Claude Code agent-team member whose lead was found is a subagent too.
    {
      ...helperOf(main[2], 'subagent', 3),
      relation: { kind: 'subagent' as const, parentNativeId: 'x', source: 't', team: 'crew' },
    },
  ];
  const fork = helperOf(main[2], 'fork', 4);
  const all = [...main, ...helpers, fork];
  const recent = paletteSessions(all, [], '', false, 'recent').map((x) => x.id);
  for (const h of helpers) assert.ok(!recent.includes(h.id), `${h.title} not listed before typing`);
  // A fork is a conversation of its own, not a helper.
  assert.equal(recent[0], fork.id);
  assert.equal(recent.length, main.length + 1);
  for (const h of helpers) assert.equal(quickSwitchLists(h, ''), false);
  assert.equal(quickSwitchLists(main[0], ''), true);
});

test('quick switch finds a subagent once the search matches it', () => {
  const s = demoSnapshot();
  const main = s.sessions.slice(0, 2);
  const helper = helperOf(main[0], 'subagent', 7);
  const found = paletteSessions([...main, helper], [], 'helper-subagent-7', false, 'recent');
  assert.deepEqual(
    found.map((x) => x.id),
    [helper.id],
  );
  assert.equal(quickSwitchLists(helper, 'helper'), true);
  // The big office's palette is unchanged by this rule.
  const office = paletteSessions([...main, helper], [], 'helper-subagent-7', false, 'office');
  assert.deepEqual(
    office.map((x) => x.id),
    [helper.id],
  );
});

const ko = messagesFor('ko');
const ids = (list: { id: string }[]) => list.map((c) => c.id);

test('the big office keeps its ⌘K commands, in order, from the shared list', () => {
  const office = paletteCommands(ko, 'office', {
    privacy: false,
    reducedMotion: false,
    settingsWindow: true,
    termManager: true,
  });
  assert.deepEqual(ids(office), [
    'guide',
    'office',
    'waiting',
    'archive',
    'sidebar',
    'memory',
    'outputs',
    'activity',
    'settings',
    'settings-window',
    'term-manager',
    'privacy',
    'motion',
    'refresh',
    'mini',
    'keys',
  ]);
  const plain = paletteCommands(ko, 'office', { privacy: true, reducedMotion: true });
  assert.ok(!ids(plain).includes('settings-window'));
  assert.ok(!ids(plain).includes('term-manager'));
  assert.equal(plain.find((c) => c.id === 'privacy')?.label, ko.palette.actions.showContent);
  assert.equal(plain.find((c) => c.id === 'motion')?.label, ko.palette.actions.motionOn);
});

test('the quick switch offers only commands that work from the dock', () => {
  const row = paletteCommands(ko, 'switch', {
    privacy: false,
    reducedMotion: false,
    termManager: true,
    dock: { mode: 'row', tiny: false },
  });
  assert.deepEqual(ids(row), [
    'main',
    'dock-pet',
    'dock-floor',
    'dock-tiny',
    'settings-window',
    'term-manager',
    'privacy',
    'motion',
  ]);
  for (const c of row) assert.ok(isSwitchCommand(c.id), `${c.id} is runnable by main`);
  assert.equal(row.find((c) => c.id === 'dock-tiny')?.label, ko.palette.actions.tinyOn);
  // The pet: no tiny (it keeps its size); tiny on: offered off; privacy hides the terminals.
  const pet = paletteCommands(ko, 'switch', {
    privacy: true,
    reducedMotion: false,
    termManager: true,
    dock: { mode: 'pet', tiny: true },
  });
  assert.ok(!ids(pet).includes('dock-pet') && !ids(pet).includes('dock-tiny'));
  assert.ok(!ids(pet).includes('term-manager'));
  const tiny = paletteCommands(ko, 'switch', {
    privacy: false,
    reducedMotion: false,
    dock: { mode: 'floor', tiny: true },
  });
  assert.equal(tiny.find((c) => c.id === 'dock-tiny')?.label, ko.palette.actions.tinyOff);
  assert.ok(!ids(tiny).includes('term-manager'));
  assert.equal(isSwitchCommand('guide'), false);
  assert.equal(isSwitchCommand('constructor'), false);
});

test('quick switch commands show for a search only; "설정" finds the settings window', () => {
  assert.equal(paletteListsCommands('switch', ''), false);
  assert.equal(paletteListsCommands('switch', '설정'), true);
  assert.equal(paletteListsCommands('office', ''), true);
  const list = paletteCommands(ko, 'switch', {
    privacy: false,
    reducedMotion: false,
    dock: { mode: 'pet', tiny: false },
  });
  const match = (q: string) => ids(list.filter((c) => paletteCommandMatches(c, paletteNorm(q))));
  assert.ok(match('설정').includes('settings-window'));
  assert.ok(match('바닥').includes('dock-floor'));
  assert.ok(match('큰 사무실').includes('main'));
  assert.ok(match('숨기기').includes('privacy'));
});

test('a colleague drawn by a working child run stays listed when it stands for a main run too', () => {
  const s = demoSnapshot();
  const main = { ...s.sessions[0], id: 'main-run' };
  const child = helperOf(main, 'child', 9);
  // officeResidents picks the busy child to draw the actor that groups both runs.
  const grouped: Session = {
    ...child,
    resident: {
      key: 'actor:a',
      name: 'a',
      sessionIds: [child.id, main.id],
      activeCount: 1,
      backgroundCount: 0,
    },
  };
  const lone = helperOf(s.sessions[1], 'subagent', 10);
  const helpers = quickSwitchHelpers([grouped, lone], [main, child, lone]);
  assert.deepEqual([...helpers], [lone.id]);
  const recent = paletteSessions([grouped, lone], [], '', false, 'recent', helpers);
  assert.deepEqual(
    recent.map((x) => x.id),
    [grouped.id],
  );
});

test('searching a dock look lists that look first', () => {
  const row = paletteCommands(ko, 'switch', {
    privacy: false,
    reducedMotion: false,
    dock: { mode: 'row', tiny: false },
  });
  const first = (q: string) => row.find((c) => paletteCommandMatches(c, paletteNorm(q)))?.id;
  assert.equal(first('바닥'), 'dock-floor');
  assert.equal(first('floor'), 'dock-floor');
  assert.equal(first('펫'), 'dock-pet');
  assert.equal(first('pet'), 'dock-pet');
  assert.equal(first('쪼꼬미'), 'dock-tiny');
  const en = paletteCommands(messagesFor('en'), 'switch', {
    privacy: false,
    reducedMotion: false,
    dock: { mode: 'row', tiny: false },
  });
  assert.equal(en.find((c) => paletteCommandMatches(c, 'floor'))?.id, 'dock-floor');
});

test('a hidden dock offers every look and no resize; toggles carry what they set', () => {
  const hidden = paletteCommands(ko, 'switch', {
    privacy: true,
    reducedMotion: false,
    dock: { mode: 'row', tiny: false, shown: false },
  });
  assert.deepEqual(
    ids(hidden).filter((id) => id.startsWith('dock-')),
    ['dock-pet', 'dock-row', 'dock-floor'],
  );
  assert.equal(hidden.find((c) => c.id === 'privacy')?.value, false);
  assert.equal(hidden.find((c) => c.id === 'motion')?.value, true);
  assert.equal(hidden.find((c) => c.id === 'main')?.value, undefined);
});
