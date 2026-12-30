import type { EventEmitter } from 'node:events';
import {
  nextTodoSetting,
  nextTodoWanted,
  quickSwitchSetting,
  quickSwitchWanted,
} from '../src/shared/quick-switch.js';
import type { Preferences, ShortcutStatus } from '../src/shared/types.js';
import { GlobalShortcut, syncShortcuts, type ShortcutKeys } from './global-shortcut.js';
import { ShortcutRecording } from './shortcut-recording.js';

interface Use {
  press: () => void;
  /** Whether it is held changed: Settings shows keys another app has. */
  changed: (status: ShortcutStatus) => void;
}

/**
 * The app's global shortcuts and when each is held: the quick switch's while it is on and the dock
 * shown (#466), the next to-do's whenever it is on (#574). Neither before the settings are known (a
 * pinned dock is on screen by then, #593), nor while Settings records new keys.
 */
export class AppShortcuts {
  readonly quickSwitch: GlobalShortcut;
  readonly nextTodo: GlobalShortcut;
  readonly recording = new ShortcutRecording(() => this.sync());
  constructor(
    private options: {
      /** Electron's app. */
      app: EventEmitter;
      keys: ShortcutKeys;
      mac: boolean;
      /** A quiet run never takes a key from the person's other apps. */
      quiet: boolean;
      /** Any other test run: not the next to-do's either, which is held whatever is on screen. */
      testRun: boolean;
      now: () => { prefs: Preferences | undefined; dockShown: boolean };
      quickSwitch: Use;
      nextTodo: Use;
    },
  ) {
    const { keys } = options;
    this.quickSwitch = new GlobalShortcut({ name: 'Quick switch', keys, ...options.quickSwitch });
    this.nextTodo = new GlobalShortcut({ name: 'Next to-do', keys, ...options.nextTodo });
    // The person came to the app: keys another app had may be free by now.
    for (const event of ['browser-window-focus', 'did-become-active'])
      options.app.on(event, () => this.retry());
  }

  /** `prefs`: the settings just read, when they are newer than what `now` tells. */
  sync(prefs = this.options.now().prefs) {
    const { mac, quiet, testRun, now } = this.options;
    const quick = quickSwitchSetting(prefs);
    const next = nextTodoSetting(prefs);
    const free = !quiet && !this.recording.active;
    syncShortcuts([
      {
        shortcut: this.quickSwitch,
        setting: quick,
        want: free && !!prefs && quickSwitchWanted(quick, now().dockShown),
      },
      {
        shortcut: this.nextTodo,
        setting: next,
        want: free && !testRun && !!prefs && nextTodoWanted(next, quick, mac),
      },
    ]);
  }
  /**
   * Asks again for keys that were refused: the other app may have let them go. When the person
   * comes to the app or opens the settings, never on a timer.
   */
  retry() {
    this.quickSwitch.retry();
    this.nextTodo.retry();
  }
  release() {
    this.quickSwitch.release();
    this.nextTodo.release();
  }
}
