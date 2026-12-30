import { app, BrowserWindow, nativeTheme, screen, type WebContents } from 'electron';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import type { CardTarget, CardWindowState } from '../src/shared/types.js';
import type { OpenCard } from '../src/shared/notify-reply.js';
import {
  CARD_MIN,
  CARD_SIZE,
  readCardSize,
  clampInto,
  type Point,
  type Rect,
} from '../src/shared/dock-geometry.js';
import {
  cardActivatesApp,
  cardAwayKinds,
  cardWindowsAway,
  cardFloats,
  cardLeftBehind,
  cardOwnWindow,
  cardPinOfAction,
  mediaSourceWindow,
  popupBounds,
  readCardPosition,
  readPinnedCards,
  type CardPin,
  type OtherAppWindow,
  type PinnedCard,
} from '../src/shared/card-windows.js';
import { floatLayer } from '../src/shared/popup-window.js';
import {
  cardBriefAround,
  cardBriefAside,
  cardBriefChat,
  cardBriefFit,
  cardBriefMinWidth,
  cardBriefOpen,
  cardBriefPlaceable,
  cardBriefResize,
  sameRect,
  type CardBrief,
} from '../src/shared/card-brief.js';
import {
  cardActivation,
  cardEditCommand,
  cardFocusLine,
  cardFocusRetry,
  cardKeyNext,
  cardKeyVia,
  cardMoot,
  cardReadOutcome,
  cardReadsSpaces,
  cardRevealSteals,
  cardShowsFirst,
  type CardAsk,
  type CardFocusState,
  type CardKeyStep,
  type CardKeyVia,
  type CardOrigin,
  type CardReadOutcome,
  type CardSpacesRead,
} from '../src/shared/card-focus.js';
import { writeCardFocusLog } from './card-focus-log.js';
import { m } from '../src/shared/i18n/index.js';
import { CardSizeMemory } from './card-size.js';
import { quiet } from './quiet.js';
import {
  foregroundChanges,
  lastSpacesReading,
  onThisSpace,
  readSpaces,
  recentSpaces,
  recentSpacesReading,
  spaceGeneration,
  type SpacesReading,
  watchSpaces,
} from './spaces.js';
import {
  CARD_TRAFFIC_LIGHTS,
  cardWindowStyle,
  dropAppMenu,
  type CardMaterial,
} from './window-style.js';
import {
  activateAnchored,
  cardAnchorShown,
  cardAnchorsNow,
  isCardAnchor,
  watchCardAnchor,
} from './card-anchor.js';
import { tagWindow, windowKind } from './window-kinds.js';

export type { CardMaterial };

interface Entry {
  window: BrowserWindow;
  target: CardTarget | null;
  /**
   * How it is kept (`CardPin`): the replaceable preview, pinned, pinned on top, or in its own app
   * window. Its own window or a card panel is fixed when the window is made (`cardOwnWindow`).
   */
  pin: CardPin;
  /** Kept open: not the replaceable preview. */
  readonly pinned: boolean;
  /**
   * Something typed in it is not saved, as its page says (`unsaved`). Meanwhile it stays where it
   * is, as if pinned: never turned to another colleague, nor put away by itself (#574).
   */
  unsaved: boolean;
  /** Left for something else while `unsaved`: goes by itself once that is saved or given up. */
  held: boolean;
  shownAt: number;
  askedAt: number;
  /**
   * The last ask came from the keyboard (the quick switch's choice, #466), with what the person
   * was doing then: a slow load still gives it the keys unless they left since.
   */
  keyboard?: KeyboardAsk & { mark: AskMark };
  dialogs: number;
  placed: { width: number; height: number };
  openingBounds?: Rect;
  /** Brought back at start: shown without taking the focus from what the person is doing. */
  restored?: boolean;
  /** How the window was made, for the focus log. */
  origin: CardOrigin;
  /**
   * Shown once by `show()`, as a freshly opened card is. A restored card is only shown inactive
   * until the person presses into it (`cardShowsFirst`).
   */
  shownActive: boolean;
  /** Keys that reached the page (`before-input-event`), for the focus log. */
  keys: number;
  /** Times the card lost the focus, so a focus retry never takes it back after the person left. */
  blurs: number;
  /** The focus log's follow-up for the last press (keys counted after it). */
  focusCheck?: ReturnType<typeof setTimeout>;
  /** A restored card's saved spot, kept until the person moves or resizes it. */
  savedBounds?: Rect;
  /** The session brief open from this card (#500): beside it (the window grew) or over it. */
  brief?: CardBrief;
  /** With `savedBounds`: the brief as it was saved, written back with them. */
  savedBrief?: CardBrief;
  /**
   * Where the app last put the card itself (not its brief): a move or resize that leaves it there
   * (the brief opening or closing beside it) is not the person moving the card.
   */
  chatAt?: Rect;
  /** The window's width the brief takes beside the card (`cardBriefAside`). */
  readonly aside: number;
  hide?: ReturnType<typeof setTimeout>;
  drag?: ReturnType<typeof setInterval>;
  /**
   * The card's window before it moved to this one (`transfer`) and whose card moved: it goes once
   * this one shows (`cardLeftBehind`).
   */
  replaces?: { entry: Entry; id: string };
}

/**
 * One replaceable preview, plus independent, explicitly pinned colleague windows (each pinned as
 * an ordinary window, on top, or taken out into an app window of its own). Pinned cards are
 * written down as they change, and come back where they were when the app starts again
 * (`restore`).
 */
export class CardWindows {
  private entries = new Set<Entry>();
  private preview: Entry | null = null;
  private position: Point | null;
  private sizes: CardSizeMemory;
  private writes: Promise<unknown> = Promise.resolve();
  /** The app is quitting: its windows closing is not the person closing pinned cards. */
  private quitting = false;
  /**
   * Pinned cards from the last run whose colleague is not in the office yet (a federated peer
   * still connecting, a collector still reading): kept in the file and tried again as snapshots
   * arrive, until `giveUp`.
   */
  private pending: PinnedCard[] | null = null;
  private resizeWrite?: ReturnType<typeof setTimeout>;
  /** The last time any card asked for the keys: an earlier ask's later steps are moot. */
  private asked?: FocusAttempt;

  constructor(
    private options: {
      index: string;
      preload: string;
      dir: string;
      secure: (window: BrowserWindow) => void;
      watch: (window: BrowserWindow) => void;
      /** A window that counts as "still here" for a preview card (its mini terminal window). */
      companion?: () => boolean;
      /**
       * macOS: the glass the card sits on. `under-window` is nearly solid grey; with the
       * person's own glass level (Settings › 글자와 색) cards take the clearer `popover` glass,
       * which lets the colours behind bleed through as the window moves.
       */
      material?: () => CardMaterial;
    },
  ) {
    // Whether the big office is on the Space on screen, for activating the app (`focus`).
    watchSpaces();
    // Whether the app is active, for the focus log (macOS only).
    app.on('did-become-active', () => (appActive = true));
    app.on('did-resign-active', () => {
      appActive = false;
      appResigns++;
    });
    // The anchor goes as the app stops being active or the Space changes (#510).
    watchCardAnchor();
    this.position = readCardPosition(this.read('card-position.json'));
    this.sizes = new CardSizeMemory(
      readCardSize(this.read('card-size.json')) ?? CARD_SIZE,
      (size) =>
        void this.save('card-size.json', size).catch((error) => console.error('Card size:', error)),
      process.platform,
    );
  }

  private read(file: string): unknown {
    try {
      return JSON.parse(readFileSync(path.join(this.options.dir, file), 'utf8'));
    } catch {
      return null;
    }
  }

  private save(file: string, value: unknown) {
    const write = async () => {
      await mkdir(this.options.dir, { recursive: true, mode: 0o700 });
      const dest = path.join(this.options.dir, file);
      await writeFile(`${dest}.tmp`, JSON.stringify(value), { mode: 0o600 });
      await rename(`${dest}.tmp`, dest);
    };
    const next = this.writes.then(write);
    this.writes = next.catch(() => {});
    return next;
  }

