/**
 * How a card window got on screen, for the focus diagnostics (desktop/card-windows.ts):
 * opened by the person just now (`fresh`), brought back pinned at start or once its colleague
 * returned (`restored`), or moved into a new window across the panel / own-window line
 * (`transfer`).
 */
export type CardOrigin = 'fresh' | 'restored' | 'transfer';

/**
 * Why a card asked for the keys: the person pressed into it (`press`), it was brought forward
 * (`reveal`), or it was brought forward from the keyboard — the quick switch's choice (`switch`,
 * #466). A keyboard choice is the person's explicit ask to type into the card next: it never
 * depends on where the pointer is, and it keeps the app active through the handoff from the
 * switch window.
 */
export type CardAsk = 'press' | 'reveal' | 'switch';

/**
 * Whether a card brought forward a while after it was asked for (its window loading) may still
 * take the keys (`steal`). A reveal by the pointer or a notification counts for 2 s; a keyboard
 * choice (`switch`) waits for a slow first load too (10 s), as long as the person has not left
 * meanwhile (another app came to the front, the app stopped being active, the Space changed).
 */
export function cardRevealSteals(ask: { ms: number; keyboard: boolean; left: boolean }) {
  if (ask.keyboard) return !ask.left && ask.ms < 10_000;
  return ask.ms < 2000;
}

/**
 * macOS: how a card that asks for the keys gets the app active. `activate`: activating cannot
 * move the screen to another Space (`cardActivatesApp`); `keep`: a keyboard choice from the quick
 * switch while the app is active — the switch window had the keys on the Space on screen, so the
 * app is already the one in front there and activating it again moves nothing; it keeps the app
 * active while the keys pass from the switch window to the card; `anchor`: the person pressed into
 * the card (or chose it from the keyboard) while the app is not active and another of its windows
 * may be on another Space — the app is activated with an ordinary window of its own put on the
 * Space on screen first (desktop/card-anchor.ts, #510), so macOS has a window here to stay with;
 * `none`: not activated now (a Space reading may still allow it, `cardReadsSpaces`). The pointer
 * never counts here: a press's pointer-on-card rule (`cardMoot`) is about clicks only.
 */
export type CardActivation = 'activate' | 'keep' | 'anchor' | 'none';

export function cardActivation(card: {
  platform: NodeJS.Platform;
  steal: boolean;
  quiet: boolean;
  why: CardAsk | null;
  /** `cardActivatesApp` for the card now. */
  activates: boolean;
  /** AppKit's `NSApp.isActive` now. */
  appActive: boolean | null;
  /**
   * An anchor can be put on this Space (`cardAnchors`). Optional: without it, never `anchor`.
   */
  anchors?: boolean;
}): CardActivation {
  if (card.platform !== 'darwin' || !card.steal || card.quiet) return 'none';
  if (card.activates) return 'activate';
  if (card.why === 'switch' && card.appActive === true) return 'keep';
  // Only an explicit ask: a press into the card, or a keyboard choice. A reveal (a notification,
  // the pointer) never activates the app over a window on another Space.
  if (card.anchors && card.appActive !== true && (card.why === 'press' || card.why === 'switch'))
    return 'anchor';
  return 'none';
}

/**
 * macOS: whether a card may be activated with an anchor (`cardActivation` `anchor`): on macOS, not
 * in a quiet run, and not after an anchored activation was seen to move the screen to another Space
 * in this run (`cardAnchorYanked`): from then on the app goes back to never activating over a
 * window that may be elsewhere (#386).
 */
export function cardAnchors(app: { platform: NodeJS.Platform; quiet: boolean; yanked: boolean }) {
  return app.platform === 'darwin' && !app.quiet && !app.yanked;
}

