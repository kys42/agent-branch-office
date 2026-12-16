import { app, BrowserWindow, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { activationSwitchesSpaces } from '../src/shared/card-focus.js';
import {
  mediaSourceWindow,
  onScreenFailure,
  readOnScreenWindows,
} from '../src/shared/card-windows.js';

/**
 * macOS: which of the app's windows are known to be on the Space (desktop) on screen now, for
 * whether activating the app could switch the screen to another one (`cardActivatesApp`).
 * Electron cannot tell which Space a window is on, and `isVisible()` stays true for a window
 * covered by another app or left on another Space. So: every window counts as here until the
 * person changes Spaces; from then on, only once it is shown or focused again (a window shown
 * from hidden comes onto the Space on screen; focusing one brings the screen to it). A card held
 * back by that asks the window server where the windows are (`readSpaces`) — as the pointer comes
 * onto it, so the answer is there by the press — and goes by that answer alone while it is fresh
 * (`recentSpaces`): a window can be moved to another Space in Mission Control without the screen
 * changing Spaces, so an answer is never kept for long.
 *
 * The big office is shown at start on the Space on screen, beside the pinned cards brought back
 * with it: pressing into one of those cards may activate the app, as long as the person has not
 * moved to another Space since.
 */
const away = new WeakSet<BrowserWindow>();
const followed = new WeakSet<BrowserWindow>();
let watching = false;
/** Counts Space changes: a reading started before the last one says nothing about this Space. */
let generation = 0;
let reading: { generation: number; done: Promise<Set<number> | null> } | null = null;
/** The one fresh reading waiting for the reading under way to end (`readSpaces`). */
let queued: Promise<Set<number> | null> | null = null;
/** The last answer read (`readSpaces`), with when and on which Space. */
let last: {
  generation: number;
  at: number;
  ids: Set<number>;
  reading: SpacesReading | null;
} | null = null;
/** Readings started, and the latest one kept in `last`, in the order they were started. */
let started = 0;
let kept = 0;
/** Counts other apps coming to the front: a card's ask is moot once the person went to one. */
let foreground = 0;

function follow(window: BrowserWindow) {
  if (followed.has(window)) return;
  followed.add(window);
  const back = () => away.delete(window);
  window.on('show', back);
  window.on('focus', back);
}

function markAway(window: BrowserWindow) {
  if (window.isDestroyed()) return;
  follow(window);
  away.add(window);
}

const spaceListeners: (() => void)[] = [];

/** Calls `listener` on every Space change (macOS, once `watchSpaces` started). */
export function onSpaceChange(listener: () => void) {
  spaceListeners.push(listener);
}

/** Starts following Space changes (once, macOS only). */
export function watchSpaces(platform: NodeJS.Platform = process.platform) {
  if (watching || platform !== 'darwin') return;
  watching = true;
  systemPreferences.subscribeWorkspaceNotification(
    'NSWorkspaceActiveSpaceDidChangeNotification',
    () => {
      generation++;
      last = null;
      for (const window of BrowserWindow.getAllWindows()) markAway(window);
      for (const listener of spaceListeners) listener();
    },
  );
  systemPreferences.subscribeWorkspaceNotification(
    'NSWorkspaceDidActivateApplicationNotification',
    // This app coming to the front (a card's own activation) is not the person going elsewhere.
    () => {
      if (!app.isActive()) foreground++;
    },
  );
}

/** How many times another app came to the front. */
export function foregroundChanges() {
  return foreground;
}

/** How many times the person changed Spaces: a card's ask is moot once this moved on. */
export function spaceGeneration() {
  return generation;
}

/**
 * Whether `window` is known to be on the Space on screen now (see above). `listed`: the window
 * server's on-screen windows read just now (`readSpaces`); then that answer alone counts, for
 * every window, over what was known before.
 */
export function onThisSpace(window: BrowserWindow, listed?: Set<number> | null) {
  if (!listed) return !away.has(window);
  const id = mediaSourceWindow(window.getMediaSourceId());
  return id === null ? !away.has(window) : listed.has(id);
}

/**
 * The last answer `readSpaces` had, while it still holds: read on this Space, at most `maxAge` ms
 * ago. Null otherwise.
 */
export function recentSpaces(maxAge = 2000, now = Date.now()) {
  return recentLast(maxAge, now)?.ids ?? null;
}

/** How the reading `recentSpaces` gives was taken (`SpacesReading`), for the focus log. */
export function recentSpacesReading(maxAge = 2000, now = Date.now()) {
  return recentLast(maxAge, now)?.reading ?? null;
}

function recentLast(maxAge: number, now: number) {
  return last && last.generation === generation && now - last.at <= maxAge ? last : null;
}

/**
 * The window server's list of this app's windows on screen now (`kCGWindowListOptionOnScreenOnly`:
 * on the Space shown on each display, covered or not; not on another Space, minimized or hidden),
 * by window number. Read by JavaScript for Automation, which reaches CoreGraphics without a native
 * module; window numbers and owners need no screen recording permission (names would). Null when
 * it cannot be read.
 */
const ON_SCREEN = `ObjC.import('CoreGraphics');
function run(argv) {
  const pid = Number(argv[0]);
  const ref = $.CGWindowListCopyWindowInfo(
    $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
    $.kCGNullWindowID,
  );
  // Null when the window server cannot be asked: a failed reading, not an empty one.
  if (!ref) return 'null';
  const list = ObjC.deepUnwrap(ObjC.castRefToObject(ref));
  if (!Array.isArray(list)) return 'null';
  return JSON.stringify(
    list.filter((w) => w.kCGWindowOwnerPID === pid).map((w) => w.kCGWindowNumber),
  );
}`;

/**
 * How the last reading of the window server went, for the focus log and the card smoke: `ok`, or
 * why it gave no list (`onScreenFailure`); how long it took; how many of the app's windows it
 * listed; and the first of what osascript wrote to stderr when it failed (never a window's name:
 * the script reads none).
 */
export interface SpacesReading {
  source: 'window-server' | 'stand-in';
  status: string;
  ms: number;
  ids: number[] | null;
  stderr?: string;
}

let lastReading: SpacesReading | null = null;

/** The last reading of the window server (`SpacesReading`), or null before the first. */
export function lastSpacesReading() {
  return lastReading;
}

type OnScreenReader = () => Promise<Set<number> | null>;

function noteReading(reading: SpacesReading) {
  lastReading = reading;
  // The card smoke reads this to say why a card did not activate the app.
  (globalThis as { agentOfficeSpacesReading?: SpacesReading }).agentOfficeSpacesReading = reading;
}

/** The window server's answer itself (`ON_SCREEN`), noted for the log and the card smoke. */
const readWindowServer: OnScreenReader = () =>
  new Promise((resolve) => {
    const started = Date.now();
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', ON_SCREEN, String(process.pid)],
      { timeout: 2000 },
      (error, stdout, stderr) => {
        const out = String(stdout);
        const failure = onScreenFailure(error, out);
        const ids = failure ? null : readOnScreenWindows(out);
        noteReading({
          source: 'window-server',
          status: failure ?? 'ok',
          ms: Date.now() - started,
          ids: ids ? [...ids] : null,
          ...(failure && String(stderr).trim()
            ? { stderr: String(stderr).trim().slice(0, 300) }
            : {}),
        });
        resolve(ids);
      },
    );
  });

