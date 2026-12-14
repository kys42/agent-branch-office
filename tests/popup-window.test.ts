import test from 'node:test';
import assert from 'node:assert/strict';
import {
  floatLayer,
  popupFloats,
  popupLayerFloats,
  popupLayerStep,
  popupOpenPlan,
  popupOpener,
  popupPlacement,
  popupResizeToRemember,
  rectsOverlap,
  type PopupLayer,
  type PopupLayerEvent,
  popupWindowBounds,
  readWindowSize,
  termFollowsOpener,
} from '../src/shared/popup-window.js';
import { shellWindowBounds, SHELL_WINDOW_SIZE } from '../src/shared/shell-window.js';
import {
  parseReaderTarget,
  readerKey,
  rereadsOnReopen,
  READER_WINDOW_MIN,
  READER_WINDOW_SIZE,
  READER_WINDOW_SIZE_FILE,
  readerOpens,
} from '../src/shared/bookmark-window.js';

const area = { x: 0, y: 25, width: 1440, height: 875 };
const inside = (r: { x: number; y: number; width: number; height: number }) =>
  r.x >= area.x &&
  r.y >= area.y &&
  r.x + r.width <= area.x + area.width &&
  r.y + r.height <= area.y + area.height;

test('every popup kind opens beside its opener by the same rule', () => {
  const card = { x: 100, y: 200, width: 480, height: 600 };
  // The terminal's rule is the shared one at its own size.
  assert.deepEqual(shellWindowBounds(card, area), popupWindowBounds(card, area, SHELL_WINDOW_SIZE));
  // A reader opens to the right of the card, top-aligned, at its own size.
  const r = popupWindowBounds(card, area, READER_WINDOW_SIZE);
  assert.deepEqual(r, { x: 588, y: 200, ...READER_WINDOW_SIZE });
  // A big office filling the screen: inside its right edge, never off screen.
  const full = popupWindowBounds(area, area, READER_WINDOW_SIZE);
  assert.ok(inside(full));
  assert.ok(full.x + full.width <= area.x + area.width);
});

test('several popups of one kind step aside diagonally, each still on screen', () => {
  const card = { x: 100, y: 200, width: 480, height: 600 };
  const placed: { x: number; y: number; width: number; height: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const next = popupWindowBounds(card, area, READER_WINDOW_SIZE, placed);
    assert.ok(inside(next));
    for (const o of placed)
      assert.ok(Math.abs(o.x - next.x) >= 24 || Math.abs(o.y - next.y) >= 24, 'not on top');
    placed.push(next);
  }
});

test('a remembered size is read per kind, against that kind’s minimum', () => {
  assert.deepEqual(readWindowSize({ width: 500.4, height: 400.6 }, READER_WINDOW_MIN), {
    width: 500,
    height: 401,
  });
  assert.equal(readWindowSize({ width: 300, height: 400 }, READER_WINDOW_MIN), null);
  assert.equal(readWindowSize({ width: 500, height: 5000 }, READER_WINDOW_MIN), null);
  assert.equal(readWindowSize('x', READER_WINDOW_MIN), null);
  // Readers keep their own file, apart from the terminal's.
  assert.notEqual(READER_WINDOW_SIZE_FILE, 'shell-window-size.json');
});

test('a popup floats only beside a floating window that is not the big office', () => {
  assert.equal(popupFloats({ main: false, alwaysOnTop: true }), true);
  assert.equal(popupFloats({ main: false, alwaysOnTop: false }), false);
  assert.equal(popupFloats({ main: true, alwaysOnTop: true }), false);
});

test('a floating window sits at the preview level on every Space; an ordinary one does not', () => {
  assert.deepEqual(floatLayer(true), {
    alwaysOnTop: true,
    level: 'pop-up-menu',
    allSpaces: true,
  });
  assert.deepEqual(floatLayer(false), {
    alwaysOnTop: false,
    level: 'pop-up-menu',
    allSpaces: false,
  });
});

test('a popup asked again keeps its own on-top choice unless a floating window asks', () => {
  // `own`: the person's header toggle; `opener`: a floating window opened or asked for it since.
  // Set on top by the person: asked again from the big office, it stays on top.
  assert.equal(popupLayerFloats({ own: true, opener: false }, true), true);
  // Set back to an ordinary window: a floating card asking again floats it (not hidden behind).
  assert.equal(popupLayerFloats({ own: false, opener: true }, true), true);
  assert.equal(popupLayerFloats({ own: false, opener: false }, true), false);
  assert.equal(popupLayerFloats({ own: true, opener: true }, true), true);
});

test('terminal windows are ordinary by default: they never float for their opener (#523)', () => {
  for (const prefs of [undefined, null, {}, { builtinTerminalOnTop: false }])
    assert.equal(termFollowsOpener(prefs), false);
  const follow = termFollowsOpener({});
  // Opened from a floating popup card or mini window: still an ordinary window.
  assert.equal(popupLayerFloats({ own: false, opener: true }, follow), false);
  assert.equal(popupLayerFloats({ own: false, opener: false }, follow), false);
  // The window's own on-top toggle still keeps it on top.
  assert.equal(popupLayerFloats({ own: true, opener: false }, follow), true);
});