/**
 * What came of putting the anchor on screen for a card or the quick switch (desktop/card-anchor.ts):
 * `anchored` — the window server lists it on screen (on the Space shown on its display) and the ask
 * still stands, so the app was activated; `moot` — the ask no longer stands; `clear` — the anchor
 * is not on screen, but the fresh reading shows none of the app's other windows on another Space
 * after all (`clear`: an old guess alone held the card back), so the app was activated as any card
 * with nothing elsewhere is; `stays` — the anchor
 * is not on screen (or the window server could not be read), but macOS is set never to switch
 * Spaces when an app is activated (`stays`, `activationSwitchesSpaces`), so the app was activated
 * anyway; `unread` — the window server could not be read; `elsewhere` — it is not on screen, as
 * over another app's full-screen Space (#510: a terminal in full screen is a Space of its own),
 * which an ordinary window of an app that is not active may not join: not activated, since that
 * could leave the full-screen Space for another.
 */
export type CardAnchorOutcome = 'anchored' | 'moot' | 'clear' | 'stays' | 'unread' | 'elsewhere';

export function cardAnchorOutcome(anchor: {
  stands: boolean;
  listed: boolean;
  onScreen: boolean;
  /** The fresh reading lists every other window of the app that counts (`cardActivatesApp`). */
  clear?: boolean;
  /**
   * macOS never switches Spaces on activating an app (Desktop & Dock: "When switching to an
   * application, switch to a Space with open windows for the application" off,
   * `activationSwitchesSpaces`). Optional: unknown counts as switching.
   */
  stays?: boolean;
}): CardAnchorOutcome {
  if (!anchor.stands) return 'moot';
  // Nothing elsewhere needs no anchor (and no watch for the screen moving after it).
  if (anchor.listed && anchor.clear) return 'clear';
  if (anchor.listed && anchor.onScreen) return 'anchored';
  if (anchor.stays) return 'stays';
  return anchor.listed ? 'elsewhere' : 'unread';
}

/**
 * Whether macOS switches to a Space with the app's windows when the app is activated, from
 * `defaults read -g AppleSpacesSwitchOnActivate` (desktop/spaces.ts; what System Settings writes):
 * false only when it read cleanly as off (`0`); unset (the default, an error), unreadable or
 * anything else is on.
 */
export function activationSwitchesSpaces(read: { failed: boolean; out: string }) {
  if (read.failed) return true;
  const value = read.out.trim().toLowerCase();
  return !(value === '0' || value === 'false' || value === 'no');
}

/**
 * Whether the screen moved to another Space because of an anchored activation: the Space changed
 * within `window` ms of it. The person changing Spaces themselves right after pressing into a card
 * counts too (it cannot be told apart): anchoring then stops for the run, which is only ever the
 * cautious side.
 */
export function cardAnchorYanked(
  anchored: { at: number; space: number } | null,
  now: { at: number; space: number },
  window = 1500,
) {
  return !!anchored && now.space !== anchored.space && now.at - anchored.at <= window;
}

/**
 * Whether bringing a card forward shows it the way a freshly opened card is shown first
 * (`BrowserWindow.show()`, which on macOS also activates the app and makes the window key).
 * A card only ever shown inactive (`showInactive`: restored at start, or brought back as its
 * colleague came back) never went through that: asked for the keys now (`steal`, a press into
 * its text box), it is, so it takes them exactly as a fresh card does (#456). A quiet run never
 * shows a window actively.
 */
export function cardShowsFirst(card: {
  steal: boolean;
  shownActive: boolean;
  visible: boolean;
  quiet: boolean;
}) {
  return card.steal && !card.shownActive && card.visible && !card.quiet;
}

