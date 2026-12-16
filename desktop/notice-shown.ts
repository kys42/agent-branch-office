/** What a shown notification tells about itself (Electron's `Notification` events). */
export interface ShownEvents {
  once(event: 'show' | 'failed' | 'close', listener: () => void): unknown;
}

/** Without a `show` within this long, a notification is taken as never seen. */
export const NOTICE_SHOWN_MS = 10_000;

/**
 * Tells `seen` once whether a notification really showed (#536 review 4): its `show` event
 * (true), or `failed`, a close before showing, or nothing within `ms` (false). Called once only.
 */
export function confirmShown(
  n: ShownEvents,
  seen: (shown: boolean) => void,
  ms = NOTICE_SHOWN_MS,
  timer: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
): void {
  let told = false;
  const tell = (shown: boolean) => {
    if (told) return;
    told = true;
    timer.clear(handle);
    seen(shown);
  };
  const handle = timer.set(() => tell(false), ms);
  n.once('show', () => tell(true));
  n.once('failed', () => tell(false));
  n.once('close', () => tell(false));
}
