import { useCallback, useEffect, useRef, useState } from 'react';
import type { Preferences } from '../shared/types';
import { prefsPatch, type PrefsChange } from '../components/BuiltinTerminalOptions';
import { api } from './api';

/**
 * The shared office preferences for a light window that has no office snapshot of its own (the
 * terminal manager's ⚙ panel, #535): read once when `active` and again whenever the window is
 * seen, saved through the same `preferences` call as Settings (the service validates and keeps
 * them; every other window hears the change through its snapshot). A change shows at once and
 * is replaced by what the service saved, or undone with the reason when it refused.
 */
export function useSharedPrefs(
  active: boolean,
  notify: (message: string) => void,
  /** Main says the preferences changed (another window saved them): read again. */
  onChanged?: (cb: () => void) => () => void,
) {
  const [prefs, setState] = useState<Preferences | undefined>(undefined);
  /** What is set now as far as this page knows (its own changes included at once). */
  const latest = useRef<Preferences | undefined>(undefined);
  const setPrefs = useCallback(
    (
      next:
        Preferences | undefined | ((before: Preferences | undefined) => Preferences | undefined),
    ) => {
      latest.current = typeof next === 'function' ? next(latest.current) : next;
      setState(latest.current);
    },
    [],
  );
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
  }, [notify, setPrefs]);
  useEffect(() => {
    if (!active) return;
    void read();
    const seen = () => document.visibilityState !== 'hidden' && void read();
    document.addEventListener('visibilitychange', seen);
    const off = onChanged?.(() => void read());
    return () => {
      document.removeEventListener('visibilitychange', seen);
      off?.();
    };
  }, [active, read, onChanged]);
  const save = useCallback(
    async (change: PrefsChange) => {
      // A switch flips what is set now (a change saved elsewhere was read meanwhile).
      const patch = prefsPatch(change, latest.current);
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
    [notify, read, setPrefs],
  );
  return { prefs, save };
}
