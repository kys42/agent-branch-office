import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { AppShortcuts } from '../desktop/app-shortcuts.js';
import { demoSnapshot } from '../src/lib/demo.js';
import { NEXT_TODO_DEFAULT, QUICK_SWITCH_DEFAULT } from '../src/shared/quick-switch.js';
import type { Preferences } from '../src/shared/types.js';

/** The app's shortcuts over a stand-in for the system's, `taken` being other apps' keys. */
function setup({
  quiet = false,
  testRun = false,
  prefs = {} as Partial<Preferences> | null,
  dockShown = true,
  taken = [] as string[],
} = {}) {
  const held = new Map<string, () => void>();
  const others = new Set(taken);
  const pressed: string[] = [];
  const told: string[] = [];
  const now = {
    prefs: prefs ? ({ ...demoSnapshot().preferences, ...prefs } as Preferences) : undefined,
    dockShown,
  };
  const use = (name: string) => ({
    press: () => void pressed.push(name),
    changed: (s: { registered: boolean }) => void told.push(`${name} ${s.registered}`),
  });
  const app = new EventEmitter();
  const it = new AppShortcuts({
    app,
    keys: {
      register: (keys, press) => {
        if (held.has(keys) || others.has(keys)) return false;
        held.set(keys, press);
        return true;
      },
      unregister: (keys) => void held.delete(keys),
    },
    mac: true,
    quiet,
    testRun,
    now: () => now,
    quickSwitch: use('switch'),
    nextTodo: use('next'),
  });
  it.sync();
  return { it, app, now, held, others, pressed, told, keys: () => [...held.keys()].sort() };
}
const BOTH = [QUICK_SWITCH_DEFAULT, NEXT_TODO_DEFAULT].sort();

test('both are held with the dock on screen; without it only the next to-do', () => {
  const { it, now, held, pressed, keys } = setup();
  assert.deepEqual(keys(), BOTH);
  held.get(QUICK_SWITCH_DEFAULT)!();
  held.get(NEXT_TODO_DEFAULT)!();
  assert.deepEqual(pressed, ['switch', 'next']);
  now.dockShown = false;
  it.sync();
  assert.deepEqual(keys(), [NEXT_TODO_DEFAULT]);
  it.release();
  assert.deepEqual(keys(), []);
});

test('a quiet run holds none; another test run not the next to-do, which needs no dock', () => {
  assert.deepEqual(setup({ quiet: true }).keys(), []);
  assert.deepEqual(setup({ quiet: true, testRun: true }).keys(), []);
  assert.deepEqual(setup({ testRun: true }).keys(), [QUICK_SWITCH_DEFAULT]);
});

test('the next to-do waits for the settings: one turned off is never held for a moment', () => {
  const { it, now, keys } = setup({ prefs: null, dockShown: false });
  assert.deepEqual(keys(), []);
  const read = { ...demoSnapshot().preferences, nextTodoShortcut: false };
  it.sync(read);
  assert.deepEqual(keys(), []);
  now.prefs = { ...read, nextTodoShortcut: true };
  it.sync();
  assert.deepEqual(keys(), [NEXT_TODO_DEFAULT]);
});

test('the quick switch waits for them too: a pinned dock is on screen before they are read', () => {
  const { it, now, keys } = setup({ prefs: null });
  assert.deepEqual(keys(), []);
  const read = { ...demoSnapshot().preferences, nextTodoShortcut: false };
  it.sync({ ...read, quickSwitch: false });
  assert.deepEqual(keys(), []);
  now.prefs = { ...read, quickSwitchKeys: 'Alt+Command+J' };
  it.sync();
  assert.deepEqual(keys(), ['Alt+Command+J']);
});

test('none is held while a settings page records, and all come back', () => {
  const { it, keys } = setup();
  const page = new EventEmitter();
  it.recording.set(page, true);
  assert.deepEqual(keys(), []);
  // A snapshot meanwhile takes nothing back.
  it.sync();
  assert.deepEqual(keys(), []);
  page.emit('render-process-gone');
  assert.deepEqual(keys(), BOTH);
});

test('with the same keys the quick switch has them, and gives them up when turned off', () => {
  const { it, now, held, pressed, keys } = setup({ prefs: { quickSwitchKeys: NEXT_TODO_DEFAULT } });
  assert.deepEqual(keys(), [NEXT_TODO_DEFAULT]);
  held.get(NEXT_TODO_DEFAULT)!();
  now.prefs = { ...now.prefs!, quickSwitch: false };
  it.sync();
  held.get(NEXT_TODO_DEFAULT)!();
  assert.deepEqual(pressed, ['switch', 'next']);
});

test('keys another app had are taken once the person comes to the app or its settings', () => {
  for (const comes of [
    ({ it }: ReturnType<typeof setup>) => it.retry(),
    ({ app }: ReturnType<typeof setup>) => app.emit('browser-window-focus'),
    ({ app }: ReturnType<typeof setup>) => app.emit('did-become-active'),
  ]) {
    const all = setup({ taken: BOTH });
    const { it, others, told, keys } = all;
    assert.deepEqual(told, ['switch false', 'next false']);
    others.clear();
    // Not on each snapshot.
    it.sync();
    assert.deepEqual(keys(), []);
    comes(all);
    assert.deepEqual(keys(), BOTH);
    assert.deepEqual(told.slice(2), ['switch true', 'next true']);
  }
});