  /** Writes down the pinned cards as they are now, for the next start. */
  private rememberPinned() {
    if (this.quitting) return;
    // Pins from the last run not brought back yet (setting off, screen sharing, a colleague still
    // missing) are kept, never overwritten by this run's.
    this.pending ??= readPinnedCards(this.read('pinned-cards.json'));
    const open: PinnedCard[] = [...this.entries].flatMap((e) =>
      e.pin === 'off' || !e.target || e.window.isDestroyed()
        ? []
        : [
            {
              target: { id: e.target.id },
              pin: e.pin,
              // Where it was saved until the person moves it: a card pulled onto the screen with
              // a display missing goes back there once the display returns.
              bounds: e.savedBounds ?? e.window.getBounds(),
              ...((e.savedBounds ? e.savedBrief : e.brief)
                ? { brief: e.savedBounds ? e.savedBrief : e.brief }
                : {}),
            },
          ],
    );
    // Cards still waiting for their colleague stay written down too.
    const waiting = (this.pending ?? []).filter(
      (c) => !open.some((o) => o.target.id === c.target.id),
    );
    const cards = [...open, ...waiting];
    void this.save('pinned-cards.json', { v: 1, cards }).catch((error) =>
      console.error('Pinned cards:', error),
    );
  }
  /**
   * Opens again the cards pinned when the app last ran, where they were, without taking the
   * focus. A colleague the office no longer has (`exists`) stays closed; one moved to the lounge
   * or the archive still comes back, as the person pinned it.
   */
  restore(exists: (id: string) => boolean) {
    this.pending ??= readPinnedCards(this.read('pinned-cards.json'));
    if (!this.pending.length) return;
    const due = this.pending;
    this.pending = [];
    let opened = 0;
    for (const card of due) {
      if ([...this.entries].some((e) => e.pinned && e.target?.id === card.target.id)) continue;
      if (!exists(card.target.id)) {
        this.pending.push(card);
        continue;
      }
      // The display the card itself is on, not the one its brief reached over to.
      const area = screen.getDisplayMatching(cardBriefChat(card.bounds, card.brief)).workArea;
      // The card is fitted to the screen as it is now, and its brief placed afresh beside it (a
      // smaller display may leave room on the other side only, or on neither).
      const placed = card.brief ? cardBriefFit(card.bounds, card.brief, area, placeable()) : null;
      const bounds = placed?.bounds ?? clampInto(card.bounds, area);
      // A restored card is pinned from the start (in its own window again when it was), never the
      // replaceable preview. One in its own window opens on the current desktop: Electron cannot
      // put a window back on the Space it was on.
      const e = this.create(bounds, card.pin, 'restored');
      // The brief opens again beside the card as it was (the saved bounds hold both); the card
      // page closes it if this colleague no longer has one.
      if (placed) this.placeBrief(e, placed.brief, bounds, { place: false, remember: false });
      e.chatAt = cardBriefChat(bounds, placed?.brief);
      e.restored = true;
      e.savedBounds = card.bounds;
      e.savedBrief = card.brief;
      e.target = { id: card.target.id };
      opened++;
    }
    if (opened) this.rememberPinned();
  }
  /**
   * The person moved or resized a pinned card: remember where once it settles. `moved: false`
   * when only its brief opened or closed beside it: a restored card's saved spot stays.
   */
  private rememberSoon(e: Entry, moved = true) {
    if (this.quitting) return;
    if (moved) {
      e.savedBounds = undefined;
      e.savedBrief = undefined;
    }
    clearTimeout(this.resizeWrite);
    this.resizeWrite = setTimeout(() => {
      this.resizeWrite = undefined;
      this.rememberPinned();
    }, 300);
  }
  /** Whether some pinned cards from the last run still wait for their colleague. */
  restoring() {
    return this.pending === null || this.pending.length > 0;
  }
  /** Long enough: colleagues still missing are gone, and their cards with them. */
  giveUp() {
    if (!this.pending?.length) return;
    this.pending = [];
    this.rememberPinned();
  }

