import { useEffect, useState } from 'react';
import { api } from './api';

/** The dock's pin (stay beside the big office), as the dock and the big office both draw it. */
export interface DockPinControls {
  on: boolean;
  toggle: () => void;
}

/**
 * The pin as the desktop main process keeps it: one for both windows, so a press in either shows
 * in the other. Undefined where there are no two windows (a browser), or until it is known.
 */
export function useDockPin(): DockPinControls | undefined {
  const [on, setOn] = useState<boolean>();
  useEffect(() => {
    let live = true;
    // A change heard while the first answer is on its way is newer than that answer.
    let heard = false;
    const stop = api.dockPin?.onChange((next) => {
      heard = true;
      setOn(next);
    });
    api.dockPin
      ?.get()
      .then((now) => {
        if (live && !heard) setOn(now);
      })
      .catch(() => {});
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  if (on === undefined) return undefined;
  return { on, toggle: () => void api.dockPin?.set(!on).catch(() => {}) };
}
