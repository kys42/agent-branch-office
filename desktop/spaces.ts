import { BrowserWindow, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { mediaSourceWindow, readOnScreenWindows } from '../src/shared/card-windows.js';

/**
 * macOS: which of the app's windows are known to be on the Space (desktop) on screen now, for
 * whether activating the app could switch the screen to another one (`cardActivatesApp`).
 * Electron cannot tell which Space a window is on, and `isVisible()` stays true for a window
 * covered by another app or left on another Space. So: every window counts as here until the
 * person changes Spaces; from then on, only once it is shown or focused again (a window shown
 * from hidden comes onto the Space on screen; focusing one brings the screen to it), or once the
 * window server lists it on screen again (`refreshSpaces`).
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
let reading: { generation: number; done: Promise<void> } | null = null;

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

/** Starts following Space changes (once, macOS only). */
export function watchSpaces(platform: NodeJS.Platform = process.platform) {
  if (watching || platform !== 'darwin') return;
  watching = true;
  systemPreferences.subscribeWorkspaceNotification(
    'NSWorkspaceActiveSpaceDidChangeNotification',
    () => {
      generation++;
      for (const window of BrowserWindow.getAllWindows()) markAway(window);
      // Which of them are on this Space after all (the person came back to the big office's).
      void refreshSpaces();
    },
  );
}

/** Whether `window` is known to be on the Space on screen now (see above). */
export function onThisSpace(window: BrowserWindow) {
  return !away.has(window);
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
  const list = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
  return JSON.stringify(
    list.filter((w) => w.kCGWindowOwnerPID === pid).map((w) => w.kCGWindowNumber),
  );
}`;

type OnScreenReader = () => Promise<Set<number> | null>;

const readOnScreen: OnScreenReader = () =>
  new Promise((resolve) => {
    // The card focus smoke stands in for the window server (it cannot move windows across Spaces).
    const stub = (globalThis as { agentOfficeOnScreen?: () => number[] | null })
      .agentOfficeOnScreen;
    if (stub) {
      const ids = stub();
      resolve(ids ? new Set(ids) : null);
      return;
    }
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', ON_SCREEN, String(process.pid)],
      { timeout: 2000 },
      (error, stdout) => resolve(error ? null : readOnScreenWindows(String(stdout))),
    );
  });

/**
 * macOS: asks the window server which of the app's windows are on the Space on screen, and counts
 * those as here again (`onThisSpace`). Only ever adds windows back: one missing from the list may
 * have been shown while it was read. A Space change while reading drops the answer (it is about
 * the Space left), and a reading already under way for this Space is shared.
 */
export function refreshSpaces(platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform !== 'darwin') return Promise.resolve();
  if (reading?.generation === generation) return reading.done;
  const asked = generation;
  const done = readOnScreen().then((ids) => {
    if (reading?.done === done) reading = null;
    if (!ids || asked !== generation) return;
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || !away.has(window)) continue;
      const id = mediaSourceWindow(window.getMediaSourceId());
      if (id !== null && ids.has(id)) away.delete(window);
    }
  });
  reading = { generation: asked, done };
  return done;
}