  /** The colleagues whose card the person has open to look at: one they left (`away`) is not. */
  shown() {
    return [...this.entries]
      .filter((e) => e.target && !e.window.isDestroyed() && e.window.isVisible() && !this.away(e))
      .map((e) => e.target!.id);
  }
  /** Still on screen only for its unsaved words, until the person is back in it. */
  private away(e: Entry) {
    return e.held && !e.window.isFocused();
  }
  /** Which window shows whose card now, and whether it is being used (#575: its chat box). */
  openCards(): OpenCard[] {
    return [...this.entries]
      .filter((e) => e.target && !e.window.isDestroyed() && e.window.isVisible())
      .map((e) => ({
        window: e.window.webContents.id,
        card: e.target!.id,
        focused: e.window.isFocused(),
      }));
  }
  /** The colleague whose card has the keys now, or null. */
  focused() {
    return this.openCards().find((c) => c.focused)?.card ?? null;
  }
  windows() {
    return [...this.entries].map((e) => e.window).filter((w) => !w.isDestroyed());
  }
  /** The glass choice changed: every card swaps its material in place. */
  setMaterial(material: CardMaterial) {
    if (process.platform !== 'darwin') return;
    for (const w of this.windows()) w.setVibrancy(material);
  }
  private entry(sender: WebContents) {
    return [...this.entries].find(
      (e) => !e.window.isDestroyed() && e.window.webContents === sender,
    );
  }
  owns(sender: WebContents) {
    return !!this.entry(sender);
  }
  private require(sender: WebContents) {
    const e = this.entry(sender);
    if (!e) throw new Error(m().desktop.untrustedWindow);
    return e;
  }
  state(sender: WebContents): CardWindowState {
    const e = this.require(sender);
    // The card's own spot: a brief open on its left is not where the card is.
    const at = cardBriefChat(e.window.getBounds(), e.brief);
    return {
      pinned: e.pinned,
      pin: e.pin,
      away: this.away(e),
      target: e.target,
      positionRemembered:
        !!this.position && (!e.pinned || (at.x === this.position.x && at.y === this.position.y)),
      brief: e.brief ?? null,
      briefBeside: placeable(),
    };
  }
  private states() {
    for (const e of this.entries)
      if (!e.window.isDestroyed())
        e.window.webContents.send('office:card-state', this.state(e.window.webContents));
  }
  /**
   * The preview floats over other apps (it closes as soon as they take focus), and so does a card
   * pinned on top; a plain pinned card and a card in its own window are ordinary windows
   * (`cardFloats`), the latter on the one desktop it is on. A quiet run layers for real: its
   * windows are invisible and click-through (desktop/quiet.ts).
   */
  private layer(window: BrowserWindow, pin: CardPin) {
    if (window.isDestroyed()) return;
    const layer = floatLayer(cardFloats(pin));
    window.setAlwaysOnTop(layer.alwaysOnTop, layer.level);
    window.setVisibleOnAllWorkspaces(layer.allSpaces, {
      visibleOnFullScreen: layer.allSpaces,
      skipTransformProcessType: true,
    });
  }
  /**
   * The card's page: something typed in it is not saved (src/lib/unfinished.ts), or no longer. One
   * the person has left since goes then, as it would have when they left.
   */
  unsaved(sender: WebContents, on: boolean) {
    const e = this.require(sender);
    e.unsaved = on;
    if (!on && e.held && !e.window.isFocused()) this.blurred(e);
  }
  /** Puts away a card the person did not close themselves; one with `unsaved` words stays. */
  private putAway(e: Entry) {
    if (e.unsaved) this.hold(e);
    else this.hide(e);
  }
  /** Keeps a card with `unsaved` words where it is: other windows may cover it, as a pinned one. */
  private hold(e: Entry) {
    this.cancelHide(e);
    e.held = true;
    this.layer(e.window, 'pinned');
    this.states();
  }
  /** The preview makes room for another card: gone, or left where it is with `unsaved` words. */
  private makeRoom(e: Entry) {
    if (e.unsaved) {
      this.stopDrag(e);
      this.preview = null;
      this.hold(e);
      return;
    }
    this.hide(e);
    e.window.destroy();
  }
  private cancelHide(e: Entry) {
    if (e.hide) clearTimeout(e.hide);
    e.hide = undefined;
  }
  /**
   * Gives the card the keyboard. `steal` (asked just now, not a late load or a closed sheet) lets
   * it activate the app first (`cardActivatesApp`): always for a card in its own window, and for a
   * card panel when that cannot leave this Space for the big office's (opened from the desk panel
   * with the big office hidden). A panel made key without it only blinks its cursor while the
   * keys go to the app in front.
   */
  private focus(e: Entry, steal = true, why: CardAsk | null = null, ask?: KeyboardAsk) {
    if (e.window.isDestroyed()) return;
    if (quiet) return;
    // A card in its own window may be minimized to the Dock or taskbar: brought back first.
    if (e.window.isMinimized()) e.window.restore();
    // Where the windows are, as the window server said a moment ago when the pointer came onto
    // the card (`warm`) or the quick switch opened, else as known.
    const others = otherWindows(e.window, recentSpaces());
    // A keyboard choice from the quick switch while the app is active keeps it active (`keep`):
    // the switch window had the keys on this Space, so nothing can move the screen.
    const activation = cardActivation({
      platform: process.platform,
      steal,
      quiet,
      why,
      activates: cardActivatesApp(e.pin, others),
      appActive: appKitActive(),
      anchors: cardAnchorsNow(),
    });
    // An anchor (#510) waits for the window server to list it: activated once the ask stands
    // (`anchor`), counted as activated only then.
    const activated = activation === 'activate' || activation === 'keep';
    if (activation === 'activate') this.noteCached(e, others, why);
    if (activated) app.focus({ steal: true });
    // A card only shown inactive so far (restored, or brought back with its colleague) is shown
    // now as a fresh card is in `revealEntry`, so it takes the keys the same way (#456).
    const showedFirst = cardShowsFirst({
      steal,
      shownActive: e.shownActive,
      visible: e.window.isVisible(),
      quiet,
    });
    if (showedFirst) this.showActive(e);
    // The card is made key whatever came of activating the app: a card panel takes the keys with
    // another app in front (`cardKeyNext`).
    const keyVia = this.makeKey(e, activated);
    const attempt: FocusAttempt = {
      why,
      steal,
      activated,
      showedFirst,
      blurs: e.blurs,
      resigns: appResigns,
      space: spaceGeneration(),
      foreground: foregroundChanges(),
      away: cardWindowsAway(others),
      awayKinds: cardAwayKinds(others),
      kept: activation === 'keep',
      ask,
      key: e.window.isFocused(),
      keyVia,
    };
    this.asked = attempt;
    if (activation === 'anchor') this.anchor(e, attempt);
    // Held back only because another window might be on another Space (as every window may, from
    // the first Space change on): read where they are, and activate as soon as none is elsewhere —
    // before the person's first keys, which would otherwise go to the app in front. An anchor
    // under way reads already.
    else this.activateOnceRead(e, attempt, others);
    if (why) this.checkFocus(e, why, attempt);
  }
  /**
   * Makes the card the key window (`cardKeyNext`): focused, and a card panel still not key ordered
   * in front again and focused once more; then its page takes the focus. Never activates the app
   * by itself and never waits for it: the Space rules (#386, #444, #510) hold back activation
   * only, never the keys of a card panel, which reach it while another app stays active.
   * `activating`: the app is being activated for this ask (`cardKeyNext` `refocus`).
   */
  private makeKey(e: Entry, activating = false): CardKeyVia {
    const tried: CardKeyStep[] = [];
    const panel = !cardOwnWindow(e.pin);
    for (;;) {
      const step = cardKeyNext({
        key: e.window.isFocused(),
        tried,
        panel,
        refocus: !panel || activating,
        visible: e.window.isVisible(),
        quiet,
      });
      if (!step) break;
      tried.push(step);
      if (step === 'reorder') e.window.showInactive();
      e.window.focus();
    }
    e.window.webContents.focus();
    return cardKeyVia(e.window.isFocused(), tried);
  }
  /**
   * A press on a card panel outside a text box (a chat bubble to select and copy, the header): a
   * panel that is not the key window is made key (`makeKey`), with no activation and no anchor — so the
   * keys (⌘C on the selection) reach it while another app stays active. Logged as a `tap` line
   * only when the card was not key.
   */
  key(sender: WebContents) {
    const e = this.require(sender);
    // A card in its own window is an ordinary window: macOS gives it the keys on a click (and
    // focusing it would activate the app).
    if (quiet || cardOwnWindow(e.pin) || e.window.isDestroyed() || e.window.isFocused()) return;
    // A preview's pending dismissal stays: it checks the focus when it fires, so a card made key
    // stays, and one AppKit refused (no blur to come) still goes.
    const keyVia = this.makeKey(e);
    writeCardFocusLog(
      cardFocusLine('tap', Date.now(), null, {
        window: e.window.id,
        keyVia,
        appActive: active(),
      }),
    );
  }
  /**
   * Activates the app for a card with the anchor (#510): another window of the app may be on
   * another Space, so an ordinary window of the app is put on the Space on screen first and, once
   * the window server lists it there and the ask still stands, the card made key and the app
   * activated (desktop/card-anchor.ts), so macOS stays on this Space. Logged as an `anchor` line.
   */
  private anchor(e: Entry, attempt: FocusAttempt) {
    // A keyboard choice put away meanwhile no longer stands either (as for `checkFocus`).
    const stands = () => !this.mootReason(e, attempt) && !askGone(e, attempt);
    const clear = (listed: Set<number>) => cardActivatesApp(e.pin, otherWindows(e.window, listed));
    attempt.pending = activateAnchored(e.window, stands, clear).then(
      ({ outcome, activated, anchor }) => {
        attempt.pending = undefined;
        if (activated) attempt.activated = true;
        if (anchor) attempt.anchored = true;
        if (e.window.isDestroyed()) return;
        writeCardFocusLog(
          cardFocusLine('anchor', Date.now(), null, {
            window: e.window.id,
            anchor: outcome,
            ...(attempt.why === 'switch' ? { via: 'switch' as const } : {}),
          }),
        );
        if (!activated) return;
        if (anchor) this.noteAnchor(e, anchor);
        e.window.webContents.focus();
      },
    );
  }
  /** The card smoke, which asks for it, gets where the anchor was put (`agentOfficeCardAnchor`). */
  private noteAnchor(e: Entry, anchor: BrowserWindow) {
    const probe = globalThis as {
      agentOfficeCardReadProbe?: boolean;
      agentOfficeCardAnchor?: unknown;
    };
    if (!probe.agentOfficeCardReadProbe) return;
    probe.agentOfficeCardAnchor = {
      id: anchor.id,
      number: mediaSourceWindow(anchor.getMediaSourceId()),
      bounds: anchor.getBounds(),
      visible: cardAnchorShown(),
      allSpaces: anchor.isVisibleOnAllWorkspaces(),
      focusable: anchor.isFocusable(),
      card: mediaSourceWindow(e.window.getMediaSourceId()),
      cardKey: e.window.isFocused(),
    };
  }
  /**
   * Activates the app for `attempt` once the window server says no other window of the app is on
   * another Space (`readSpaces`), when that alone held it back (`cardReadsSpaces`) and the ask
   * still stands then.
   */
  private activateOnceRead(
    e: Entry,
    attempt: FocusAttempt,
    others: OtherAppWindow[],
    again = false,
  ) {
    const reads = cardReadsSpaces({
      platform: process.platform,
      steal: attempt.steal,
      quiet,
      // A retry asks again even when the first activation was asked for: it did not take.
      activated: attempt.activated && !again,
      away: cardWindowsAway(others),
      appActive: active(),
    });
    if (!reads) return;
    void readSpaces().then((listed) => {
      if (e.window.isDestroyed()) return;
      const now = listed ? otherWindows(e.window, listed) : others;
      if (listed) {
        attempt.away = cardWindowsAway(now);
        attempt.awayKinds = cardAwayKinds(now);
      }
      const outcome = cardReadOutcome({
        listed: !!listed,
        moot: this.mootReason(e, attempt),
        appActive: active(),
        visible: e.window.isVisible(),
        activates: cardActivatesApp(e.pin, now),
      });
      // Noted first: the smoke checks which reading the activation went by.
      this.noteRead(e, outcome, now, lastSpacesReading(), attempt.why);
      if (outcome !== 'activated') return;
      attempt.activated = true;
      app.focus({ steal: true });
      e.window.focus();
      e.window.webContents.focus();
    });
  }
  /**
   * The app is activated for a card on a reading taken a moment before (`recentSpaces`, as the
   * pointer came onto it): logged like a reading of its own, so the log tells it from an
   * activation that needed no reading. Nothing when no such reading was used.
   */
  private noteCached(e: Entry, others: OtherAppWindow[], why: CardAsk | null) {
    const reading = recentSpacesReading();
    if (recentSpaces()) this.noteRead(e, 'activated', others, reading, why, true);
  }
  /**
   * Logs what a reading of the window server did for a card (#486): whether it could be read, and
   * if so why it did or did not activate the app — so a card that still sends the keys elsewhere
   * says why. The card smoke, which asks for it, gets a window snapshot too (`agentOfficeCardRead`).
   */
  private noteRead(
    e: Entry,
    outcome: CardReadOutcome,
    others: OtherAppWindow[],
    reading: SpacesReading | null,
    /** The ask the reading was for (not whichever ask came last). */
    why: CardAsk | null,
    cached = false,
  ) {
    const read: CardSpacesRead = {
      outcome,
      status: reading?.status ?? 'none',
      ms: reading?.ms ?? 0,
      windows: reading?.ids?.length ?? null,
      ...(cached ? { cached } : {}),
    };
    writeCardFocusLog(
      cardFocusLine('read', Date.now(), null, {
        window: e.window.id,
        read,
        ...(why === 'switch' ? { via: 'switch' as const } : {}),
      }),
    );
    // The window snapshot below is for the card smoke only (it asks for it), never a person's app.
    const probe = globalThis as {
      agentOfficeCardReadProbe?: boolean;
      agentOfficeCardRead?: unknown;
    };
    if (!probe.agentOfficeCardReadProbe) return;
    probe.agentOfficeCardRead = {
      ...read,
      away: cardWindowsAway(others),
      reading,
      // The app's other windows by window-server number, against what the reading listed.
      windows: BrowserWindow.getAllWindows()
        .filter((w) => w !== e.window && !w.isDestroyed() && !isCardAnchor(w))
        .map((w) => ({
          kind: windowKind(w) ?? 'other',
          number: mediaSourceWindow(w.getMediaSourceId()),
          visible: w.isVisible(),
          allSpaces: w.isVisibleOnAllWorkspaces(),
        })),
      card: mediaSourceWindow(e.window.getMediaSourceId()),
      pointerOn: pointerOn(e.window),
      cursor: screen.getCursorScreenPoint(),
      bounds: e.window.getBounds(),
    };
  }
  /**
   * Since `attempt`, the person left: the card lost the focus, the app stopped being active, the
   * screen moved to another Space, or another app came to the front.
   */
  private left(e: Entry, attempt: FocusAttempt) {
    return (
      e.blurs !== attempt.blurs ||
      appResigns !== attempt.resigns ||
      spaceGeneration() !== attempt.space ||
      foregroundChanges() !== attempt.foreground
    );
  }
  /**
   * macOS: the pointer came onto a card while the app is not active — a press may follow. Reads
   * where the app's windows are now, so the press can activate the app at once (`recentSpaces`)
   * instead of after the reading, when the person's first keys may already have gone to the app
   * in front.
   */
  warm(sender: WebContents) {
    const e = this.require(sender);
    if (process.platform !== 'darwin' || quiet || active() === true || recentSpaces(1000)) return;
    // Nothing a reading could change: a card in its own window activates the app anyway, and with
    // no other window shown on one Space (the big office hidden) a panel does too.
    if (cardOwnWindow(e.pin) || cardWindowsAway(otherWindows(e.window)) === 0) return;
    void readSpaces();
  }
  /**
   * `attempt` no longer stands: the person left, a card asked since (this one or another), or
   * another window of the app is key now.
   */
  private moot(e: Entry, attempt: FocusAttempt) {
    return this.mootReason(e, attempt) !== null;
  }
  /** Why `attempt` no longer stands (`cardMoot`), or null while it does. */
  private mootReason(e: Entry, attempt: FocusAttempt) {
    const key = BrowserWindow.getFocusedWindow();
    // macOS: a press stands only while the pointer is still on the card: a click back into the app
    // in front (no blur, no change of app) leaves it.
    const press = process.platform === 'darwin' && attempt.why === 'press';
    return cardMoot({
      current: this.asked === attempt,
      left: this.left(e, attempt),
      // The quick switch window that asked keeps the keys until this card has them: not the
      // person going to another window.
      otherKey: !!key && key !== e.window && !asker(attempt, key),
      press,
      pointerOn: press && pointerOn(e.window),
    });
  }
  private showActive(e: Entry) {
    e.window.show();
    e.shownActive = true;
  }
  private focusState(e: Entry, attempt: FocusAttempt): CardFocusState {
    return {
      window: e.window.id,
      origin: e.origin,
      pin: e.pin,
      shownActive: e.shownActive,
      visible: e.window.isVisible(),
      focused: e.window.isFocused(),
      focusedWindow: BrowserWindow.getFocusedWindow()?.id ?? null,
      // Not on Linux.
      focusable: process.platform === 'linux' ? null : e.window.isFocusable(),
      pageFocused: e.window.webContents.isFocused(),
      appActive: active(),
      activated: attempt.activated,
      away: attempt.away,
      showedFirst: attempt.showedFirst,
      ...(attempt.kept ? { kept: true } : {}),
      ...(attempt.anchored ? { anchored: true } : {}),
      ...(attempt.away > 0 ? { awayKinds: attempt.awayKinds } : {}),
      ...(attempt.key !== undefined ? { key: attempt.key } : {}),
      ...(attempt.keyVia ? { keyVia: attempt.keyVia } : {}),
    };
  }
  /**
   * Focus diagnostics (#456): right after the card asked for the keys, whether it became the key
   * window of an active app, tried once more when it did not (`cardFocusRetry`) — activating the
   * app again if nothing keeps it from it now — and read again shortly after (`recheck`); and a
   * few seconds later how many keys reached its page. Window state only, never what was typed.
   */
  private checkFocus(e: Entry, why: CardAsk, attempt: FocusAttempt) {
    const via = why === 'switch' ? { via: why } : {};
    clearTimeout(e.focusCheck);
    const keys = e.keys;
    // An anchor still under way (#510) is waited for: what it did is the first try.
    e.focusCheck = setTimeout(() => {
      // Not when another ask came meanwhile: that one has its own check.
      if (attempt.pending)
        void attempt.pending.then(() => {
          if (this.asked === attempt) check();
        });
      else check();
    }, 300);
    const check = () => {
      if (e.window.isDestroyed()) return;
      const state = this.focusState(e, attempt);
      writeCardFocusLog(cardFocusLine(why, Date.now(), state));
      // The card took the focus and the person then went elsewhere, or asked again since: not a
      // focus that failed.
      // A keyboard choice the person put away meanwhile is never retried (on any platform).
      const moot = this.moot(e, attempt) || askGone(e, attempt);
      const key = BrowserWindow.getFocusedWindow();
      if (cardFocusRetry(state, attempt.steal, quiet, moot, !!key && asker(attempt, key))) {
        // A key card in an app that is not active still sends the keys to the app in front: the
        // app has to become active, unless that could move the screen to another Space (#386) —
        // read where the windows are first when that alone holds it back.
        const others = otherWindows(e.window, recentSpaces());
        attempt.away = cardWindowsAway(others);
        attempt.awayKinds = cardAwayKinds(others);
        const activation = cardActivation({
          platform: process.platform,
          steal: true,
          quiet,
          why,
          activates: cardActivatesApp(e.pin, others),
          appActive: appKitActive(),
          anchors: cardAnchorsNow(),
        });
        // Anchored again, placed and checked afresh: the card may have moved since.
        if (activation === 'anchor') this.anchor(e, attempt);
        else if (activation !== 'none') {
          attempt.activated = true;
          attempt.kept = activation === 'keep';
          if (activation === 'activate') this.noteCached(e, others, why);
          app.focus({ steal: true });
        } else this.activateOnceRead(e, attempt, others, true);
        // A card panel still key is left as it is unless the app is being activated now (focusing
        // it again only reorders it): only the activation was tried again. One that is not key is
        // made key again, whatever came of the activation (`makeKey`).
        const activating = activation === 'activate' || activation === 'keep';
        if (cardOwnWindow(e.pin) || activating || !e.window.isFocused()) this.showActive(e);
        attempt.keyVia = this.makeKey(e, activating);
        attempt.key = e.window.isFocused();
        const after = this.focusState(e, attempt);
        writeCardFocusLog(cardFocusLine('retry', Date.now(), after, via));
        // Activation lands a moment later (`did-become-active`): whether it did. An anchor put
        // there again for this retry is waited for first, as for the first try.
        const recheck = () => {
          if (e.window.isDestroyed()) return;
          const again = this.focusState(e, attempt);
          writeCardFocusLog(cardFocusLine('recheck', Date.now(), again, via));
          this.countKeys(e, keys);
        };
        e.focusCheck = setTimeout(() => {
          if (attempt.pending)
            void attempt.pending.then(() => {
              if (this.asked === attempt) recheck();
            });
          else recheck();
        }, 300);
        return;
      }
      this.countKeys(e, keys);
    };
  }
  /** A few seconds on, how many keys reached the card's page since it asked for them. */
  private countKeys(e: Entry, keys: number) {
    e.focusCheck = setTimeout(() => {
      e.focusCheck = undefined;
      if (e.window.isDestroyed()) return;
      writeCardFocusLog(
        cardFocusLine('keys', Date.now(), null, { window: e.window.id, keys: e.keys - keys }),
      );
    }, 8000);
  }
  private revealEntry(e: Entry) {
    if (!e.target || e.window.isDestroyed()) return;
    this.cancelHide(e);
    e.window.webContents.send('office:card', e.target);
    e.window.webContents.send('office:card-state', this.state(e.window.webContents));
    e.shownAt = Date.now();
    const ask = e.keyboard;
    e.keyboard = undefined;
    const steal = cardRevealSteals({
      ms: Date.now() - e.askedAt,
      keyboard: !!ask,
      // Left since: another app, another Space, or the switch window lost the focus or was put
      // away while the card loaded (any platform).
      left: !!ask && (leftSince(ask.mark) || !ask.wanted()),
    });
    // A keyboard choice the person has left since is shown without taking the focus at all: no
    // `show()`, no window focus.
    const lapsed = !!ask && !steal;
    if (quiet || e.restored || lapsed) e.window.showInactive();
    else this.showActive(e);
    if (!e.restored && !lapsed) this.focus(e, steal, ask ? 'switch' : 'reveal', ask);
    if (ask) this.handOffWhenKey(e, ask, lapsed);
    // Shown without the focus for a choice the person left: a preview goes as on a blur (it
    // never had the focus, so no blur will come).
    if (lapsed) this.blurred(e);
    e.restored = false;
    // macOS can reposition a hidden panel while activating it.
    // Place an ordinary popup after activation; pinned cards keep their own position.
    if (e.openingBounds) {
      e.window.setBounds(e.openingBounds);
      e.openingBounds = undefined;
    }
    // The card moved here from another window: that one goes now this one shows, never leaving a
    // gap on screen while this one loaded.
    if (e.replaces) {
      const { entry: old, id } = e.replaces;
      e.replaces = undefined;
      const plan = cardLeftBehind(
        { pinned: old.pinned, id: old.target?.id ?? null },
        id,
        !!this.preview,
      );
      if (plan.preview && !old.window.isDestroyed()) this.preview = old;
      if (plan.close) this.hide(old);
      this.rememberPinned();
    }
  }
  private hide(e: Entry) {
    this.cancelHide(e);
    this.stopDrag(e);
    e.target = null;
    // Whatever was typed goes with the card.
    e.unsaved = false;
    if (e.window.isDestroyed()) return;
    // The preview put away for reuse opens next time as a card alone, at its own size.
    if (e.brief && !e.pinned && e === this.preview) this.closeBrief(e);
    e.window.webContents.send('office:card', null);
    // Only the one preview is kept, hidden, for reuse: a pinned card closes for good, and so does
    // an ordinary card left behind by a move (`cardLeftBehind`).
    if (e.pinned || e !== this.preview) e.window.destroy();
    else e.window.hide();
  }
  /**
   * A window opened from `window` could only be placed under it (#523): the passing preview card
   * goes, as after a terminal jump. A pinned card (on top or not), or one with a dialog open,
   * stays; any other window is not a card's to put away.
   */
  putAwayFor(window: BrowserWindow) {
    const e = [...this.entries].find((x) => x.window === window);
    if (e && e === this.preview && !e.pinned && !e.dialogs && !e.window.isDestroyed())
      this.putAway(e);
  }
  /** A terminal jump puts away only an ordinary preview, never a pinned card. */
  afterJump(sender: WebContents) {
    const e = this.entry(sender);
    if (e && !e.pinned) this.putAway(e);
  }

