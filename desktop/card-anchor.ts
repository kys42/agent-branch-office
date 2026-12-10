import { app, BrowserWindow } from 'electron';
import type { Rect } from '../src/shared/dock-geometry.js';
import {
  cardAnchorOutcome,
  cardAnchors,
  cardAnchorYanked,
  cardFocusLine,
} from '../src/shared/card-focus.js';
import { mediaSourceWindow } from '../src/shared/card-windows.js';
import { writeCardFocusLog } from './card-focus-log.js';
import { quiet } from './quiet.js';
import { onSpaceChange, readSpaces, spaceGeneration, watchSpaces } from './spaces.js';
import { tagWindow } from './window-kinds.js';

/**
 * macOS (#510): an invisible ordinary window of the app, put on the Space on screen just before a
 * card panel activates the app over a window that may be on another Space.
 *
 * Why: every card panel is on every Space (Electron's `type: 'panel'` adds
 * `NSWindowCollectionBehaviorCanJoinAllSpaces` whatever it is asked), and it is not a real
 * `NSPanel` (Electron's `ElectronNSPanel` is an `NSWindow` that only reports the non-activating
 * style), so it cannot take the keys while the app is not active. Activating the app, with only
 * windows on every Space here and an ordinary window (the big office) on another Space, moved the
 * screen to that Space (#386). macOS stays on the Space on screen when the app being activated has
 * a window of its own there: this window is that window. It is 2×2, transparent, click-through,
 * never key, out of the Window menu and Mission Control's way, and put away again as soon as the
 * app stops being active or the Space changes — so it never counts as a window on another Space.
 */
let anchor: BrowserWindow | null = null;

function make() {
  const w = new BrowserWindow({
    width: 2,
    height: 2,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // Never key: the card keeps the keys (and never sees a blur from it).
    focusable: false,
    skipTaskbar: true,
    title: '',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  tagWindow(w, 'anchor');
  w.excludedFromShownWindowsMenu = true;
  w.setIgnoreMouseEvents(true);
  w.on('closed', () => {
    if (anchor === w) anchor = null;
  });
  return w;
}

/** Whether `window` is the anchor (never one of the app's windows that count elsewhere). */
export function isCardAnchor(window: BrowserWindow) {
  return window === anchor;
}

/**
 * Puts the anchor on the Space on screen, inside `near` (the card, so on its display). Ordering a
 * window in puts it on the Space shown on its display.
 */
export function placeCardAnchor(near: Rect) {
  if (!anchor || anchor.isDestroyed()) anchor = make();
  anchor.setBounds({ x: Math.round(near.x + 8), y: Math.round(near.y + 8), width: 2, height: 2 });
  anchor.showInactive();
  return anchor;
}

/** Puts the anchor away (the app stopped being active, or the Space changed). */
export function dropCardAnchor() {
  if (anchor && !anchor.isDestroyed() && anchor.isVisible()) anchor.hide();
}

/** Whether the anchor is on screen now (for the card smoke). */
export function cardAnchorShown() {
  return !!anchor && !anchor.isDestroyed() && anchor.isVisible();
}

/** The last anchored activation: when, on which Space, for which window. */
let anchoredAt: { at: number; space: number; window: number } | null = null;
/** An anchored activation moved the screen to another Space in this run: no more anchoring. */
let yanked = false;
let watching = false;

/**
 * Starts putting the anchor away when the app stops being active or the Space changes (once).
 * An anchored activation followed at once by a Space change moved the screen after all: no more
 * anchoring in this run (`cardAnchorYanked`), logged as `anchor-yank`.
 */
export function watchCardAnchor() {
  if (watching) return;
  watching = true;
  watchSpaces();
  app.on('did-resign-active', dropCardAnchor);
  onSpaceChange(() => {
    const now = { at: Date.now(), space: spaceGeneration() };
    if (!yanked && cardAnchorYanked(anchoredAt, now)) {
      yanked = true;
      writeCardFocusLog(
        cardFocusLine('anchor-yank', now.at, null, { window: anchoredAt?.window ?? 0 }),
      );
    }
    anchoredAt = null;
    dropCardAnchor();
  });
}

/** Whether a window may activate the app with the anchor now (`cardAnchors`). */
export function cardAnchorsNow() {
  return cardAnchors({ platform: process.platform, quiet, yanked });
}

/**
 * Activates the app for `window` (a card panel, the quick switch) with the anchor on the Space on
 * screen: the anchor is put there, then the window server is read afresh, and only once it lists
 * the anchor on screen and `stands()` still holds is `window` made key and the app activated
 * (`cardAnchorOutcome`). Over another app's full-screen Space an ordinary window cannot join it:
 * nothing is activated then, and the anchor goes.
 */
export async function activateAnchored(window: BrowserWindow, stands: () => boolean) {
  watchCardAnchor();
  const placed = placeCardAnchor(window.getBounds());
  const space = spaceGeneration();
  const number = mediaSourceWindow(placed.getMediaSourceId());
  const listed = await readSpaces(process.platform, true);
  const outcome = cardAnchorOutcome({
    stands:
      !window.isDestroyed() &&
      window.isVisible() &&
      !placed.isDestroyed() &&
      spaceGeneration() === space &&
      stands(),
    listed: !!listed,
    onScreen: number !== null && !!listed?.has(number),
  });
  if (outcome !== 'anchored') {
    dropCardAnchor();
    return { outcome, anchor: null };
  }
  anchoredAt = { at: Date.now(), space, window: window.id };
  window.focus();
  app.focus({ steal: true });
  return { outcome, anchor: placed };
}
