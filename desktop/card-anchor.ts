import { app, BrowserWindow, screen } from 'electron';
import type { Rect } from '../src/shared/dock-geometry.js';
import {
  type CardAnchorOutcome,
  cardAnchorOutcome,
  cardAnchors,
  cardAnchorYanked,
  cardFocusLine,
} from '../src/shared/card-focus.js';
import { cardAnchorPoint, mediaSourceWindow } from '../src/shared/card-windows.js';
import { writeCardFocusLog } from './card-focus-log.js';
import { quiet } from './quiet.js';
import {
  onSpaceChange,
  readActivationSwitchesSpaces,
  readingUnderWay,
  readSpaces,
  spaceGeneration,
  watchSpaces,
} from './spaces.js';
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
 * never key, out of the Window menu, and put away again as soon as the
 * app stops being active or the Space changes — so it never counts as a window on another Space.
 * It is not hidden from Mission Control (`hiddenInMissionControl` makes a window transient, which
 * floats it across Spaces — the very thing it must not do); being 2×2 and clear it shows as nothing.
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
  // On one Space only (never `CanJoinAllSpaces`), but allowed onto a full-screen Space too
  // (`FullScreenAuxiliary`): a terminal in full screen is a Space of its own (#510). Whether macOS
  // lets an ordinary window join another app's full-screen Space is read from the window server
  // each time (`activateAnchored`); where it does not, nothing is activated over it.
  w.setVisibleOnAllWorkspaces(false, { visibleOnFullScreen: true, skipTransformProcessType: true });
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
 * Puts the anchor on the Space on screen, inside `near` (the card) where it lies on the display the
 * card is mostly on (`cardAnchorPoint`): ordering a window in puts it on the Space shown on its
 * display. Returns it with that display, or null when no point of the card is on it.
 */
export function placeCardAnchor(near: Rect) {
  const display = screen.getDisplayMatching(near);
  const at = cardAnchorPoint(near, display.bounds);
  if (!at) return null;
  if (!anchor || anchor.isDestroyed()) anchor = make();
  anchor.setBounds({ ...at, width: 2, height: 2 });
  anchor.showInactive();
  return { anchor, display: display.id };
}

/** Puts the anchor away (the app stopped being active, or the Space changed). */
export function dropCardAnchor() {
  owner++;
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

/** Counts placements: only the latest may activate over the anchor, or put it away. */
let owner = 0;

/**
 * Activates the app for `window` (a card panel, the quick switch) with the anchor on the Space on
 * screen: the anchor is put there, then the window server is read afresh, and only once it lists
 * the anchor on screen, on the card's display, and `stands()` still holds — and no later placement
 * took the anchor over — is `window` made key and the app activated (`cardAnchorOutcome`). Over
 * another app's full-screen Space an ordinary window may not join it: nothing is activated then,
 * and the anchor goes — unless macOS is set never to switch Spaces on activation
 * (`readActivationSwitchesSpaces`): then the app is activated without it (`stays`). `clear`: whether
 * a fresh reading shows nothing of the app on another Space after all (`cardActivatesApp`): then
 * the app is activated as such a card always is, anchor or not (`clear`). `activated`: the app was
 * activated; `anchor`: the anchor it was activated over, if any.
 */
export async function activateAnchored(
  window: BrowserWindow,
  stands: () => boolean,
  clear: (listed: Set<number>) => boolean,
) {
  watchCardAnchor();
  const placed = placeCardAnchor(window.getBounds());
  const token = ++owner;
  const space = spaceGeneration();
  const number = placed ? mediaSourceWindow(placed.anchor.getMediaSourceId()) : null;
  // A reading already under way (the pointer came onto the card) may show nothing elsewhere
  // (`clear`) at once; begun before the anchor was put there, only a later one can list it. Read
  // even with no anchor placed: the reading alone may show nothing elsewhere.
  const underWay = placed ? readingUnderWay() : null;
  let listed = await (underWay ?? readSpaces(process.platform, !!placed));
  if (underWay && !(listed && clear(listed))) listed = await readSpaces(process.platform, true);
  const holds = () =>
    owner === token &&
    !window.isDestroyed() &&
    window.isVisible() &&
    (!placed || !placed.anchor.isDestroyed()) &&
    spaceGeneration() === space &&
    stands();
  // Nothing of the windows is looked at once the ask is gone (the anchor may be destroyed).
  const decide = (stays: boolean): CardAnchorOutcome =>
    !holds()
      ? 'moot'
      : cardAnchorOutcome({
          stands: true,
          listed: !!listed,
          onScreen:
            !!placed &&
            number !== null &&
            !!listed?.has(number) &&
            screen.getDisplayMatching(placed.anchor.getBounds()).id === placed.display &&
            // The card itself still mostly on that display (it may have been moved meanwhile).
            !window.isDestroyed() &&
            screen.getDisplayMatching(window.getBounds()).id === placed.display,
          clear: !!listed && clear(listed),
          stays,
        });
  let outcome = decide(false);
  // macOS's own setting is read only when nothing else lets the app activate, then decided again
  // (the ask may have gone meanwhile).
  if (outcome === 'elsewhere' || outcome === 'unread')
    outcome = decide(!(await readActivationSwitchesSpaces()));
  const mine = owner === token;
  if (outcome !== 'anchored') {
    // A later placement owns the anchor now: left to it.
    if (mine) dropCardAnchor();
    if (outcome !== 'stays' && outcome !== 'clear')
      return { outcome, activated: false, anchor: null };
  }
  // Only an anchored activation rests on the guess that the anchor keeps the screen here: a Space
  // change right after it is taken for the screen having moved (`cardAnchorYanked`).
  anchoredAt = outcome === 'anchored' ? { at: Date.now(), space, window: window.id } : null;
  window.focus();
  app.focus({ steal: true });
  return { outcome, activated: true, anchor: outcome === 'anchored' ? placed!.anchor : null };
}