  /**
   * Like `open`, but never puts away a card already on screen for that colleague: it is only
   * brought forward (a notification click wants that colleague shown, not toggled).
   */
  reveal(target: CardTarget, anchor: Rect, keyboard?: KeyboardAsk) {
    const e = this.preview;
    if (e?.window.isVisible() && e.target?.id === target.id) {
      this.cancelHide(e);
      this.asking(e, keyboard);
      // The quick switch asks for the message box too (#466).
      if (target.compose) e.target = target;
      this.revealEntry(e);
      return;
    }
    this.open(target, anchor, keyboard);
  }
  /**
   * Asked for just now (`keyboard`: the quick switch's choice), for `revealEntry`'s
   * `cardRevealSteals`. An earlier keyboard choice still waiting for this card is told it is done
   * (the switch keeps only its latest choice, `KeyboardAsk.handoff`).
   */
  private asking(e: Entry, keyboard?: KeyboardAsk) {
    e.askedAt = Date.now();
    e.keyboard?.handoff();
    e.keyboard = keyboard ? { ...keyboard, mark: askMark() } : undefined;
  }
  /**
   * The switch window goes once the card is the key window (`focus`), not merely asked to be:
   * until then it keeps the keys. A card that does not become key soon (its focus retried, or
   * not taken) lets it go after a moment all the same; a lapsed choice, at once.
   */
  private handOffWhenKey(e: Entry, ask: KeyboardAsk, lapsed: boolean) {
    if (lapsed || quiet || e.window.isDestroyed() || e.window.isFocused()) return ask.handoff();
    const done = () => {
      clearTimeout(timer);
      if (!e.window.isDestroyed()) e.window.off('focus', done);
      ask.handoff();
    };
    const timer = setTimeout(done, 1000);
    e.window.once('focus', done);
  }

