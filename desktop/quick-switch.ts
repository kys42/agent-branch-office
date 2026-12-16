import { app, BrowserWindow, globalShortcut, screen, type WebContents } from 'electron';
import type { QuickSwitchContext, QuickSwitchStatus } from '../src/shared/types.js';
import {
  cardActivatesApp,
  cardAwayKinds,
  type OtherAppWindow,
} from '../src/shared/card-windows.js';
import { cardFocusLine, cardReadOutcome } from '../src/shared/card-focus.js';
import type { SwitchCommand } from '../src/shared/palette-commands.js';
import { floatLayer } from '../src/shared/popup-window.js';
import { quickSwitchBounds, quickSwitchWanted } from '../src/shared/quick-switch.js';
import { otherWindows, type KeyboardAsk } from './card-windows.js';
import { writeCardFocusLog } from './card-focus-log.js';
import {
  foregroundChanges,
  lastSpacesReading,
  readSpaces,
  recentSpaces,
  spaceGeneration,
} from './spaces.js';
import { quiet } from './quiet.js';
import { activateAnchored, cardAnchorsNow } from './card-anchor.js';
import { tagWindow } from './window-kinds.js';
import { dropAppMenu } from './window-style.js';

/**
 * The quick switch (#466): a small floating window with the big office's ⌘K palette, opened by a
 * global shortcut while the dock (pet, desk row, floor) is shown, or by ⌘K inside the dock or a
 * card. It opens on the display under the pointer, in the middle, on the Space on screen (it is on
 * every Space, so showing it never moves the screen), and takes the keys at once: the app is
 * activated as a card panel is (`cardActivatesApp`), only when that cannot switch the Space to the
 * big office's — read from the window server when only an old guess holds it back, as a card
 * does. Losing the focus puts it away; it is kept hidden for the next time.
 *
 * A choice hands the keys to the card before this window goes (`select`): the app stays active
 * all the way, so the first letters typed land in the card's message box, never in the app
 * behind.
 */
export class QuickSwitchWindow {
  private window: BrowserWindow | null = null;
  private registered: string | null = null;
  private failed: string | null = null;
  private setting = { enabled: true, keys: '' };
  private hideTimer?: ReturnType<typeof setTimeout>;
  private ready = false;
  private showWhenReady = false;
  /** Times the window lost the focus: a reading that comes back after one is moot. */
  private blurs = 0;
  /** When the shortcut last asked for the window: whether the person left before it showed. */
  private opened: { space: number; foreground: number } | null = null;
  private handoffTimer?: ReturnType<typeof setTimeout>;
  /**
   * Counts choices, opens, closes and lost focus: a choice stands (its card may take the keys, its
   * handoff may put this window away) only while nothing of these came after it.
   */
  private selection = 0;
  /** The last choice handed over to its card (not put away by the person). */
  private handed = 0;

  constructor(
    private options: {
      index: string;
      preload: string;
      secure: (window: BrowserWindow) => void;
      watch: (window: BrowserWindow) => void;
      /**
       * The person chose a session: open it as the dock would, telling `ask.handoff` once its card
       * is the key window (at once when nothing is left to wait for).
       */
      choose: (id: string, ask: KeyboardAsk) => void;
      /**
       * The person chose a command (`SWITCH_COMMANDS`; `value`: what a toggle is set to): run it;
       * rejects when it failed.
       */
      command: (id: SwitchCommand, value?: boolean) => Promise<void>;
      /** What the switch window's commands depend on, sent with each open. */
      context: () => QuickSwitchContext;
      dismissed: () => void;
      /** Whether the shortcut is held changed (Settings shows a refused binding). */
      changed?: (status: QuickSwitchStatus) => void;
    },
  ) {}

  /** Focused now: a preview card it was opened from stays meanwhile (a companion window). */
  focused() {
    return !!this.window && !this.window.isDestroyed() && this.window.isFocused();
  }
  /**
   * Screen content was hidden: a hidden switch window still draws the names it last had, and
   * would show them for a moment on the next open. It goes; the next open loads it anew.
   */
  forget() {
    clearTimeout(this.hideTimer);
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }
  owns(sender: WebContents) {
    return !!this.window && !this.window.isDestroyed() && this.window.webContents === sender;
  }
  windows() {
    return this.window && !this.window.isDestroyed() ? [this.window] : [];
  }