/** What the focus diagnostics read from the card window and the app, right after a focus. */
export interface CardFocusState {
  /** `BrowserWindow.id` of the card. */
  window: number;
  origin: CardOrigin;
  pin: string;
  /** Shown once by `show()` (not only `showInactive()`). */
  shownActive: boolean;
  visible: boolean;
  /** `BrowserWindow.isFocused()`: the key window as AppKit sees it. */
  focused: boolean;
  /** `BrowserWindow.getFocusedWindow()?.id`, or null when no app window is key. */
  focusedWindow: number | null;
  /** `BrowserWindow.isFocusable()`; null where Electron has none (Linux). */
  focusable: boolean | null;
  /** `webContents.isFocused()`. */
  pageFocused: boolean;
  /** macOS `did-become-active` / `did-resign-active`; null before the first one. */
  appActive: boolean | null;
  /** `cardActivatesApp` allowed `app.focus({ steal })`. */
  activated: boolean;
  /**
   * The app's other windows that kept a card panel from activating the app (`cardWindowsAway`):
   * shown on one Space and not known to be on this one.
   */
  away: number;
  /** Shown first as a fresh card is (`cardShowsFirst`). */
  showedFirst: boolean;
  /** The app was kept active for a keyboard choice (`cardActivation` `keep`). */
  kept?: boolean;
  /** The app was activated with an anchor on this Space (`cardActivation` `anchor`). */
  anchored?: boolean;
  /**
   * The card was the key window right after it asked (`makeKey`, before any activation landed):
   * `focused` is read 300 ms later, so `key:true` with `focused:false` means something took the
   * keys back meanwhile. Absent on lines that are not an ask's.
   */
  key?: boolean;
  /** What making it key took (`cardKeyVia`). */
  keyVia?: CardKeyVia;
  /**
   * What kind of window each of `away` is (`cardAwayKinds`): the big office, a built-in terminal
   * window, the settings… — kinds only, never a title or what a window shows.
   */
  awayKinds?: Record<string, number>;
}

/**
 * Whether a focus that did not take is tried once more: the person asked for the keys (`steal`),
 * the card is still on screen, and either no window of the app became key, or the card did while
 * the app is not active (macOS then still sends the keys to the app in front: the cursor blinks in
 * the card and the letters land in the terminal behind it, #486). Another of the app's windows
 * being key means the person moved there: left alone. `left`: since asking, the card lost the
 * focus or the app stopped being active — the focus took and the person went to another app,
 * which is never taken back.
 */
export function cardFocusRetry(
  state: CardFocusState,
  steal: boolean,
  quiet: boolean,
  left = false,
  /**
   * The key window is the quick switch whose keyboard choice this is, still standing: it keeps
   * the keys until the card has them, so it is no sign of the person moving there.
   */
  switchKey = false,
) {
  if (!steal || quiet || left || !state.visible) return false;
  if (state.focusedWindow !== null && state.focusedWindow !== state.window && !switchKey)
    return false;
  return !state.focused || state.appActive === false;
}

/**
 * macOS: whether a card asked for the keys should read again which Space the app's windows are on
 * (desktop/spaces.ts `refreshSpaces`) before giving up on activating the app: it was asked for
 * (`steal`), the app is not known to be active, and activating was held back only because some
 * other window might be on another Space. Every window counts as maybe elsewhere from the first
 * Space change on, so without reading again a card could never activate the app (and take the
 * keys) once the person had switched Spaces, even back.
 */
export function cardReadsSpaces(card: {
  platform: NodeJS.Platform;
  steal: boolean;
  quiet: boolean;
  activated: boolean;
  away: number;
  appActive: boolean | null;
}) {
  return (
    card.platform === 'darwin' &&
    card.steal &&
    !card.quiet &&
    !card.activated &&
    card.away > 0 &&
    card.appActive !== true
  );
}

/**
 * One line of the card focus log: the event and window state only — never a colleague, a name,
 * a path or text typed.
 */