  open(target: CardTarget, anchor: Rect, keyboard?: KeyboardAsk) {
    // A card with unsaved words is brought forward like a pinned one, never toggled away.
    const pinned = [...this.entries].find(
      (e) => (e.pinned || e.unsaved) && e.target?.id === target.id,
    );
    if (pinned) {
      this.cancelHide(pinned);
      if (target.bookmark || target.conversation || target.compose) {
        if (target.compose) this.asking(pinned, keyboard);
        pinned.target = target;
        // A pinned card still loading (brought back at start): a keyboard choice waits for the
        // load (`did-finish-load` reveals it) and replaces the passive restore, so it takes the
        // keys then.
        if (keyboard && pinned.window.webContents.isLoadingMainFrame()) pinned.restored = false;
        else this.revealEntry(pinned);
      } else {
        if (quiet) pinned.window.showInactive();
        else this.showActive(pinned);
        this.focus(pinned, true, keyboard ? 'switch' : 'reveal', keyboard);
        keyboard?.handoff();
      }
      return;
    }
    let e = this.preview;
    if (e?.window.isVisible() && e.target?.id === target.id) {
      // A bubble asks for the conversation: shown, not toggled away.
      if (target.conversation) {
        this.cancelHide(e);
        e.target = target;
        this.asking(e, keyboard);
        this.revealEntry(e);
      } else {
        this.hide(e);
        keyboard?.handoff();
      }
      return;
    }
    // Nor is it turned to another colleague: that one opens in a card of its own.
    if (e?.unsaved) {
      this.makeRoom(e);
      e = null;
    }
    const size = this.sizes.size;
    const at = this.position ? { ...this.position, ...size } : anchor;
    const area = screen.getDisplayMatching(at).workArea;
    const bounds = popupBounds(
      anchor,
      area,
      size,
      this.position,
      [...this.entries]
        .filter((w) => w.pinned || w.unsaved)
        .map((w) => cardBriefChat(w.window.getBounds(), w.brief)),
    );
    if (!e) e = this.create(bounds);
    else {
      this.cancelHide(e);
      this.stopDrag(e);
      // It floats again when it was held back a while (`hold`).
      if (e.held) this.layer(e.window, e.pin);
      e.held = false;
      // A preview turned to another colleague opens as a card alone, at the popup's spot.
      if (e.brief) this.placeBrief(e, null, bounds, { place: false });
      e.placed = { width: bounds.width, height: bounds.height };
      e.window.setBounds(bounds);
    }
    e.placed = { width: bounds.width, height: bounds.height };
    e.openingBounds = bounds;
    e.target = target;
    this.asking(e, keyboard);
    if (!e.window.webContents.isLoadingMainFrame()) this.revealEntry(e);
  }