const readOnScreen: OnScreenReader = () => {
  // The card focus smoke stands in for the window server (it cannot move windows across Spaces).
  const stand = globalThis as {
    agentOfficeOnScreen?: () => number[] | null;
    agentOfficeOnScreenReal?: boolean;
  };
  const stub = stand.agentOfficeOnScreen;
  if (!stub) return readWindowServer();
  const ids = stub();
  // `agentOfficeOnScreenReal`: only what the real window server lists too, so a window the
  // stand-in names (the card anchor, #510) counts only once it is truly on screen.
  if (ids && stand.agentOfficeOnScreenReal)
    return readWindowServer().then((real) => {
      const both = real ? ids.filter((id) => real.has(id)) : null;
      noteReading({ source: 'stand-in', status: both ? 'ok' : 'null', ms: 0, ids: both });
      return both ? new Set(both) : null;
    });
  noteReading({ source: 'stand-in', status: ids ? 'ok' : 'null', ms: 0, ids });
  return Promise.resolve(ids ? new Set(ids) : null);
};

/** The reading of the window server under way for this Space, if any (`readSpaces`). */
export function readingUnderWay() {
  return reading?.generation === generation ? reading.done : null;
}

/**
 * macOS: asks the window server which of the app's windows are on the Space on screen right now,
 * by window number (for `onThisSpace`). Null when it cannot be read, or when the person changed
 * Spaces while it was read (the answer is about the Space left). A reading already under way for
 * this Space is shared.
 */
export function readSpaces(
  platform: NodeJS.Platform = process.platform,
  fresh = false,
): Promise<Set<number> | null> {
  if (platform !== 'darwin') return Promise.resolve(null);
  // `fresh`: a reading started before now may miss a window just ordered in (the card anchor).
  if (!fresh && reading?.generation === generation) return reading.done;
  // Fresh while one is under way: one more reading once it ends, shared by every fresh ask made
  // meanwhile (presses in a row never pile up readings).
  if (fresh && reading) {
    if (!queued) {
      const next: Promise<Set<number> | null> = reading.done.then(() => {
        queued = null;
        return readSpaces(platform, true);
      });
      queued = next;
    }
    return queued;
  }
  const asked = generation;
  const order = ++started;
  const done = readOnScreen().then((ids) => {
    if (reading?.done === done) reading = null;
    if (asked !== generation) return null;
    // Only the latest reading started is kept for others (`recentSpaces`): one started earlier
    // that ends later says less about now.
    if (ids && order > kept) {
      kept = order;
      last = { generation: asked, at: Date.now(), ids, reading: lastReading };
    }
    return ids;
  });
  reading = { generation: asked, done };
  return done;
}

/**
 * macOS: whether activating an app switches to a Space with its windows (Desktop & Dock: "When
 * switching to an application, switch to a Space with open windows for the application", on by
 * default), read afresh each time (`activationSwitchesSpaces`): a card's anchor (#510) that cannot
 * join the Space on screen — another app's full-screen Space — may still activate the app when it
 * is off. True when it cannot be read. The card smoke stands in for it (`agentOfficeSpacesSwitch`).
 */
export function readActivationSwitchesSpaces(
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (platform !== 'darwin') return Promise.resolve(true);
  const stub = (globalThis as { agentOfficeSpacesSwitch?: boolean }).agentOfficeSpacesSwitch;
  if (typeof stub === 'boolean') return Promise.resolve(stub);
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/defaults',
      // The global domain: System Settings › Desktop & Dock writes it there.
      ['read', '-g', 'AppleSpacesSwitchOnActivate'],
      { timeout: 1000 },
      (error, stdout) =>
        resolve(activationSwitchesSpaces({ failed: !!error, out: String(stdout) })),
    );
  });
}