/** Runs `events` on a new popup's layer: [event, does its kind follow its opener now]. */
function layers(events: [PopupLayerEvent, boolean][]) {
  const out: boolean[] = [];
  let layer: PopupLayer | null = null;
  for (const [event, follow] of events) {
    layer = popupLayerStep(layer, event, follow);
    out.push(layer.float);
  }
  return out;
}

test('a popup layer: open, header off, asked again from a floating card, setting off then on', () => {
  // Every kind but the terminal's: always follows its opener (the old popupReopenFloats rules).
  assert.deepEqual(
    layers([
      [{ type: 'open', opener: true }, true], // from a floating card: floats
      [{ type: 'toggle', on: false }, true], // set back to an ordinary window by the person
      [{ type: 'reopen', opener: false }, true], // asked again from the big office: stays so
      [{ type: 'reopen', opener: true }, true], // a floating card asks again: floats (not hidden)
    ]),
    [true, false, false, true],
  );
  // The terminal's windows with 'Keep terminal windows above other windows' (#523).
  assert.deepEqual(
    layers([
      [{ type: 'open', opener: true }, true], // setting on, from a floating card: floats
      [{ type: 'toggle', on: false }, true], // header off
      [{ type: 'reopen', opener: true }, true], // a floating card asks again: floats
      [{ type: 'relayer' }, false], // setting turned off: the float its opener gave goes
      [{ type: 'reopen', opener: true }, false], // reused from a floating card: stays ordinary
      [{ type: 'relayer' }, true], // setting on again: floats again, as its opener asked
    ]),
    [true, false, true, false, false, true],
  );
  // The person's own on-top choice outlives the setting either way.
  assert.deepEqual(
    layers([
      [{ type: 'open', opener: false }, false],
      [{ type: 'toggle', on: true }, false],
      [{ type: 'relayer' }, true],
      [{ type: 'relayer' }, false],
      [{ type: 'reopen', opener: false }, false],
    ]),
    [false, true, true, true, true],
  );
  // Set on top by the person while its opener floated, then off: the opener's float is gone too.
  assert.deepEqual(
    layers([
      [{ type: 'open', opener: true }, true],
      [{ type: 'toggle', on: true }, true],
      [{ type: 'toggle', on: false }, true],
      [{ type: 'relayer' }, true],
    ]),
    [true, true, false, false],
  );
});

test('an ordinary window opened from a floating card is kept clear of it (#523)', () => {
  const screen = { x: 0, y: 25, width: 1440, height: 875 };
  const manager = { width: 960, height: 600 };
  const min = { width: 560, height: 320 };
  // A preview card in the middle: no side has room even for the minimum, no other display.
  const middle = { x: 480, y: 80, width: 480, height: 760 };
  const stuck = popupPlacement(middle, screen, manager, { min, avoid: true });
  assert.equal(stuck.covered, true);
  // Not asked to avoid it (the window floats too): the usual spot, overlapping as before.
  const usual = popupPlacement(middle, screen, manager, { min });
  assert.equal(usual.covered, false);
  assert.equal(rectsOverlap(usual.bounds, middle), true);
  assert.deepEqual(stuck.bounds, usual.bounds);
  // Another display: opened there, clear of the card.
  const second = { x: 1440, y: 0, width: 1920, height: 1055 };
  const moved = popupPlacement(middle, screen, manager, { min, avoid: true, others: [second] });
  assert.equal(moved.covered, false);
  assert.equal(rectsOverlap(moved.bounds, middle), false);
  assert.ok(
    moved.bounds.x >= second.x && moved.bounds.x + moved.bounds.width <= second.x + second.width,
  );
  // A card to the left: no room for the full size beside it, so it opens narrower on its right.
  const left = { x: 100, y: 80, width: 480, height: 760 };
  const beside = popupPlacement(left, screen, manager, { min, avoid: true });
  assert.equal(beside.covered, false);
  assert.equal(rectsOverlap(beside.bounds, left), false);
  assert.equal(beside.bounds.x, left.x + left.width + 8);
  assert.equal(beside.bounds.x + beside.bounds.width <= screen.x + screen.width, true);
  assert.ok(beside.bounds.width >= min.width && beside.bounds.width < manager.width);
  assert.equal(beside.bounds.height, manager.height);
  // On the right: narrower on its left, flush against it.
  const rightCard = { x: 860, y: 80, width: 480, height: 760 };
  const onLeft = popupPlacement(rightCard, screen, manager, { min, avoid: true });
  assert.equal(rectsOverlap(onLeft.bounds, rightCard), false);
  assert.equal(onLeft.bounds.x + onLeft.bounds.width, rightCard.x - 8);
  // Room beside it already: the usual spot, full size.
  const small = { x: 100, y: 80, width: 320, height: 400 };
  const plain = popupPlacement(small, screen, manager, { min, avoid: true });
  assert.deepEqual(plain.bounds, popupPlacement(small, screen, manager, { min }).bounds);
  assert.equal(plain.bounds.width, manager.width);
  // Stepped aside from the same kind's windows, still clear of the card.
  const again = popupPlacement(left, screen, manager, {
    min,
    avoid: true,
    occupied: [beside.bounds],
  });
  assert.equal(rectsOverlap(again.bounds, left), false);
  assert.notDeepEqual(again.bounds, beside.bounds);
});

