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
