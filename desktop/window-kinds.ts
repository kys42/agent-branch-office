import type { BrowserWindow } from 'electron';

/**
 * What kind of window each of the app's windows is, for the card focus log (#510): which windows
 * held a card back from activating the app. Kinds only — never a title or what a window shows.
 */
export type WindowKind =
  | 'office'
  | 'settings'
  | 'dock'
  | 'switch'
  | 'card'
  | 'card-window'
  | 'anchor'
  | 'term'
  | 'terms'
  | 'shell'
  | 'reader';

const kinds = new WeakMap<BrowserWindow, WindowKind>();

/** Tags `window` as `kind` (where it is made). */
export function tagWindow(window: BrowserWindow, kind: WindowKind) {
  kinds.set(window, kind);
}

/** The kind `window` was tagged with, or undefined. */
export function windowKind(window: BrowserWindow) {
  return kinds.get(window);
}
