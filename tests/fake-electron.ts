import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';

/**
 * Electron's windows as `desktop/` classes use them, for tests without Electron: which window is
 * shown, has the keys, is gone, and what its page was sent. Import this first, then the class with
 * `await import(...)`. Everything runs as on Linux, whatever this machine is: nothing here may
 * ask macOS about its windows or Spaces.
 */
Object.defineProperty(process, 'platform', { value: 'linux' });

const none = () => {};
export class FakeWindow extends EventEmitter {
  static all: FakeWindow[] = [];
  static key: FakeWindow | null = null;
  static getAllWindows = () => FakeWindow.all.filter((w) => !w.gone);
  static getFocusedWindow = () => FakeWindow.key;
  id = FakeWindow.all.push(this);
  gone = false;
  shown = false;
  loading = true;
  floats = false;
  sent: [string, unknown][] = [];
  bounds: { x: number; y: number; width: number; height: number };
  webContents = Object.assign(new EventEmitter(), {
    id: 100 + this.id,
    send: (channel: string, value: unknown) => void this.sent.push([channel, value]),
    focus: none,
    isLoadingMainFrame: () => this.loading,
    isFocused: () => FakeWindow.key === this,
    isDestroyed: () => this.gone,
  });
  constructor(options: { x: number; y: number; width: number; height: number }) {
    super();
    const { x, y, width, height } = options;
    this.bounds = { x, y, width, height };
  }
  loadFile = async () => none;
  /** Its page is ready. */
  loaded() {
    this.loading = false;
    this.webContents.emit('did-finish-load');
  }
  isDestroyed = () => this.gone;
  isVisible = () => this.shown && !this.gone;
  isFocused = () => FakeWindow.key === this;
  isMinimized = () => false;
  isVisibleOnAllWorkspaces = () => false;
  getBounds = () => ({ ...this.bounds });
  setBounds = (b: FakeWindow['bounds']) => void (this.bounds = { ...b });
  setAlwaysOnTop = (on: boolean) => void (this.floats = on);
  setVisibleOnAllWorkspaces = none;
  setMenuBarVisibility = none;
  setAutoHideMenuBar = none;
  removeMenu = none;
  setMinimumSize = none;
  moveTop = none;
  showInactive = () => void (this.shown = true);
  show() {
    this.shown = true;
    this.focus();
  }
  focus() {
    const before = FakeWindow.key;
    if (before === this) return;
    FakeWindow.key = this;
    before?.emit('blur');
    this.emit('focus');
  }
  /** The keys go to another app, or another window of this one. */
  leave() {
    if (FakeWindow.key !== this) return;
    FakeWindow.key = null;
    this.emit('blur');
  }
  hide() {
    this.shown = false;
    this.leave();
    this.emit('hide');
  }
  destroy() {
    if (this.gone) return;
    this.gone = true;
    this.shown = false;
    if (FakeWindow.key === this) FakeWindow.key = null;
    this.emit('closed');
  }
}
const area = { x: 0, y: 0, width: 1600, height: 1000 };
const display = { bounds: area, workArea: area };
(globalThis as Record<string, unknown>).fakeElectron = {
  BrowserWindow: FakeWindow,
  app: Object.assign(new EventEmitter(), {
    focus: none,
    isActive: () => true,
    getPath: () => '/nowhere',
    isPackaged: false,
    commandLine: { hasSwitch: () => false, getSwitchValue: () => '' },
  }),
  nativeTheme: { shouldUseDarkColors: false },
  systemPreferences: { subscribeWorkspaceNotification: none },
  screen: {
    getDisplayMatching: () => display,
    getDisplayNearestPoint: () => display,
    getAllDisplays: () => [display],
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
};
const names = ['BrowserWindow', 'app', 'nativeTheme', 'systemPreferences', 'screen'];
const source = `${names
  .map((n) => `export const ${n} = globalThis.fakeElectron.${n};`)
  .join('')} export default globalThis.fakeElectron;`;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
      : next(specifier, context),
});
