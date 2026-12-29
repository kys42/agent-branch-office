import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow, WebContents } from 'electron';
import { FakeWindow } from './fake-electron.js';
import { takesKept } from '../src/shared/notify-reply.js';
import type { CardTarget, CardWindowState } from '../src/shared/types.js';

const { CardWindows } = await import('../desktop/card-windows.js');

const desk = { x: 700, y: 900, width: 60, height: 60 };
/** Longer than a preview waits before it goes once left. */
const LEFT_MS = 1000;

async function cards(run: (c: ReturnType<typeof setup>) => void) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-cards-'));
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  FakeWindow.all = [];
  FakeWindow.key = null;
  const c = setup(dir);
  try {
    run(c);
  } finally {
    mock.timers.reset();
    // Pinned cards are written as the test goes.
    await c.it.flushed();
    await rm(dir, { recursive: true, force: true });
  }
}
function setup(dir: string) {
  let companion = false;
  const it = new CardWindows({
    index: 'index.html',
    preload: 'preload.cjs',
    dir,
    secure: () => {},
    watch: () => {},
    companion: () => companion,
  });
  const sender = (w: FakeWindow) => w.webContents as unknown as WebContents;
  /** The page's own window as it last heard whom it shows. */
  const showing = (w: FakeWindow) =>
    (w.sent.findLast(([channel]) => channel === 'office:card')?.[1] as CardTarget | null)?.id ??
    null;
  /** Whether the page last heard that the person left it behind. */
  const away = (w: FakeWindow) =>
    (w.sent.findLast(([channel]) => channel === 'office:card-state')?.[1] as CardWindowState)?.away;
  return {
    it,
    sender,
    showing,
    away,
    /** Opens as the quick switch, the shortcut and a notification do; its window. */
    reveal(id: string) {
      it.reveal({ id, compose: true }, desk);
      return settle();
    },
    /** Opens as a press on a desk does. */
    press(id: string) {
      it.open({ id }, desk);
      return settle();
    },
    type: (w: FakeWindow, on = true) => it.unsaved(sender(w), on),
    wait: () => mock.timers.tick(LEFT_MS),
    companion: (on: boolean) => (companion = on),
  };
  function settle() {
    for (const w of FakeWindow.getAllWindows()) if (w.loading) w.loaded();
    mock.timers.tick(LEFT_MS);
    return FakeWindow.key!;
  }
}

test('the preview turns to the next colleague while nothing typed in it is lost', async () => {
  await cards(({ reveal, showing, type }) => {
    const card = reveal('a');
    assert.equal(reveal('b'), card);
    // Typed and saved, or typed back.
    type(card);
    type(card, false);
    assert.equal(reveal('c'), card);
    assert.equal(showing(card), 'c');
    assert.equal(FakeWindow.getAllWindows().length, 1);
  });
});

for (const [how, open] of [
  ['the shortcut, the quick switch or a notification', 'reveal'],
  ['a desk', 'press'],
] as const)
  test(`with unsaved words it stays, and the next colleague opens beside it: by ${how}`, async () => {
    await cards((c) => {
      const written = c[open]('a');
      const at = written.getBounds();
      c.type(written);
      const next = c[open]('b');
      assert.notEqual(next, written);
      assert.equal(written.isVisible(), true);
      assert.equal(c.showing(written), 'a');
      assert.deepEqual(written.getBounds(), at);
      // Other windows may cover it, as a pinned card; the new one steps aside of it.
      assert.equal(written.floats, false);
      assert.equal(next.floats, true);
      assert.notDeepEqual(next.getBounds(), at);
      // The one after goes to the new preview; the words are still there.
      assert.equal(c[open]('c'), next);
      assert.equal(c.showing(next), 'c');
      assert.equal(c.showing(written), 'a');
      // Asked for itself, it comes forward: neither opened twice nor toggled away.
      assert.equal(c[open]('a'), written);
      assert.equal(written.isVisible(), true);
      assert.equal(FakeWindow.getAllWindows().filter((w) => c.showing(w) === 'a').length, 1);
    });
  });

test('left in place it still takes a reply kept for its colleague (#575), nothing else does', async () => {
  await cards(({ it, reveal, type }) => {
    const written = reveal('a');
    type(written);
    const next = reveal('b');
    // As desktop/main.ts asks: the cards, then the big office, which has the same colleague open.
    const main = { window: 1, card: 'a', focused: false };
    const open = [...it.openCards(), main];
    const takes = (window: number, card: string) => takesKept(open, window, card);
    assert.equal(takes(written.webContents.id, 'a'), true);
    assert.equal(takes(next.webContents.id, 'a'), false);
    assert.equal(takes(main.window, 'a'), false);
    assert.equal(takes(next.webContents.id, 'b'), true);
    assert.equal(takes(written.webContents.id, 'b'), false);
  });
});

