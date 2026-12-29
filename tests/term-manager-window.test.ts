import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FakeWindow } from './fake-electron.js';
import { mainAssigned, mainFunction, mainHandler } from './main-source.js';
import { m } from '../src/shared/i18n/index.js';
import type { Preferences, ShortcutStatus } from '../src/shared/types.js';

const { TermManagerWindow } = await import('../desktop/term-manager.js');

/** The terminal manager's window on screen, and what its page was sent since. */
async function manager(
  run: (it: InstanceType<typeof TermManagerWindow>, sent: () => [string, unknown][]) => void,
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-manager-'));
  FakeWindow.all = [];
  FakeWindow.key = null;
  const it = new TermManagerWindow({
    index: 'index.html',
    preload: 'preload.cjs',
    dir,
    secure: () => {},
  });
  try {
    it.show({ x: 700, y: 400, width: 60, height: 60 });
    const [window] = FakeWindow.all;
    window.loaded();
    window.sent.length = 0;
    run(it, () => window.sent.splice(0));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const prefs = (p: Partial<Preferences>) => p as Preferences;

test('it reads the preferences again when one its panels show changes, and only then', async () => {
  await manager((it, sent) => {
    let now: Partial<Preferences> = { builtinTerminal: true };
    const told = (change: Partial<Preferences>) => {
      now = { ...now, ...change };
      it.prefsChanged(prefs(now));
      return sent().map(([channel]) => channel);
    };
    const again = ['office:term-manager-prefs'];
    assert.deepEqual(told({}), again);
    assert.deepEqual(told({}), []);
    // ⚙
    assert.deepEqual(told({ builtinTerminalRowLine: 'detail' }), again);
    // The shortcut help (#577).
    assert.deepEqual(told({ quickSwitchKeys: 'Control+Alt+Space' }), again);
    assert.deepEqual(told({ quickSwitch: false }), again);
    assert.deepEqual(told({ nextTodoKeys: 'Control+Alt+J' }), again);
    assert.deepEqual(told({ nextTodoShortcut: false }), again);
    assert.deepEqual(
      told({ sessionBrief: { enabled: true } as Preferences['sessionBrief'] }),
      again,
    );
    // Nothing it shows.
    assert.deepEqual(told({ reducedMotion: true }), []);
  });
});

test('it hears whether a global shortcut is held', async () => {
  await manager((it, sent) => {
    const status: ShortcutStatus = {
      enabled: true,
      keys: 'Alt+K',
      registered: false,
      failed: true,
    };
    it.shortcutChanged('office:next-todo-status', status);
    assert.deepEqual(sent(), [['office:next-todo-status', status]]);
  });
});

test('main answers the manager, and no other window, whether a shortcut is held', async () => {
  const page = {};
  const uses = {
    fromManager: (e: { sender: unknown }) => e.sender === page,
    trusted: () => {
      throw new Error('untrusted');
    },
    shortcuts: {
      retry: () => {},
      quickSwitch: { status: () => 'quick' },
      nextTodo: { status: () => 'next' },
    },
    quickSwitch: {},
    fromSwitch: () => false,
    m,
  };
  const shortcutStatus = mainFunction('shortcutStatus', uses);
  for (const [channel, held] of [
    ['office:quick-switch', 'quick'],
    ['office:next-todo', 'next'],
  ]) {
    const ask = mainHandler(channel, { ...uses, shortcutStatus });
    const answer = async (sender: unknown, action: string) => ask({ sender }, action);
    assert.equal(await answer(page, 'status'), held);
    await assert.rejects(answer({}, 'status'), /untrusted/);
    // And nothing else of these channels.
    await assert.rejects(answer(page, 'open'), /untrusted/);
  }
});

test('main hands the manager every preferences it reads', () => {
  const read: unknown[] = [];
  mainAssigned('builtinPrefsChanged', {
    restorer: { prefsChanged: () => {} },
    offerSleepNotice: () => {},
    offerRestored: () => {},
    delivery: { latest: { preferences: 'as read' } },
    termManager: { prefsChanged: (p: unknown) => read.push(p) },
  })();
  assert.deepEqual(read, ['as read']);
});

test('main tells the manager when a shortcut is held or let go', () => {
  const told: unknown[][] = [];
  const tell = mainFunction('tellShortcut', {
    main: null,
    settingsWindow: null,
    termManager: { shortcutChanged: (...args: unknown[]) => told.push(args) },
  })('office:next-todo-status') as (status: string) => void;
  tell('status');
  assert.deepEqual(told, [['office:next-todo-status', 'status']]);
});
