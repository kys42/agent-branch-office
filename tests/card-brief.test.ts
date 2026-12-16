import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIEF_WIDTH,
  cardBriefAround,
  cardBriefAside,
  cardBriefChat,
  cardBriefFit,
  cardBriefMinWidth,
  cardBriefOpen,
  cardBriefPlaceable,
  cardBriefResize,
  clampBriefWidth,
  readCardBrief,
} from '../src/shared/card-brief.js';
import { readPinnedCards } from '../src/shared/card-windows.js';
import { CardSizeMemory } from '../desktop/card-size.js';
import { CARD_MIN, cardBounds, CARD_SIZE } from '../src/shared/dock-geometry.js';
import { popupBounds } from '../src/shared/card-windows.js';

const area = { x: 0, y: 25, width: 1440, height: 875 };
const chat = { x: 600, y: 200, width: 420, height: 640 };

test('the brief grows the card window to the left, the card staying where it is', () => {
  const { bounds, brief } = cardBriefOpen(chat, area, 300);
  assert.deepEqual(brief, { side: 'left', width: 300 });
  assert.deepEqual(bounds, { x: 300, y: 200, width: 720, height: 640 });
  // Closing gives back exactly the card.
  assert.deepEqual(cardBriefChat(bounds, brief), chat);
});

test('no room on the left: it grows to the right instead', () => {
  const nearLeft = { ...chat, x: 120 };
  const { bounds, brief } = cardBriefOpen(nearLeft, area, 300);
  assert.equal(brief.side, 'right');
  assert.deepEqual(bounds, { x: 120, y: 200, width: 720, height: 640 });
  assert.deepEqual(cardBriefChat(bounds, brief), nearLeft);
});

test('exactly enough room on the left still opens there', () => {
  const { brief } = cardBriefOpen({ ...chat, x: 300 }, area, 300);
  assert.equal(brief.side, 'left');
});

test('work areas that do not start at 0 (a second display, the menu bar) are respected', () => {
  const second = { x: 1440, y: 0, width: 1920, height: 1050 };
  const card = { x: 1500, y: 100, width: 420, height: 600 };
  // 60px from the display's left edge: the left would cross onto the other display.
  assert.equal(cardBriefOpen(card, second, 300).brief.side, 'right');
  const left = { x: -1920, y: 0, width: 1920, height: 1080 };
  assert.equal(
    cardBriefOpen({ x: -400, y: 10, width: 380, height: 600 }, left, 300).brief.side,
    'left',
  );
});

test('no room on either side: it lies over the card, the window unchanged', () => {
  const narrow = { x: 0, y: 25, width: 800, height: 875 };
  const card = { x: 200, y: 100, width: 420, height: 600 };
  const { bounds, brief } = cardBriefOpen(card, narrow, 300);
  assert.deepEqual(brief, { side: 'over', width: 300 });
  assert.deepEqual(bounds, card);
  assert.deepEqual(cardBriefChat(bounds, brief), card);
  assert.equal(cardBriefAside(brief), 0);
  assert.equal(cardBriefMinWidth(brief), CARD_MIN.width);
});

test('a card opened above the dock keeps its top and bottom: the brief never covers the dock', () => {
  const dock = { x: 500, y: 760, width: 400, height: 140 };
  const card = popupBounds(dock, area, CARD_SIZE, null);
  assert.ok(card.y + card.height <= dock.y);
  const { bounds } = cardBriefOpen(card, area, 340);
  assert.equal(bounds.y, card.y);
  assert.equal(bounds.height, card.height);
  // And the default spot from cardBounds is unchanged by it.
  assert.deepEqual(cardBriefChat(bounds, cardBriefOpen(card, area, 340).brief), card);
  void cardBounds;
});

test('widening the panel moves only its outer edge; the side is kept while it fits', () => {
  const open = cardBriefOpen(chat, area, 300);
  const wider = cardBriefResize(open.bounds, open.brief, 400, area);
  assert.deepEqual(wider.brief, { side: 'left', width: 400 });
  assert.deepEqual(cardBriefChat(wider.bounds, wider.brief), chat);
  // On the right it stays on the right even when the left now has room.
  const right = cardBriefOpen({ ...chat, x: 120 }, area, 300);
  const moved = { ...right.bounds, x: 700 };
  const kept = cardBriefResize(moved, right.brief, 320, area);
  assert.equal(kept.brief.side, 'right');
  assert.deepEqual(cardBriefChat(kept.bounds, kept.brief), { ...chat, x: 700 });
});

test('the person resized the window while open: the card is the rest, kept on close', () => {
  const open = cardBriefOpen(chat, area, 300);
  const resized = { ...open.bounds, width: open.bounds.width + 80 };
  // Brief on the left: the card took the extra width (its left edge stays at the panel's edge).
  assert.deepEqual(cardBriefChat(resized, open.brief), { ...chat, width: chat.width + 80 });
  // Never narrower than a card may be.
  const tiny = { ...open.bounds, width: 320 };
  assert.equal(cardBriefChat(tiny, open.brief).width, CARD_MIN.width);
  assert.equal(cardBriefMinWidth(open.brief), CARD_MIN.width + 300);
});