export function cardFocusLine(
  event:
    | CardAsk
    | 'retry'
    | 'recheck'
    | 'keys'
    | 'read'
    | 'anchor'
    | 'anchor-yank'
    /** A press elsewhere on a card that was not key (`CardWindows.key`). */
    | 'tap',
  at: number,
  state: CardFocusState | null,
  extra: {
    keys?: number;
    window?: number;
    read?: CardSpacesRead;
    /** A keyboard ask (the quick switch, #466). */
    via?: CardAsk;
    /** The reading was the quick switch window's own, not a card's. */
    switchWindow?: boolean;
    /** What came of an anchor (#510), and the kinds of windows that called for it. */
    anchor?: CardAnchorOutcome;
    awayKinds?: Record<string, number>;
    /** A `tap`: what making the card key took, and whether the app was active. */
    keyVia?: CardKeyVia;
    appActive?: boolean | null;
  } = {},
) {
  return `${JSON.stringify({ t: new Date(at).toISOString(), event, ...extra, ...(state ?? {}) })}\n`;
}

/** The focus log is kept short: past `max` bytes it starts again (the previous kept as `.1`). */
export function cardFocusLogRolls(size: number, max = 256 * 1024) {
  return size >= max;
}

/**
 * Why a card's ask for the keys no longer stands (desktop/card-windows.ts `moot`), or null while it
 * does: another ask came since (`asked-again`), the person left (`left`: the card lost the focus,
 * the app stopped being active, the Space changed or another app came to the front), another of
 * the app's windows is key (`other-key`), or — a press on macOS — the pointer is off the card
 * (`pointer-off`).
 */
export type CardMoot = 'asked-again' | 'left' | 'other-key' | 'pointer-off';

export function cardMoot(card: {
  current: boolean;
  left: boolean;
  otherKey: boolean;
  /** A press on macOS: it stands only while the pointer is on the card. */
  press: boolean;
  pointerOn: boolean;
}): CardMoot | null {
  if (!card.current) return 'asked-again';
  if (card.left) return 'left';
  if (card.otherKey) return 'other-key';
  if (card.press && !card.pointerOn) return 'pointer-off';
  return null;
}

/**
 * What one reading of the window server (desktop/spaces.ts `readSpaces`) did for a card held back
 * from activating the app (`activateOnceRead`): the ask no longer stood (a `CardMoot`; a Space
 * change while reading, which also drops the list, is `left`); `unread` — it could not be read; `active` — the app was active by then; `hidden` — the card was gone;
 * `away` — another window of the app is on another Space indeed; `activated` — it asked macOS to
 * activate the app.
 */
export type CardReadOutcome = 'unread' | CardMoot | 'active' | 'hidden' | 'away' | 'activated';

export function cardReadOutcome(card: {
  listed: boolean;
  moot: CardMoot | null;
  appActive: boolean | null;
  visible: boolean;
  activates: boolean;
}): CardReadOutcome {
  // The ask no longer standing comes first: a Space change while reading also drops the list.
  if (card.moot) return card.moot;
  if (!card.listed) return 'unread';
  if (card.appActive === true) return 'active';
  if (!card.visible) return 'hidden';
  return card.activates ? 'activated' : 'away';
}

/**
 * One reading of the window server for the focus log (#486): how it went and what it led to — never
 * a window title or owner. `windows`: how many of the app's windows it listed on screen.
 */
export interface CardSpacesRead {
  outcome: CardReadOutcome;
  /** `ok`, or why the reading failed (desktop/spaces.ts `SpacesReading.error`). */
  status: string;
  ms: number;
  windows: number | null;
  /** Taken a moment before, as the pointer came onto the card (`recentSpaces`), not by this ask. */
  cached?: boolean;
}

/**
 * One way of making a card the key window (desktop/card-windows.ts `makeKey`): `focus`
 * (`BrowserWindow.focus()`, AppKit's `makeKeyAndOrderFront`), then — a card panel still not key —
 * `reorder`: ordered in front again first (`showInactive()`, `orderFrontRegardless`), then focused.
 */
export type CardKeyStep = 'focus' | 'reorder';