test('left behind it is not looked at, for notifications and its page, until gone back to', async () => {
  await cards(({ it, sender, reveal, type, wait, away }) => {
    const written = reveal('a');
    type(written);
    assert.deepEqual([it.shown(), away(written)], [['a'], false]);
    // For another app.
    written.leave();
    wait();
    assert.deepEqual([it.shown(), away(written)], [[], true]);
    written.focus();
    assert.deepEqual([it.shown(), away(written)], [['a'], false]);
    // For the next colleague.
    const next = reveal('b');
    assert.deepEqual([it.shown(), away(written), away(next)], [['b'], true, false]);
    // Opened again from anywhere, and left at once.
    assert.equal(reveal('a'), written);
    assert.equal(away(written), false);
    written.leave();
    assert.deepEqual([it.shown().includes('a'), away(written)], [false, true]);
    // Pinned by the person, it counts wherever they are, as any pinned card.
    void it.action(sender(written), 'pin-on');
    assert.deepEqual([it.shown().includes('a'), away(written)], [true, false]);
  });
});

test('the card once left behind counts again for the next colleague it shows', async () => {
  await cards(({ it, reveal, type, wait, away }) => {
    const card = reveal('a');
    type(card);
    card.leave();
    wait();
    assert.equal(away(card), true);
    type(card, false);
    wait();
    assert.equal(card.isVisible(), false);
    assert.equal(reveal('b'), card);
    assert.deepEqual([it.shown(), away(card)], [['b'], false]);
  });
});

test('left for another app it stays with its words, and goes once they are saved', async () => {
  await cards(({ reveal, type, wait, showing }) => {
    const card = reveal('a');
    type(card);
    card.leave();
    wait();
    assert.equal(card.isVisible(), true);
    assert.equal(showing(card), 'a');
    // Saved while the person is back in it: it goes when they leave, as any preview.
    card.focus();
    type(card, false);
    wait();
    assert.equal(card.isVisible(), true);
    card.leave();
    wait();
    assert.equal(card.isVisible(), false);
    // Kept for the next colleague, floating again.
    assert.equal(reveal('b'), card);
    assert.equal(card.floats, true);
  });
});

test('the card left behind goes for good once its words are saved', async () => {
  await cards(({ reveal, type, wait }) => {
    const written = reveal('a');
    type(written);
    const next = reveal('b');
    // Its answer sent from elsewhere: nothing typed is left, and nobody is in it.
    type(written, false);
    wait();
    assert.equal(written.isDestroyed(), true);
    assert.equal(next.isVisible(), true);
  });
});

test('a page that starts over holds nothing any more', async () => {
  await cards(({ reveal, type }) => {
    for (const gone of ['did-navigate', 'render-process-gone']) {
      const card = reveal('a');
      type(card);
      card.webContents.emit(gone);
      assert.equal(reveal('b'), card, gone);
    }
  });
});

test('a terminal jump and another card turned into the preview leave the words alone', async () => {
  await cards(({ it, sender, reveal, type, showing }) => {
    const pinned = reveal('a');
    void it.action(sender(pinned), 'pin-on');
    const written = reveal('b');
    type(written);
    it.afterJump(sender(written));
    assert.equal(written.isVisible(), true);
    void it.action(sender(pinned), 'pin-off');
    assert.equal(written.isDestroyed(), false);
    assert.equal(showing(written), 'b');
    // The person closing it is the person's word.
    void it.action(sender(written), 'close');
    assert.equal(written.isVisible(), false);
  });
});

test('nothing else that puts the preview away takes unsaved words with it', async () => {
  await cards(({ it, sender, reveal, type, showing }) => {
    const kept = reveal('a');
    void it.action(sender(kept), 'pin-on');
    const written = reveal('b');
    // The big office brought in front of the card (`putAwayFor`).
    type(written);
    it.putAwayFor(written as unknown as BrowserWindow);
    assert.equal(written.isVisible(), true);
    // A pinned card going to the same colleague: that one comes forward, no second card of it.
    kept.focus();
    void it.action(sender(kept), 'select', { id: 'b' });
    assert.equal(written.isFocused(), true);
    assert.deepEqual([showing(kept), showing(written)], ['a', 'b']);
    // So pinning it meets no other card.
    void it.action(sender(written), 'pin-on');
    assert.equal(written.isVisible(), true);
    assert.equal(showing(written), 'b');
  });
});

test('pinning a card never takes its unsaved words away, whatever else shows its colleague', async () => {
  await cards(({ it, sender, reveal, type, showing }) => {
    const written = reveal('a');
    type(written);
    // On its way to a window of its own, which is that colleague's pinned card already.
    void it.action(sender(written), 'pin-window');
    void it.action(sender(written), 'pin-on');
    assert.equal(written.isVisible(), true);
    assert.equal(showing(written), 'a');
  });
});

test('a card back from its own window leaves the preview with unsaved words', async () => {
  await cards(({ it, sender, reveal, type, wait, showing }) => {
    const first = reveal('a');
    void it.action(sender(first), 'pin-window');
    const own = FakeWindow.getAllWindows().find((w) => w !== first)!;
    own.loaded();
    const written = reveal('b');
    type(written);
    void it.action(sender(own), 'pin-off');
    FakeWindow.getAllWindows()
      .find((w) => w.loading)!
      .loaded();
    wait();
    assert.equal(written.isVisible(), true);
    assert.equal(showing(written), 'b');
  });
});

test('left while the quick switch is open, saved words let the card go when that closes', async () => {
  await cards(({ it, reveal, type, wait, companion }) => {
    const written = reveal('a');
    type(written);
    reveal('b');
    written.focus();
    type(written, false);
    companion(true);
    written.leave();
    wait();
    assert.equal(written.isVisible(), true);
    companion(false);
    it.recheck();
    wait();
    assert.equal(written.isDestroyed(), true);
  });
});
