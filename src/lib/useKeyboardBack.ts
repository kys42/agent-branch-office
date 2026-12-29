import { useLayoutEffect } from 'react';

/** The terminal shown now, once it takes keys (one still attaching takes them by itself). */
const shownTerminal = () =>
  document.querySelector<HTMLElement>(
    '.term-manager-view .term-view[data-status="live"] .xterm-helper-textarea',
  );

/**
 * A panel over the terminal manager (⚙, the shortcut help) gives the keyboard back when it
 * closes, however it was closed: to what had it before (the terminal, a row), else to the terminal
 * shown now (main may have chosen another session meanwhile). Asked a frame later, after the
 * panel's own focus handling and the press that closed it, and only when nothing else took it.
 */
export function useKeyboardBack(open: boolean) {
  // Before the panel takes the keyboard, which it does in an effect.
  useLayoutEffect(() => {
    if (!open) return;
    const had = document.activeElement;
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const back = had instanceof HTMLElement && had !== document.body && had.isConnected;
        (back ? had : shownTerminal())?.focus();
      });
    };
  }, [open]);
}