/**
 * The next step to make a card the key window, or null when there is none to take. Never depends
 * on the app being active, nor on where its other windows are (#386, #444, #510 hold back the
 * app's activation only): a card panel is a non-activating window, key and taking the keys while
 * another app stays active — the focus log shows keys reaching key panels with `appActive:false`
 * as often as with the app active. A panel already key is left alone (focusing it again only
 * reorders it, and once took the keys away, #556) unless `refocus`: then it is focused once as
 * before. Not in a quiet run, nor for a hidden card.
 */
export function cardKeyNext(card: {
  key: boolean;
  tried: readonly CardKeyStep[];
  panel: boolean;
  /**
   * Focused once even when key: a card in its own window (an ordinary window, whose `focus()`
   * also asks macOS to activate the app), or a card the app is being activated for just now
   * (AppKit gives an app being activated's keys to the window focused last).
   */
  refocus: boolean;
  visible: boolean;
  quiet: boolean;
}): CardKeyStep | null {
  if (card.quiet || !card.visible) return null;
  if (card.key && (!card.refocus || card.tried.length)) return null;
  if (!card.tried.includes('focus')) return 'focus';
  if (card.panel && !card.tried.includes('reorder')) return 'reorder';
  return null;
}

/**
 * What making a card key took, for the focus log: it was key already (`already`), `focus()` made
 * it key (`focus`), it took ordering it in front again (`reorder`), or it is still not key
 * (`failed`) — then AppKit refused it the keys, whatever the app's activation.
 */
export type CardKeyVia = 'already' | 'focus' | 'reorder' | 'failed';

export function cardKeyVia(key: boolean, tried: readonly CardKeyStep[]): CardKeyVia {
  if (!key) return 'failed';
  return tried.at(-1) ?? 'already';
}

/** An edit command a card's page runs itself (`webContents.copy()` and the like). */
export type CardEditCommand = 'copy' | 'paste' | 'cut' | 'selectAll' | 'undo' | 'redo';

/**
 * macOS: the edit shortcut (⌘C, ⌘V, ⌘X, ⌘A, ⌘Z, ⇧⌘Z) a card window runs itself, or null to leave
 * the key alone. With the app active the menu bar's Edit menu runs them (null). With it not
 * active — a card panel key while another app stays in front, as it may be (`cardKeyNext`) —
 * macOS shows that app's menu bar and never offers the key to this app's Edit menu, so the
 * shortcut did nothing in the card: it is run on the page instead, and the key kept from the menu
 * (`preventDefault`), so it never runs twice. Layout-independent where it matters: `code` is the
 * physical key, `key` what it types. Never while an input method is composing.
 */
export function cardEditCommand(
  input: {
    type: string;
    key: string;
    code: string;
    meta: boolean;
    control: boolean;
    alt: boolean;
    shift: boolean;
    isComposing?: boolean;
  },
  app: { platform: NodeJS.Platform; active: boolean | null },
): CardEditCommand | null {
  if (app.platform !== 'darwin' || app.active === true) return null;
  if (input.type !== 'keyDown' || input.isComposing) return null;
  if (!input.meta || input.control || input.alt) return null;
  // A key typing ASCII or any Latin letter is what it types (a Dvorak ⌘J stays ⌘J, its ⌘; on the
  // Z key is no undo, a BÉPO ⌘à on the X key no cut); one typing another script (a Korean 2-set
  // ⌘ㅊ, Cyrillic ⌘с) is taken by its physical key.
  const key = input.key.toLowerCase();
  const ascii = /^[\x20-\x7e]$/.test(key);
  const script =
    [...key].length === 1 && !ascii && /^\p{L}$/u.test(key) && !/\p{Script=Latin}/u.test(key);
  const is = (letter: string) =>
    ascii ? key === letter : script && input.code === `Key${letter.toUpperCase()}`;
  if (is('z')) return input.shift ? 'redo' : 'undo';
  if (input.shift) return null;
  if (is('c')) return 'copy';
  if (is('v')) return 'paste';
  if (is('x')) return 'cut';
  if (is('a')) return 'selectAll';
  return null;
}
