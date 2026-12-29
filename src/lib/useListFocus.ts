import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** What had the keyboard in the list, and where it stood. */
interface Held {
  el: HTMLElement;
  session?: string;
  project?: string;
}

/** Still there to take keys: in the page and not turned off. */
const alive = (el: HTMLElement) => el.isConnected && !el.matches(':disabled');
const nowhere = () => !document.activeElement || document.activeElement === document.body;

/**
 * Keeps the keyboard in the terminal manager's list (#572). The list changes by itself: a row
 * moves to another project, falls asleep into its 잠듦 N fold, is woken as a new session, ends, or
 * is dropped, and the button that had the keyboard goes with it. The browser then leaves the
 * keyboard on the page itself, where Tab starts over and Enter means something else. After each
 * drawing: the same session's row, else the fold line it went behind (`foldOf`: that project), else
 * the selected row, else the first thing of the list. Never while the person moved it elsewhere,
 * or `held` (a menu or a panel over the window has it).
 */
export function useListFocus(
  list: RefObject<HTMLElement | null>,
  held: boolean,
  foldOf: (session: string) => string | undefined,
) {
  const last = useRef<Held | null>(null);
  useEffect(() => {
    const into = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      last.current = list.current?.contains(el)
        ? {
            el,
            session: el.closest<HTMLElement>('[data-term-session]')?.dataset.termSession,
            project: el.closest<HTMLElement>('[data-term-project]')?.dataset.termProject,
          }
        : null;
    };
    // Left by the person (a press on nothing): the button is still there. Asked a moment later,
    // so a button that is just going does not count; a window without the keyboard keeps it.
    const out = () =>
      setTimeout(() => {
        const was = last.current;
        if (was && document.hasFocus() && nowhere() && alive(was.el)) last.current = null;
      });
    document.addEventListener('focusin', into);
    document.addEventListener('focusout', out);
    return () => {
      document.removeEventListener('focusin', into);
      document.removeEventListener('focusout', out);
    };
  }, [list]);

  useLayoutEffect(() => {
    const was = last.current;
    const nav = list.current;
    if (!was || !nav || held || alive(was.el)) return;
    if (!nowhere() && document.activeElement !== was.el) return;
    const find = (selector: string) => nav.querySelector<HTMLElement>(selector);
    const session = (id: string) => `li[data-term-session="${CSS.escape(id)}"]`;
    const project = (key: string) => `[data-term-project="${CSS.escape(key)}"]`;
    const fold = was.session === undefined ? undefined : foldOf(was.session);
    const next =
      (was.session !== undefined
        ? find(`${session(was.session)} .term-manager-row`)
        : was.project !== undefined && find(`${project(was.project)} .term-manager-row`)) ||
      (fold !== undefined && find(`${project(fold)} .term-manager-fold-line`)) ||
      find('li[aria-current="true"] .term-manager-row') ||
      find('.term-manager-row, button:not(:disabled)');
    // The list stays where it is scrolled: it did not move by the person's act.
    next?.focus({ preventScroll: true });
  });
}