  /**
   * Holds the global shortcut only while it is wanted (`quickSwitchWanted`: the setting on and the
   * dock shown); registered again when the keys change, let go otherwise.
   */
  sync(setting: { enabled: boolean; keys: string }, dockShown: boolean) {
    const before = JSON.stringify(this.status());
    this.apply(setting, dockShown);
    const after = this.status();
    if (JSON.stringify(after) !== before) this.options.changed?.(after);
  }
  private apply(setting: { enabled: boolean; keys: string }, dockShown: boolean) {
    if (setting.keys !== this.setting.keys) this.failed = null;
    this.setting = setting;
    // A quiet run (tests) never takes a key from the person's other apps.
    const want = !quiet && quickSwitchWanted(setting, dockShown);
    if (this.registered && (!want || this.registered !== setting.keys)) this.unregister();
    // Not wanted now: the next time it is (the dock back, the setting on again) tries again, the
    // other app may have let the keys go meanwhile. Wanted, it is tried once, not each snapshot.
    if (!want) {
      this.failed = null;
      return;
    }
    if (this.registered || this.failed === setting.keys) return;
    let ok = false;
    try {
      ok = globalShortcut.register(setting.keys, () => this.toggle());
    } catch (error) {
      console.error('Quick switch shortcut:', error);
    }
    if (ok) this.registered = setting.keys;
    else this.failed = setting.keys;
  }
  private unregister() {
    if (!this.registered) return;
    try {
      globalShortcut.unregister(this.registered);
    } catch {
      /* gone with the app already */
    }
    this.registered = null;
  }

  status(): QuickSwitchStatus {
    return {
      enabled: this.setting.enabled,
      keys: this.setting.keys,
      registered: !!this.registered,
      failed: this.failed === this.setting.keys,
    };
  }

  /** The shortcut again while it is open and focused closes it, as ⌘K does the palette. */
  toggle() {
    const w = this.window;
    if (this.showWhenReady || (w && !w.isDestroyed() && w.isVisible() && w.isFocused()))
      this.close();
    else this.open();
  }

  open() {
    if (quiet) return;
    this.selection++;
    this.opened = { space: spaceGeneration(), foreground: foregroundChanges() };
    clearTimeout(this.handoffTimer);
    clearTimeout(this.hideTimer);
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const bounds = quickSwitchBounds(display.workArea);
    const w = this.window;
    if (!w || w.isDestroyed()) {
      this.create(bounds);
      return;
    }
    w.setBounds(bounds);
    if (this.ready) this.present(w);
    else this.showWhenReady = true;
  }