  /**
   * A card window for `pin`: the replaceable preview (`off`, the default), a pinned card, or a
   * card in its own app window. Its frame follows (`cardWindowStyle`), and is fixed from here on.
   */
  private create(bounds: Rect, pin: CardPin = 'off', origin: CardOrigin = 'fresh') {
    const window = new BrowserWindow({
      ...bounds,
      show: false,
      resizable: true,
      minWidth: CARD_MIN.width,
      minHeight: CARD_MIN.height,
      ...cardWindowStyle(
        process.platform,
        cardOwnWindow(pin),
        this.options.material?.() ?? 'under-window',
        nativeTheme.shouldUseDarkColors,
      ),
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    // Like the big window: no app Edit menu of its own on Windows/Linux, so Ctrl keys reach the
    // page.
    dropAppMenu(window);
    tagWindow(window, cardOwnWindow(pin) ? 'card-window' : 'card');
    const e: Entry = {
      window,
      target: null,
      pin,
      get pinned() {
        return this.pin !== 'off';
      },
      unsaved: false,
      held: false,
      shownAt: 0,
      askedAt: Date.now(),
      dialogs: 0,
      placed: bounds,
      get aside() {
        return cardBriefAside(this.brief);
      },
      origin,
      shownActive: false,
      keys: 0,
      blurs: 0,
    };
    this.entries.add(e);
    if (pin === 'off') this.preview = e;
    this.options.secure(window);
    this.options.watch(window);
    // The preview floats (in a quiet run too, where every window is invisible and click-through).
    this.layer(window, pin);
    window.on('blur', () => {
      e.blurs++;
      if (e.held) this.states();
      this.blurred(e);
    });
    window.on('focus', () => {
      if (e.held) this.states();
    });
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') e.keys++;
      // macOS, the app not active (a card panel key over another app): the Edit menu never sees
      // ⌘C and the like, so the page runs them itself, the menu kept out (`cardEditCommand`).
      const command = cardEditCommand(input, {
        platform: process.platform,
        active: appKitActive(),
      });
      if (!command) return;
      event.preventDefault();
      window.webContents[command]();
    });
    window.on('closed', () => {
      clearTimeout(e.focusCheck);
      this.cancelHide(e);
      this.stopDrag(e);
      this.entries.delete(e);
      if (this.preview === e) this.preview = null;
      // The person closed a pinned card: it does not come back.
      if (e.pinned) this.rememberPinned();
    });
    // Windows logging off or shutting down closes the app without before-quit: still a quit, not
    // the person closing each pinned card.
    window.on('session-end', () => this.dispose());
    // A pinned card moved or resized (a drag, its edge, the system) is remembered there once it
    // stops moving: a drag moves it every frame.
    window.on('moved', () => {
      if (e.pinned) this.rememberSoon(e, this.cardMoved(e));
    });
    // `resized` is macOS/Windows only; a pinned card's size is caught on `resize` everywhere,
    // written once the edge stops moving.
    window.on('resize', () => {
      if (e.pinned) this.rememberSoon(e, this.cardMoved(e));
    });
    // An ordinary card resized by the person: the next ones open at that size (on Linux too,
    // where only `resize` exists).
    this.sizes.watch(window, e);
    // Another document in the page's place, or none: what was typed is gone with it.
    const emptied = () => (e.unsaved = false);
    window.webContents.on('did-navigate', emptied);
    window.webContents.on('render-process-gone', emptied);
    window.webContents.on('did-finish-load', () => this.revealEntry(e));
    void window.loadFile(this.options.index, { hash: 'card' });
    return e;
  }

  /**
   * Moves a card across the line between a card panel and its own app window (`cardOwnWindow`):
   * macOS fixes a panel when it is made, so the card opens again in a new window of the other
   * kind, where it was and on that colleague, and the old window goes once the new one shows.
   * Unsent text follows: drafts are kept per run, not per window.
   */
  private transfer(e: Entry, pin: CardPin) {
    if (!e.target) throw new Error(m().desktop.badRequest);
    // Back to the preview: the one preview there is makes room, as for `pin-off`.
    if (pin === 'off' && this.preview && this.preview !== e) this.makeRoom(this.preview);
    this.cancelHide(e);
    this.stopDrag(e);
    // Out of the preview's reuse while the new window loads: a colleague opened meanwhile gets a
    // preview of its own, never this window the move is about to put away.
    if (this.preview === e) this.preview = null;
    // Where it is now; a restored card's saved spot (a display still missing) stays written down.
    const next = this.create(e.window.getBounds(), pin, 'transfer');
    // The brief stays open beside the card in its new window, which already has the same bounds.
    if (e.brief) this.placeBrief(next, e.brief, e.window.getBounds(), { place: false });
    // Then the saved spot, as the pair it was saved as.
    next.savedBounds = e.savedBounds;
    next.savedBrief = e.savedBrief;
    next.target = { id: e.target.id };
    next.replaces = { entry: e, id: e.target.id };
  }

