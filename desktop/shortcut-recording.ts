/** A page that can record keys: Electron's `WebContents`, as much of it as this uses. */
export interface RecordingPage {
  on(
    event: 'blur' | 'destroyed' | 'render-process-gone' | 'did-navigate',
    gone: () => void,
  ): unknown;
}

/**
 * Whether a settings page is recording a shortcut's keys (#574): meanwhile the app holds none of
 * its global shortcuts, so the page sees whatever is pressed. Each page (the settings window, the
 * settings inside the big office) speaks for itself, and one that loses the keys or goes away
 * without saying it stopped (closed, reloaded or gone elsewhere, crashed) no longer counts: the
 * shortcuts never stay let go for good.
 */
export class ShortcutRecording {
  private pages = new Set<RecordingPage>();
  private watched = new WeakSet<RecordingPage>();
  /** `changed`: recording started or ended. */
  constructor(private changed: () => void) {}

  get active() {
    return this.pages.size > 0;
  }

  set(page: RecordingPage, on: boolean) {
    const before = this.active;
    if (on) {
      this.watch(page);
      this.pages.add(page);
    } else this.pages.delete(page);
    if (this.active !== before) this.changed();
  }
  private watch(page: RecordingPage) {
    if (this.watched.has(page)) return;
    this.watched.add(page);
    const gone = () => this.set(page, false);
    page.on('blur', gone);
    page.on('destroyed', gone);
    page.on('render-process-gone', gone);
    // Another document took the page's place (a reload too; not a change of its #hash).
    page.on('did-navigate', gone);
  }
}