test('with the setting on, terminal windows float only when their opener floats (#523)', () => {
  const follow = termFollowsOpener({ builtinTerminalOnTop: true });
  assert.equal(follow, true);
  // From a floating popup card / mini window (`popupFloats`): floats.
  assert.equal(
    popupLayerFloats(
      { own: false, opener: popupFloats({ main: false, alwaysOnTop: true }) },
      follow,
    ),
    true,
  );
  // From the big office or an ordinary window: an ordinary window.
  assert.equal(
    popupLayerFloats(
      { own: false, opener: popupFloats({ main: true, alwaysOnTop: true }) },
      follow,
    ),
    false,
  );
  assert.equal(
    popupLayerFloats(
      { own: false, opener: popupFloats({ main: false, alwaysOnTop: false }) },
      follow,
    ),
    false,
  );
});

test('opening by key brings the open one forward, else makes one (closing the oldest at max)', () => {
  const open = [{ key: 'a' }, { key: 'b' }];
  assert.deepEqual(popupOpenPlan(open, 'b', 3), { focus: open[1] });
  assert.deepEqual(popupOpenPlan(open, 'c', 3), { create: true });
  assert.deepEqual(popupOpenPlan(open, 'c', 2), { create: true, evict: open[0] });
  assert.deepEqual(popupOpenPlan([], 'a', 1), { create: true });
});

test('a reader window is asked for by bookmark id only', () => {
  assert.deepEqual(parseReaderTarget({ id: 'b-1' }), { id: 'b-1' });
  // Anything else given along (e.g. the text) is not taken.
  assert.deepEqual(parseReaderTarget({ id: 'b-1', text: 'secret' }), { id: 'b-1' });
  for (const bad of [null, [], 'b-1', {}, { id: '' }, { id: 5 }, { id: 'x'.repeat(101) }])
    assert.throws(() => parseReaderTarget(bad));
  // An output's reader (#350): its kind is kept, never a path; its window key is its own.
  assert.deepEqual(parseReaderTarget({ id: 'o-1', kind: 'output', path: '/etc/passwd' }), {
    id: 'o-1',
    kind: 'output',
  });
  assert.deepEqual(parseReaderTarget({ id: 'b-1', kind: 'bookmark' }), { id: 'b-1' });
  assert.throws(() => parseReaderTarget({ id: 'o-1', kind: 'file' }));
  assert.equal(readerKey({ id: 'x', kind: 'output' }), 'output:x');
  assert.equal(readerKey({ id: 'x' }), 'x');
  // Previewing an open output again reads its file again; a first opening reads anyway.
  assert.equal(rereadsOnReopen('reopened', { id: 'x', kind: 'output' }), true);
  assert.equal(rereadsOnReopen('opened', { id: 'x', kind: 'output' }), false);
  assert.equal(rereadsOnReopen('reopened', { id: 'x' }), false);
});

test('the desktop app reads a bookmark in a window; the web preview and the demo in the page', () => {
  assert.equal(readerOpens({ windows: true, demo: false }), 'window');
  assert.equal(readerOpens({ windows: true, demo: true }), 'modal');
  assert.equal(readerOpens({ windows: false, demo: false }), 'modal');
});

test('the opener is the window that asked, and only a foreground request puts it away (#523)', () => {
  const card = { name: 'card the person clicked' };
  const office = { name: 'big office' };
  // Read before the session lookup: the card that asked, not one the focus moved to meanwhile.
  const asked = popupOpener<{ name: string }>(card, office, false);
  assert.equal(asked.from, card);
  assert.equal(asked.putAway, card);
  // An inactive request (a view put back after a daemon handover): placed, but puts nothing away.
  const quiet = popupOpener<{ name: string }>(card, office, true);
  assert.equal(quiet.from, card);
  assert.equal(quiet.putAway, null);
  // Nothing in front: beside the big office, and nothing to put away.
  const none = popupOpener<{ name: string }>(null, office, false);
  assert.equal(none.from, office);
  assert.equal(none.putAway, null);
});

test("a size the app gave a window is never remembered for later ones; the person's is (#523)", () => {
  // Narrowed beside a card (the app records it as placed first): its resize saves nothing.
  const narrowed = { width: 852, height: 600 };
  assert.equal(popupResizeToRemember(narrowed, narrowed), null);
  // The person drags it wider: remembered.
  assert.deepEqual(popupResizeToRemember(narrowed, { width: 1000, height: 600 }), {
    width: 1000,
    height: 600,
  });
  assert.deepEqual(popupResizeToRemember(narrowed, { width: 852, height: 640 }), {
    width: 852,
    height: 640,
  });
});
