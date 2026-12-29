import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FakeWindow } from './fake-electron.js';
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

// main.ts itself runs only in Electron: that it lets the manager ask, and tells it, is read there.
test('main answers the manager’s question about the shortcuts, and tells it of a change', () => {
  const main = fs.readFileSync('desktop/main.ts', 'utf8').replace(/\s+/g, ' ');
  const body = (start: string, end: string) => {
    const from = main.indexOf(start);
    assert.ok(from >= 0, start);
    return main.slice(from, main.indexOf(end, from));
  };
  assert.match(body('const shortcutStatus = (', '};'), /if \(!fromManager\(e\)\) trusted\(e\);/);
  const asks = (channel: string, which: string) => {
    const handler = body(`ipcMain.handle('${channel}'`, "ipcMain.handle('office:c");
    const at = handler.indexOf(`if (action === 'status') return shortcutStatus(e, '${which}')`);
    assert.ok(at > 0, channel);
    // Before anything that refuses the manager.
    assert.doesNotMatch(handler.slice(0, at), /\btrusted\(e\)/, channel);
  };
  asks('office:quick-switch', 'quickSwitch');
  asks('office:next-todo', 'nextTodo');
  assert.match(
    body('const tellShortcut =', '};'),
    /termManager\?\.shortcutChanged\(channel, status\)/,
  );
  assert.match(main, /termManager\.prefsChanged\(delivery\.latest\?\.preferences\)/);
});
