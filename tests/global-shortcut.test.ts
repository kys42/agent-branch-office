import test from 'node:test';
import assert from 'node:assert/strict';
import { GlobalShortcut, syncShortcuts } from '../desktop/global-shortcut.js';
import type { ShortcutStatus } from '../src/shared/types.js';

/** The system's shortcuts: one holder a key, `taken` by other apps. */
function system(taken: string[] = []) {
  const held = new Map<string, () => void>();
  const asked: string[] = [];
  return {
    held,
    asked,
    taken: new Set(taken),
    register(keys: string, press: () => void) {
      asked.push(keys);
      if (held.has(keys) || this.taken.has(keys)) return false;
      held.set(keys, press);
      return true;
    },
    unregister: (keys: string) => void held.delete(keys),
  };
}
const shortcut = (keys: ReturnType<typeof system>, press = () => {}) => {
  const told: ShortcutStatus[] = [];
  return {
    told,
    it: new GlobalShortcut({ name: 'test', keys, press, changed: (s) => told.push(s) }),
  };
};
const on = (keys: string) => ({ enabled: true, keys });

test('held while wanted, moved with its keys, let go otherwise', () => {
  const sys = system();
  let pressed = 0;
  const { it, told } = shortcut(sys, () => pressed++);
  const sync = (keys: string, want: boolean) =>
    syncShortcuts([{ shortcut: it, setting: on(keys), want }]);
  sync('Alt+A', true);
  sync('Alt+A', true);
  assert.deepEqual([...sys.held.keys()], ['Alt+A']);
  assert.equal(sys.asked.length, 1, 'asked once, not on each snapshot');
  sys.held.get('Alt+A')!();
  assert.equal(pressed, 1);
  sync('Alt+B', true);
  assert.deepEqual([...sys.held.keys()], ['Alt+B']);
  sync('Alt+B', false);
  assert.equal(sys.held.size, 0);
  assert.equal(it.status().registered, false);
  assert.ok(told.length >= 3, 'each change is told');
  sync('Alt+B', true);
  it.release();
  assert.equal(sys.held.size, 0);
});

test('keys another app holds are told as failed, and tried again only when wanted anew', () => {
  const sys = system(['Alt+A']);
  const { it, told } = shortcut(sys);
  const sync = (want: boolean) => syncShortcuts([{ shortcut: it, setting: on('Alt+A'), want }]);
  sync(true);
  sync(true);
  assert.equal(sys.asked.length, 1);
  assert.deepEqual(told, [{ enabled: true, keys: 'Alt+A', registered: false, failed: true }]);
  sys.taken.clear();
  sync(false);
  sync(true);
  assert.deepEqual(it.status(), {
    enabled: true,
    keys: 'Alt+A',
    registered: true,
    failed: false,
  });
});

test('refused keys are asked for again on a retry, told only when that got them', () => {
  const sys = system(['Alt+A']);
  const { it, told } = shortcut(sys);
  const sync = (want: boolean) => syncShortcuts([{ shortcut: it, setting: on('Alt+A'), want }]);
  sync(true);
  it.retry();
  assert.equal(sys.asked.length, 2);
  assert.equal(it.status().failed, true);
  assert.equal(told.length, 1, 'refused again: nothing new');
  sys.taken.clear();
  it.retry();
  assert.deepEqual([...sys.held.keys()], ['Alt+A']);
  assert.deepEqual(told.at(-1), {
    enabled: true,
    keys: 'Alt+A',
    registered: true,
    failed: false,
  });
  // Held, or not wanted: a retry asks for nothing.
  it.retry();
  sync(false);
  it.retry();
  assert.equal(sys.asked.length, 3);
  assert.equal(sys.held.size, 0);
});

test('keys that pass from one shortcut to the other are free by the time they are asked for', () => {
  const sys = system();
  const one = shortcut(sys);
  const two = shortcut(sys);
  const sync = (a: string, b: string, wantB = true) =>
    syncShortcuts([
      { shortcut: one.it, setting: on(a), want: true },
      { shortcut: two.it, setting: on(b), want: wantB },
    ]);
  sync('Alt+A', 'Alt+B');
  // Both change at once, one onto the other's old keys.
  sync('Alt+B', 'Alt+A');
  assert.deepEqual([one.it.status().registered, two.it.status().registered], [true, true]);
  // The first takes the second's keys, which has to give way.
  sync('Alt+A', 'Alt+A', false);
  assert.deepEqual([...sys.held.keys()], ['Alt+A']);
  assert.equal(one.it.status().registered, true);
  assert.equal(two.it.status().failed, false);
});

test('a system that throws counts as refused', () => {
  const error = console.error;
  console.error = () => {};
  try {
    const it = new GlobalShortcut({
      name: 'test',
      keys: {
        register: () => {
          throw new Error('no');
        },
        unregister: () => {},
      },
      press: () => {},
    });
    syncShortcuts([{ shortcut: it, setting: on('Alt+A'), want: true }]);
    assert.equal(it.status().failed, true);
  } finally {
    console.error = error;
  }
});
