import type { ShortcutSetting } from '../src/shared/quick-switch.js';
import type { ShortcutStatus } from '../src/shared/types.js';

/** Electron's `globalShortcut`, as much of it as this uses (tests stand in for it). */
export interface ShortcutKeys {
  register(keys: string, press: () => void): boolean;
  unregister(keys: string): void;
}

/**
 * One global shortcut of the app (the quick switch #466, next to-do #574): held with the system
 * while it is wanted, registered again when its keys change, let go otherwise. Kept in step by
 * `syncShortcuts`.
 */
export class GlobalShortcut {
  private registered: string | null = null;
  private failed: string | null = null;
  private setting: ShortcutSetting = { enabled: true, keys: '' };
  private want = false;
  constructor(
    private options: {
      /** For the console only. */
      name: string;
      keys: ShortcutKeys;
      press: () => void;
      /** Whether the shortcut is held changed (Settings shows a refused binding). */
      changed?: (status: ShortcutStatus) => void;
    },
  ) {}

  status(): ShortcutStatus {
    return {
      enabled: this.setting.enabled,
      keys: this.setting.keys,
      registered: !!this.registered,
      failed: this.failed === this.setting.keys,
    };
  }

  /** Takes the setting; lets the keys held go when they changed or are not wanted now. */
  follow(setting: ShortcutSetting, want: boolean) {
    if (setting.keys !== this.setting.keys) this.failed = null;
    this.setting = setting;
    this.want = want;
    // Not wanted now: the next time it is (the dock back, the setting on again) tries again, the
    // other app may have let the keys go meanwhile.
    if (!want) this.failed = null;
    if (this.registered && (!want || this.registered !== setting.keys)) this.release();
  }
  /** Asks the system for the keys when they are wanted: once, not on each snapshot. */
  hold() {
    const { keys } = this.setting;
    if (!this.want || this.registered || this.failed === keys) return;
    let ok = false;
    try {
      ok = this.options.keys.register(keys, this.options.press);
    } catch (error) {
      console.error(`${this.options.name} shortcut:`, error);
    }
    if (ok) this.registered = keys;
    else this.failed = keys;
  }
  /** Asks once more for keys the system refused. */
  retry() {
    if (!this.failed) return;
    this.failed = null;
    this.hold();
    // Refused again: nothing new to tell.
    if (!this.failed) this.tell();
  }
  tell() {
    this.options.changed?.(this.status());
  }
  release() {
    if (!this.registered) return;
    try {
      this.options.keys.unregister(this.registered);
    } catch {
      /* gone with the app already */
    }
    this.registered = null;
  }
}

/**
 * Brings the app's shortcuts in step with the settings, all of them letting go before any takes
 * hold: keys that pass from one to the other are free by then, and never look like another app's.
 */
export function syncShortcuts(
  wants: { shortcut: GlobalShortcut; setting: ShortcutSetting; want: boolean }[],
) {
  const before = wants.map(({ shortcut }) => JSON.stringify(shortcut.status()));
  for (const { shortcut, setting, want } of wants) shortcut.follow(setting, want);
  for (const { shortcut } of wants) shortcut.hold();
  wants.forEach(({ shortcut }, i) => {
    if (JSON.stringify(shortcut.status()) !== before[i]) shortcut.tell();
  });
}
