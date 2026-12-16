import { useCallback, useEffect, useRef, useState } from 'react';
import type { Preferences } from '../shared/types';
import { api } from './api';

/**
 * The shared office preferences for a light window that has no office snapshot of its own (the
 * terminal manager's ⚙ panel, #535): read once when `active` and again whenever the window is
 * seen, saved through the same `preferences` call as Settings (the service validates and keeps
 * them; every other window hears the change through its snapshot). A change shows at once and
 * is replaced by what the service saved, or undone with the reason when it refused.
 */
export function useSharedPrefs(active: boolean, notify: (message: string) => void) {
  const [prefs, setPrefs] = useState<Preferences | undefined>(undefined);
  /** Saves answer in order: an older answer never overwrites a newer change. */
  const generation = useRef(0);
  const read = useCallback(async () => {
    const asked = generation.current;
    try {
      const next = await api.snapshot();
      if (asked === generation.current) setPrefs(next.preferences);
    } catch (e) {
      notify((e as Error).message);
    }
  }, [notify]);
  useEffect(() => {
    if (!active) return;
    void read();
    const seen = () => document.visibilityState !== 'hidden' && void read();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [active, read]);
  const save = useCallback(
    async (patch: Partial<Preferences>) => {
      const mine = ++generation.current;
      setPrefs((before) => (before ? { ...before, ...patch } : before));
      try {
        const next = await api.preferences(patch);
        if (mine === generation.current) setPrefs(next.preferences);
        return true;
      } catch (e) {
        notify((e as Error).message);
        if (mine === generation.current) void read();
        return false;
      }
    },
    [notify, read],
  );
  return { prefs, save };
}
