import { useEffect, useState } from 'react';
import type { OfficeAPI, ShortcutStatus } from '../shared/types';
import type { ShortcutSetting } from '../shared/quick-switch';

/**
 * Whether the system took a global shortcut's keys: asked when the setting changes, and told by
 * the app each time the registration changes (the dock shown later, another app holding the keys).
 */
export function useShortcutStatus(
  source: Pick<NonNullable<OfficeAPI['nextTodo']>, 'status' | 'onStatus'> | undefined,
  setting: ShortcutSetting,
) {
  const [status, setStatus] = useState<ShortcutStatus | null>(null);
  useEffect(() => {
    let live = true;
    void source
      ?.status()
      .then((s) => live && setStatus(s))
      .catch(() => {});
    const stop = source?.onStatus((s) => live && setStatus(s));
    return () => {
      live = false;
      stop?.();
    };
  }, [source, setting.enabled, setting.keys]);
  return status;
}
