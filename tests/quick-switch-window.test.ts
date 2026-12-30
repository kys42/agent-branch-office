import test from 'node:test';
import assert from 'node:assert/strict';
import type { BrowserWindow } from 'electron';
import { FakeWindow } from './fake-electron.js';
import type { QuickSwitchContext } from '../src/shared/types.js';

const { QuickSwitchWindow } = await import('../desktop/quick-switch.js');

test('the window has the latest office before it is told to open, each time', () => {
  const did: string[] = [];
  const it = new QuickSwitchWindow({
    index: 'index.html',
    preload: 'preload.cjs',
    secure: () => {},
    watch: () => {},
    // The page keeps the row it highlights as it opens: from the office it has by then.
    handOffice: (w: BrowserWindow) => w.webContents.send('office'),
    choose: () => {},
    command: async () => {},
    context: () => ({}) as QuickSwitchContext,
    dismissed: () => {},
  });
  it.open();
  const [w] = FakeWindow.getAllWindows();
  w.webContents.send = (channel) => void did.push(channel);
  w.loaded();
  assert.deepEqual(did.splice(0), ['office', 'office:quick-switch']);
  assert.equal(w.isFocused(), true);
  it.close();
  assert.equal(w.isVisible(), false);
  it.open();
  assert.deepEqual(did, ['office', 'office:quick-switch']);
  it.dispose();
});

test('a choice says which window the person asked from, though the switch took the keys', () => {
  const from: unknown[] = [];
  const it = new QuickSwitchWindow({
    index: 'index.html',
    preload: 'preload.cjs',
    secure: () => {},
    watch: () => {},
    handOffice: () => {},
    choose: (_id, _ask, window) => void from.push(window),
    command: async () => {},
    context: () => ({}) as QuickSwitchContext,
    dismissed: () => {},
  });
  const office = new FakeWindow({ x: 0, y: 0, width: 800, height: 600 });
  office.show();
  // The next to-do: straight from the big office, no switch window.
  it.select('a');
  assert.equal(from.pop(), office);
  it.open();
  FakeWindow.getAllWindows().at(-1)!.loaded();
  assert.notEqual(FakeWindow.key, office);
  // Asked again while it is up (nobody waiting): still from the office.
  it.open({ nobody: true });
  it.select('b');
  assert.equal(from.pop(), office);
  it.close();
  // Later, from another app: the office asked before no longer counts.
  FakeWindow.key?.leave();
  it.select('c');
  assert.equal(from.pop(), null);
  it.open();
  it.select('d');
  assert.equal(from.pop(), null);
  it.dispose();
  office.destroy();
});