  /** A preview card goes away once the person works elsewhere (not in its terminal window). */
  private blurred(e: Entry) {
    if (e.dialogs || e.pinned) return;
    this.cancelHide(e);
    e.hide = setTimeout(
      () => {
        e.hide = undefined;
        if (
          !e.pinned &&
          !e.dialogs &&
          !e.window.isDestroyed() &&
          !e.window.isFocused() &&
          !this.options.companion?.()
        )
          this.putAway(e);
      },
      Math.max(150, e.shownAt + 500 - Date.now()),
    );
  }
  /** Focus left a companion window: a preview card that is not focused either goes away. */
  recheck() {
    for (const e of this.entries)
      if (
        (e === this.preview || e.held) &&
        !e.window.isDestroyed() &&
        e.window.isVisible() &&
        !e.window.isFocused()
      )
        this.blurred(e);
  }

  private stopDrag(e: Entry) {
    if (e.drag) clearInterval(e.drag);
    e.drag = undefined;
  }
  private startDrag(e: Entry) {
    this.stopDrag(e);
    // A card in its own window moves natively by its header (a drag region), across desktops too.
    if (cardOwnWindow(e.pin)) return;
    const cursor = screen.getCursorScreenPoint();
    const [x, y] = e.window.getPosition();
    const offset = { x: cursor.x - x, y: cursor.y - y };
    const started = Date.now();
    e.drag = setInterval(() => {
      if (e.window.isDestroyed() || Date.now() - started > 30_000) {
        this.stopDrag(e);
        return;
      }
      const at = screen.getCursorScreenPoint();
      e.window.setPosition(at.x - offset.x, at.y - offset.y);
    }, 16);
  }
  private async remember(e: Entry, on: boolean) {
    const { x, y } = cardBriefChat(e.window.getBounds(), e.brief);
    const point = on ? { x, y } : null;
    await this.save('card-position.json', point ? { enabled: true, ...point } : { enabled: false });
    this.position = point;
    this.states();
  }
  async action(sender: WebContents, action: string, target?: CardTarget) {
    const e = this.require(sender);
    if (action === 'focus') {
      this.cancelHide(e);
      this.focus(e, true, 'press');
      return;
    }
    if (action === 'key') {
      this.key(sender);
      return;
    }
    if (action === 'close') {
      this.hide(e);
      return;
    }
    if (action === 'drag-start') {
      this.startDrag(e);
      return;
    }
    if (action === 'drag-end') {
      const moved = !!e.drag;
      this.stopDrag(e);
      if (moved && !e.pinned && this.position) await this.remember(e, true);
      else this.states();
      if (moved && e.pinned) this.rememberSoon(e);
      return;
    }
    if (action === 'position-on' || action === 'position-off')
      return this.remember(e, action === 'position-on');
    const pin = cardPinOfAction(action);
    if (pin) return this.repin(e, pin);
    if (action === 'select' && target) {
      // One card a colleague, as `open` has it: a pinned one, or one with unsaved words.
      const other = [...this.entries].find(
        (w) => w !== e && (w.pinned || w.unsaved) && w.target?.id === target.id,
      );
      if (other) {
        if (!e.pinned) this.hide(e);
        if (target.bookmark) {
          other.target = target;
          this.revealEntry(other);
        } else this.focus(other);
        return;
      }
      if (e.pinned && this.preview?.target?.id === target.id) this.hide(this.preview);
      // The preview turned to another colleague is a card alone again, as when opened afresh.
      if (!e.pinned && e.brief && e.target?.id !== target.id) this.closeBrief(e);
      e.target = target;
      e.window.webContents.send('office:card', target);
      if (e.pinned) this.rememberPinned();
      return;
    }
    if (action === 'reveal' && target) {
      // A kept card handed bubbles to another colleague (#377): it stays as it is, and that
      // colleague comes forward in its own kept card, else in the preview opened beside it.
      this.reveal(target, e.window.getBounds());
      return;
    }
    if (action === 'expand' && target) {
      if (e.target?.id !== target.id) throw new Error(m().desktop.badRequest);
      if (!e.pinned) this.hide(e);
      return target.id;
    }
    throw new Error(m().desktop.badRequest);
  }

  /** Puts a card in `pin`, in a new window when it crosses into or out of its own window. */
  private repin(e: Entry, pin: CardPin) {
    if (pin === e.pin) return;
    if (pin !== 'off') {
      if (!e.target) throw new Error(m().desktop.badRequest);
      const other = [...this.entries].find(
        (w) => w !== e && w.pinned && w.target?.id === e.target!.id,
      );
      if (other) {
        this.putAway(e);
        this.focus(other);
        return;
      }
    }
    if (cardOwnWindow(pin) !== cardOwnWindow(e.pin)) return this.transfer(e, pin);
    if (pin === 'off') {
      // Return this card to the replaceable preview. Leave every other pinned card alone.
      if (this.preview && this.preview !== e) this.makeRoom(this.preview);
      this.preview = e;
    } else if (this.preview === e) this.preview = null;
    e.pin = pin;
    e.held = false;
    // A pin keeps the card open: an ordinary window other apps may cover, or one that stays on
    // top when the person chose that. Neither moves the focus.
    this.layer(e.window, pin);
    if (pin !== 'off') this.cancelHide(e);
    this.states();
    this.rememberPinned();
  }

  /**
   * The card asks to open (at `width`) or close its session brief (#500). The window grows by the
   * panel beside the card — left when the work area has room there, else right — so the card
   * keeps its spot and size on screen, and shrinks back to exactly the card when it closes. With
   * no room on either side the panel lies over the card instead (`cardBriefOpen`).
   */
  brief(sender: WebContents, open: boolean, width: number) {
    const e = this.require(sender);
    const now = e.window.getBounds();
    if (!open) {
      if (e.brief) this.closeBrief(e);
      return;
    }
    const chat = cardBriefChat(now, e.brief);
    const area = screen.getDisplayMatching(chat).workArea;
    const next = e.brief
      ? cardBriefResize(now, e.brief, width, area, placeable())
      : cardBriefOpen(chat, area, width, undefined, placeable());
    if (e.brief?.side === next.brief.side && e.brief.width === next.brief.width) return;
    this.placeBrief(e, next.brief, next.bounds);
  }
  /** Whether the card itself is no longer where the app last put it (`chatAt`). */
  private cardMoved(e: Entry) {
    if (e.window.isDestroyed()) return true;
    const chat = cardBriefChat(e.window.getBounds(), e.brief);
    const moved = !e.chatAt || !sameRect(chat, e.chatAt);
    if (moved) e.chatAt = undefined;
    return moved;
  }
  /** The brief closes: the window shrinks back to exactly the card. */
  private closeBrief(e: Entry) {
    this.placeBrief(e, null, cardBriefChat(e.window.getBounds(), e.brief));
  }
  /**
   * Puts the window at `bounds` with `brief` beside or over the card (none: the card alone), and
   * tells the card page. `place: false` when the window is already there or is about to be put
   * (made at those bounds, or placed by the caller); `remember: false` when the caller writes the
   * pinned cards itself, or a restored card's saved spot must stay.
   */
  private placeBrief(
    e: Entry,
    brief: CardBrief | null,
    bounds: Rect,
    { place = true, remember = place }: { place?: boolean; remember?: boolean } = {},
  ) {
    if (e.window.isDestroyed()) return;
    const before = cardBriefChat(e.window.getBounds(), e.brief);
    // Opened, closed or moved to another side: written down at once, not after a pause (a quit
    // right after must not lose it). Only a width being dragged waits to settle.
    const turned = (e.brief?.side ?? null) !== (brief?.side ?? null);
    e.brief = brief ?? undefined;
    const chat = cardBriefChat(bounds, brief);
    // Before the window moves: its `moved`/`resize` then tell the card stayed (`cardMoved`).
    e.chatAt = chat;
    // A restored card's saved spot (its display missing) keeps the card there, the brief as now.
    if (e.savedBounds) {
      e.savedBounds = cardBriefAround(cardBriefChat(e.savedBounds, e.savedBrief), brief);
      e.savedBrief = brief ?? undefined;
    }
    // The card's own size, so the opening size remembered (`CardSizeMemory`) is never the brief's.
    // Only when the card's size changes: a brief opened or closed beside it leaves the last size
    // the app gave it, so a resize by the person still settling (Linux) still counts.
    if (chat.width !== before.width || chat.height !== before.height)
      e.placed = { width: chat.width, height: chat.height };
    // A lower minimum first, a higher one only after the window grew: the minimum never pushes
    // the window wider than asked.
    const min = cardBriefMinWidth(brief);
    const lower = min < (e.window.getMinimumSize()[0] ?? 0);
    if (lower) e.window.setMinimumSize(min, CARD_MIN.height);
    if (place) e.window.setBounds(bounds);
    if (!lower) e.window.setMinimumSize(min, CARD_MIN.height);
    // macOS, a card in its own window: its traffic lights stay over the card's header, never the
    // brief's beside it.
    if (process.platform === 'darwin' && cardOwnWindow(e.pin))
      e.window.setWindowButtonPosition({
        x: CARD_TRAFFIC_LIGHTS.x + (brief?.side === 'left' ? brief.width : 0),
        y: CARD_TRAFFIC_LIGHTS.y,
      });
    e.window.webContents.send('office:card-state', this.state(e.window.webContents));
    if (remember && e.pinned) {
      if (turned) this.rememberPinned();
      else this.rememberSoon(e, false);
    }
  }