test('widths are clamped; saved states are read safely', () => {
  assert.equal(clampBriefWidth(10), BRIEF_WIDTH.min);
  assert.equal(clampBriefWidth(9999), BRIEF_WIDTH.max);
  assert.equal(clampBriefWidth('x'), BRIEF_WIDTH.drawer);
  assert.equal(cardBriefOpen(chat, area, 10).brief.width, BRIEF_WIDTH.min);
  assert.deepEqual(readCardBrief({ side: 'left', width: 301.4 }), { side: 'left', width: 301 });
  assert.equal(readCardBrief({ side: 'up', width: 300 }), null);
  assert.equal(readCardBrief({ side: 'left', width: Infinity }), null);
  assert.equal(readCardBrief(null), null);
});

test('a pinned card comes back with its brief; a bad brief is dropped, not the card', () => {
  const bounds = { x: 300, y: 200, width: 720, height: 640 };
  const cards = readPinnedCards({
    v: 1,
    cards: [
      { target: { id: 'a' }, pin: 'pinned', bounds, brief: { side: 'left', width: 300 } },
      { target: { id: 'b' }, pin: 'top', bounds, brief: { side: 'sideways' } },
      { target: { id: 'c' }, pin: 'window', bounds },
    ],
  });
  assert.deepEqual(
    cards.map((c) => [c.target.id, c.brief ?? null]),
    [
      ['a', { side: 'left', width: 300 }],
      ['b', null],
      ['c', null],
    ],
  );
});

test('the opening size remembered is the card, never the brief beside it', () => {
  const saved: unknown[] = [];
  const memory = new CardSizeMemory({ width: 420, height: 640 }, (s) => saved.push(s), 'darwin');
  const listeners: Record<string, () => void> = {};
  let size = [720, 640];
  const window = {
    on: (event: string, f: () => void) => (listeners[event] = f),
    isDestroyed: () => false,
    getSize: () => size,
  };
  const card = { placed: { width: 420, height: 640 }, pinned: false, aside: 300 };
  memory.watch(window, card);
  // The app grew the window for the brief: nothing the person chose.
  listeners.resized();
  assert.deepEqual(saved, []);
  // The person widened it by 40 while the brief was open: the card is 40 wider.
  size = [760, 640];
  listeners.resized();
  assert.deepEqual(saved, [{ width: 460, height: 640 }]);
});

test('on a smaller display the card is fitted first, its brief placed afresh beside it', () => {
  // Saved on a wide display with a 480px brief on the left.
  const saved = { x: 1200, y: 100, width: 900, height: 640 };
  const brief = { side: 'left' as const, width: 480 };
  // Now an 800px-wide display: the card (420) fits, the brief beside it does not.
  const small = { x: 0, y: 25, width: 800, height: 775 };
  const fit = cardBriefFit(saved, brief, small);
  assert.equal(fit.brief.side, 'over');
  assert.equal(fit.bounds.width, 420);
  assert.ok(fit.bounds.x >= 0 && fit.bounds.x + fit.bounds.width <= 800);
  // A display with room on one side only: there.
  const mid = { x: 0, y: 25, width: 1000, height: 875 };
  const there = cardBriefFit(saved, brief, mid);
  assert.notEqual(there.brief.side, 'over');
  assert.ok(there.bounds.x >= 0 && there.bounds.x + there.bounds.width <= 1000);
  assert.equal(cardBriefChat(there.bounds, there.brief).width, 420);
  // Where it still fits, nothing moves.
  assert.deepEqual(cardBriefFit(saved, brief, { x: 0, y: 0, width: 2560, height: 1440 }), {
    bounds: saved,
    brief,
  });
});

test('where windows cannot be placed (native Wayland) the brief always lies over the card', () => {
  assert.equal(cardBriefOpen(chat, area, 300, undefined, false).brief.side, 'over');
  assert.equal(cardBriefPlaceable('darwin', {}, ''), true);
  assert.equal(cardBriefPlaceable('win32', { WAYLAND_DISPLAY: 'x' }, ''), true);
  assert.equal(cardBriefPlaceable('linux', {}, ''), true);
  assert.equal(cardBriefPlaceable('linux', { WAYLAND_DISPLAY: 'wayland-0' }, ''), false);
  assert.equal(cardBriefPlaceable('linux', { XDG_SESSION_TYPE: 'wayland' }, ''), false);
  assert.equal(cardBriefPlaceable('linux', { WAYLAND_DISPLAY: 'wayland-0' }, 'x11'), true);
  assert.equal(cardBriefPlaceable('linux', {}, 'wayland'), false);
});

test('a saved spot keeps the card where it was with the brief as it is now', () => {
  const saved = { x: 2000, y: 100, width: 420, height: 600 };
  assert.deepEqual(cardBriefAround(saved, { side: 'left', width: 300 }), {
    x: 1700,
    y: 100,
    width: 720,
    height: 600,
  });
  assert.deepEqual(cardBriefAround(saved, { side: 'right', width: 300 }), { ...saved, width: 720 });
  assert.deepEqual(cardBriefAround(saved, { side: 'over', width: 300 }), saved);
  assert.deepEqual(cardBriefAround(saved, null), saved);
});