  private create(bounds: Electron.Rectangle) {
    const w = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      ...(process.platform === 'darwin' ? { type: 'panel' as const, acceptFirstMouse: true } : {}),
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    tagWindow(w, 'switch');
    this.window = w;
    this.ready = false;
    this.showWhenReady = true;
    dropAppMenu(w);
    this.options.secure(w);
    this.options.watch(w);
    const layer = floatLayer(true);
    w.setAlwaysOnTop(layer.alwaysOnTop, layer.level);
    w.setVisibleOnAllWorkspaces(layer.allSpaces, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    // The person went to another window or app: put away (not at once, a show can blur on its way).
    w.on('blur', () => {
      this.blurs++;
      // A card still loading for the last choice no longer takes the keys: the person went to
      // another window (the chosen card becoming key asked before this).
      this.selection++;
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        if (!w.isDestroyed() && !w.isFocused()) w.hide();
      }, 120);
    });
    w.on('hide', () => this.options.dismissed());
    w.on('closed', () => {
      this.options.dismissed();
      clearTimeout(this.hideTimer);
      if (this.window === w) {
        this.window = null;
        this.showWhenReady = false;
      }
    });
    w.webContents.once('did-finish-load', () => {
      if (this.window !== w) return;
      this.ready = true;
      if (this.showWhenReady) this.present(w);
      this.showWhenReady = false;
    });
    void w.loadFile(this.options.index, { hash: 'switch' });
  }

  private present(w: BrowserWindow) {
    if (w.isDestroyed()) return;
    // Keys reach a panel only while its app is active; activating never moves the screen to
    // another Space here (the same test as a card's).
    // A reading of the window server taken a moment ago counts (`recentSpaces`); held back by an
    // old guess alone, it reads now and activates once nothing is on another Space — warming the
    // reading the chosen card goes by as well.
    // Otherwise (#510) the shortcut is the person's explicit ask to type here: the app is
    // activated with an anchor on this Space (desktop/card-anchor.ts), so the screen stays.
    // Shown once loaded (the first time): when the person left meanwhile (another app, another
    // Space) the shortcut no longer stands.
    const opened = this.opened;
    const stale =
      !!opened && (spaceGeneration() !== opened.space || foregroundChanges() !== opened.foreground);
    // The open is dropped then: never shown, the keys stay where the person went.
    if (stale) return;
    let anchored: OtherAppWindow[] | null = null;
    if (process.platform === 'darwin') {
      const others = otherWindows(w, recentSpaces());
      if (cardActivatesApp('off', others)) app.focus({ steal: true });
      else if (!app.isActive()) {
        if (cardAnchorsNow()) anchored = others;
        else this.activateOnceRead(w);
      }
    }
    w.webContents.send('office:quick-switch', this.options.context());
    // A panel: `show()` and `focus()` make it key without activating the app (Electron skips
    // `activateIgnoringOtherApps` for panels), so neither moves the screen before the anchor.
    w.show();
    w.focus();
    w.webContents.focus();
    if (anchored) this.anchor(w, anchored);
  }
  /** macOS: activates the app for the switch window with the anchor (#510), as a card does. */
  private anchor(w: BrowserWindow, others: OtherAppWindow[]) {
    const mark = { foreground: foregroundChanges(), blurs: this.blurs };
    // Moot as for `activateOnceRead`: the person left, or another of the app's windows is key.
    const stands = () => {
      const key = BrowserWindow.getFocusedWindow();
      return (
        this.window === w &&
        foregroundChanges() === mark.foreground &&
        this.blurs === mark.blurs &&
        (!key || key === w)
      );
    };
    const clear = (listed: Set<number>) => cardActivatesApp('off', otherWindows(w, listed));
    void activateAnchored(w, stands, clear).then(({ outcome, activated }) => {
      if (w.isDestroyed()) return;
      writeCardFocusLog(
        cardFocusLine('anchor', Date.now(), null, {
          window: w.id,
          via: 'switch',
          switchWindow: true,
          anchor: outcome,
          awayKinds: cardAwayKinds(others),
        }),
      );
      if (activated) w.webContents.focus();
    });
  }
  context() {
    return this.options.context();
  }
  /** macOS: as a card does (`CardWindows.activateOnceRead`), for the switch window. */
  private activateOnceRead(w: BrowserWindow) {
    const mark = { space: spaceGeneration(), foreground: foregroundChanges(), blurs: this.blurs };
    void readSpaces().then((listed) => {
      if (w.isDestroyed()) return;
      // Moot as a card's ask is (`cardMoot`): the person left (a Space change, another app, the
      // window lost the focus it had), or another of the app's windows is key. A first focus that
      // never took (the app not active) is what this reading is for: not moot.
      const left =
        spaceGeneration() !== mark.space ||
        foregroundChanges() !== mark.foreground ||
        this.blurs !== mark.blurs;
      const key = BrowserWindow.getFocusedWindow();
      const outcome = cardReadOutcome({
        listed: !!listed,
        moot: left ? 'left' : key && key !== w ? 'other-key' : null,
        appActive: app.isActive(),
        visible: w.isVisible(),
        activates: !!listed && cardActivatesApp('off', otherWindows(w, listed)),
      });
      const reading = lastSpacesReading();
      writeCardFocusLog(
        cardFocusLine('read', Date.now(), null, {
          window: w.id,
          via: 'switch',
          switchWindow: true,
          read: {
            outcome,
            status: reading?.status ?? 'none',
            ms: reading?.ms ?? 0,
            windows: reading?.ids?.length ?? null,
          },
        }),
      );
      if (outcome !== 'activated') return;
      app.focus({ steal: true });
      w.focus();
      w.webContents.focus();
    });
  }

  close() {
    this.selection++;
    clearTimeout(this.handoffTimer);
    clearTimeout(this.hideTimer);
    this.showWhenReady = false;
    const w = this.window;
    if (w && !w.isDestroyed() && w.isVisible()) w.hide();
  }

  /**
   * The card first, then this window goes: the card becomes key while the app is still active
   * from this window, so no moment passes with no window of the app holding the keys (when the
   * app could stop being the one the keys go to).
   */
  select(id: string) {
    this.showWhenReady = false;
    clearTimeout(this.handoffTimer);
    const mine = ++this.selection;
    const wanted = () => this.selection === mine;
    // Only this choice's own handoff puts the window away: not one for an earlier choice, nor
    // once the window was opened again or closed since.
    const handoff = () => {
      if (!wanted()) return;
      this.handed = mine;
      this.close();
    };
    // A card that never comes (its window failed to load) does not keep this window up.
    this.handoffTimer = setTimeout(handoff, 10_000);
    this.options.choose(id, {
      handoff,
      wanted,
      cancelled: () => !wanted() && this.handed !== mine,
      owns: (window) => !!this.window && window === this.window,
    });
  }
  /**
   * A command from the list (settings, the dock's looks…): run, then this window goes. One that
   * failed (a setting not saved) rejects with this window still up to say so.
   */
  async command(id: SwitchCommand, value?: boolean) {
    const mine = ++this.selection;
    await this.options.command(id, value);
    // Not when the window was closed and opened again meanwhile (a slow save).
    if (this.selection === mine) this.close();
  }

  dispose() {
    this.unregister();
    clearTimeout(this.handoffTimer);
    clearTimeout(this.hideTimer);
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }
}
