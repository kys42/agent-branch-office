import { useEffect, useRef, useState } from 'react';
import {
  PANEL_WIDTHS_KEY,
  readWidths,
  readWidthsAt,
  writeWidths,
  type PanelOwner,
  type PanelWidths,
} from '../shared/panel-widths';
import { resetDue } from '../shared/view-prefs';

/**
 * The widths the person dragged a window's columns to (the big office's, the terminal manager's
 * list), remembered on this computer. `resetAt`: when 패널 폭 초기화 was last pressed (maybe in the
 * settings window, another renderer): newer than the last drag, it puts them back to their
 * defaults.
 */
export function usePanelWidths(owner: PanelOwner, resetAt: number | null | undefined) {
  /** When the person last dragged them, so a later reset (from any window) wins. */
  const draggedAt = useRef(0);
  const [widths, setWidthsState] = useState<PanelWidths>(() => {
    try {
      const raw = localStorage.getItem(PANEL_WIDTHS_KEY);
      draggedAt.current = readWidthsAt(raw, owner);
      return readWidths(raw);
    } catch {
      return {};
    }
  });
  const setWidths = (patch: PanelWidths) => {
    draggedAt.current = Date.now();
    setWidthsState((was) => ({ ...was, ...patch }));
  };
  useEffect(() => {
    // Saved once the edge rests, not on every step of a drag (and on leaving, if sooner).
    const save = () => {
      try {
        const raw = localStorage.getItem(PANEL_WIDTHS_KEY);
        localStorage.setItem(PANEL_WIDTHS_KEY, writeWidths(raw, owner, widths, draggedAt.current));
      } catch {
        // Remembering is a convenience.
      }
    };
    const timer = setTimeout(save, 300);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [owner, widths]);
  useEffect(() => {
    if (!resetDue(resetAt, draggedAt.current)) return;
    draggedAt.current = resetAt!;
    setWidthsState({});
  }, [resetAt]);
  return [widths, setWidths] as const;
}