  /** Native sheets suspend only their owning card's blur handler. */
  dialog(sender: WebContents) {
    const e = this.entry(sender);
    if (!e) return () => {};
    e.dialogs++;
    this.cancelHide(e);
    return () => {
      e.dialogs--;
      if (!e.window.isDestroyed()) this.focus(e, false);
    };
  }
  reseat() {
    for (const e of this.entries) {
      const bounds = e.window.getBounds();
      const area = screen.getDisplayMatching(cardBriefChat(bounds, e.brief)).workArea;
      if (e.brief) {
        // The card fitted first, its brief placed afresh beside it (or over it with no room).
        const next = cardBriefFit(bounds, e.brief, area, placeable());
        this.placeBrief(e, next.brief, next.bounds, { remember: false });
        continue;
      }
      const fit = clampInto(bounds, area);
      e.placed = { width: fit.width, height: fit.height };
      e.window.setBounds(fit);
    }
    this.states();
  }
  dispose() {
    // A change still waiting to be written (a brief just opened, a card just moved) is written
    // now; from here on windows close because the app quits: the pinned cards stay written down.
    if (this.resizeWrite && !this.quitting) {
      clearTimeout(this.resizeWrite);
      this.resizeWrite = undefined;
      this.rememberPinned();
    }
    this.quitting = true;
    clearTimeout(this.resizeWrite);
    for (const e of this.entries) {
      this.stopDrag(e);
      this.cancelHide(e);
    }
  }
  /** Once every file write asked for so far is done (or failed): before the app quits. */
  flushed() {
    return this.writes;
  }
}

/** Whether card windows can grow beside the card here (`cardBriefPlaceable`). */
const placeable = () =>
  cardBriefPlaceable(
    process.platform,
    process.env,
    app.commandLine.getSwitchValue('ozone-platform'),
  );

/** Whether the pointer is over `window` now. */
function pointerOn(window: BrowserWindow) {
  if (window.isDestroyed()) return false;
  const at = screen.getCursorScreenPoint();
  const b = window.getBounds();
  return at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height;
}

/** One time a card asked for the keys, as `CardWindows.focus` did it. */
interface FocusAttempt {
  /** A press into the card, its reveal (by the keyboard: `switch`), or neither (a closed sheet). */
  why: CardAsk | null;
  /** Asked just now by the person (not a late load or a closed sheet). */
  steal: boolean;
  /** The app was activated for it (`app.focus({ steal })`), at once or once Spaces were read. */
  activated: boolean;
  /** Shown first as a fresh card is (`cardShowsFirst`). */
  showedFirst: boolean;
  /**
   * `Entry.blurs`, `appResigns`, the Space generation and the other apps come to the front then:
   * whether the person left since.
   */
  blurs: number;
  resigns: number;
  space: number;
  foreground: number;
  /** The other windows that held activation back when it was last decided (`cardWindowsAway`). */
  away: number;
  /** Activated only to keep the app active for a keyboard choice (`cardActivation` `keep`). */
  kept?: boolean;
  /** Activated with an anchor on this Space (`cardActivation` `anchor`, #510). */
  anchored?: boolean;
  /** An anchored activation under way: the window server is being read. */
  pending?: Promise<void>;
  /** The kinds of the windows counted in `away` (`cardAwayKinds`). */
  awayKinds?: Record<string, number>;
  /** The keyboard choice it was for (the quick switch window that asked). */
  ask?: KeyboardAsk;
  /** The card was key right after it asked, and what that took (`CardWindows.makeKey`). */
  key?: boolean;
  keyVia?: CardKeyVia;
}

/** `key` is the quick switch window whose choice `attempt` is, and that choice still stands. */
const asker = (attempt: FocusAttempt, key: BrowserWindow) =>
  !!attempt.ask && attempt.ask.owns(key) && attempt.ask.wanted();

/**
 * A card asked for from the keyboard (the quick switch, #466): `handoff` is told once the card is
 * the key window (or gave up on it) so the switch window goes then; `wanted` says whether the
 * choice still stands (the switch window kept the focus and is still the one that asked).
 */
export interface KeyboardAsk {
  handoff: () => void;
  wanted: () => boolean;
  /** The person put the choice away (Esc, another window or app) before it was handed over. */
  cancelled: () => boolean;
  /** `window` is the switch window that asked. */
  owns: (window: BrowserWindow) => boolean;
}

/**
 * A keyboard choice the person put away (`KeyboardAsk.cancelled`) — unless the chosen card is the
 * key window: the switch window losing the keys to that very card counts as put away there (its
 * blur comes before the card's focus), yet the person is where they asked to be.
 */
const askGone = (e: Entry, attempt: FocusAttempt) =>
  !!attempt.ask?.cancelled() && !(!e.window.isDestroyed() && e.window.isFocused());

/** What the person was doing when a card was asked for, to tell later whether they left. */
interface AskMark {
  resigns: number;
  space: number;
  foreground: number;
}
const askMark = (): AskMark => ({
  resigns: appResigns,
  space: spaceGeneration(),
  foreground: foregroundChanges(),
});
/** Since `mark`: the app stopped being active, the Space changed, or another app came forward. */
const leftSince = (mark: AskMark) =>
  appResigns !== mark.resigns ||
  spaceGeneration() !== mark.space ||
  foregroundChanges() !== mark.foreground;

/** macOS: the app is active (`did-become-active`); null before the first change. */
let appActive: boolean | null = null;
/** How often the app stopped being active, for telling a failed focus from the person leaving. */
let appResigns = 0;
/** macOS: whether the app is active — asked of AppKit before the first change was heard. */
const active = () => appActive ?? (process.platform === 'darwin' ? app.isActive() : null);
/**
 * macOS: whether the app is active as AppKit says right now (`NSApp.isActive`), not as the last
 * notification said: a keyboard choice is decided at once, before a pending `did-become-active`.
 */
const appKitActive = () => (process.platform === 'darwin' ? app.isActive() : null);

/**
 * The app's other windows, for whether activating it could move the screen to another Space;
 * `listed`: the window server's on-screen windows read just now (desktop/spaces.ts `readSpaces`).
 */
export function otherWindows(self: BrowserWindow, listed?: Set<number> | null): OtherAppWindow[] {
  return (
    BrowserWindow.getAllWindows()
      // The anchor is only ever on the Space on screen, while the app is active (#510).
      .filter((w) => w !== self && !w.isDestroyed() && !isCardAnchor(w))
      .map((w) => ({
        visible: w.isVisible(),
        minimized: w.isMinimized(),
        allSpaces: w.isVisibleOnAllWorkspaces(),
        here: onThisSpace(w, listed),
        kind: windowKind(w),
      }))
  );
}
