import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Where the keyboard stood in the list. */
export interface ListPlace {
  /** The session whose row it was in. */
  session?: string;
  /** On the row itself, not on one of its buttons. */
  row?: boolean;
}

/**
 * Finds this control of the list again after the list was drawn without it (a search took its row
 * or its heading away): the row, its project's heading or fold line, by what they stand for.
 */
export function refind(el: HTMLElement): (nav: HTMLElement) => HTMLElement | null {
  const part = (selector: string, key: string, name: string) => {
    const box = el.closest<HTMLElement>(selector);
    if (!box) return null;
    const at = [...box.querySelectorAll('button')].indexOf(el as HTMLButtonElement);
    const again = `[${name}="${CSS.escape(box.dataset[key] ?? '')}"]`;
    return (nav: HTMLElement) =>
      nav.querySelector(again)?.querySelectorAll<HTMLElement>('button')[at] ?? null;
  };
  const { session, row } = placeOf(el);
  if (session !== undefined)
    // Never one of the row's buttons by its place: another action may stand there now.
    return (nav) =>
      nav.querySelector<HTMLElement>(
        `li[data-term-session="${CSS.escape(session)}"]${row ? ' .term-manager-row' : ''}`,
      );
  return (
    part('[data-term-fold]', 'termFold', 'data-term-fold') ??
    part('[data-term-heading]', 'termHeading', 'data-term-heading') ??
    (() => null)
  );
}

/** What had the keyboard in the list, and where it stood. */
interface Held extends ListPlace {
  el: HTMLElement;
}

export const placeOf = (el: HTMLElement): ListPlace => {
  const li = el.closest<HTMLElement>('[data-term-session]');
  return { session: li?.dataset.termSession, row: !!li && el.matches('.term-manager-row') };
};

/**
 * Where the keyboard goes on when what had it is gone: the same session's row, else the fold line
 * it went behind (`foldOf`: that project), else the selected row if the keyboard may go to that
 * session (`shown`: the person asked for it), else the list itself, where Enter does nothing. Never another session's row, however near: what the person goes on typing
 * would choose it (Enter) and then go to its terminal. A button of the row that is gone leaves it
 * on the row as a whole, where Enter does nothing either: the press repeated would otherwise
 * choose the row, and wake the session just put to sleep (#573).
 */
export function listPlace(
  nav: HTMLElement,
  { session, row }: ListPlace,
  foldOf: (session: string) => string | undefined,
  shown: boolean,
): HTMLElement {
  const find = (selector: string) => nav.querySelector<HTMLElement>(selector);
  const fold = session === undefined ? undefined : foldOf(session);
  return (
    (session !== undefined &&
      find(`li[data-term-session="${CSS.escape(session)}"]${row ? ' .term-manager-row' : ''}`)) ||
    (fold !== undefined &&
      find(`[data-term-project="${CSS.escape(fold)}"] .term-manager-fold-line`)) ||
    (shown && find('li[aria-current="true"] .term-manager-row')) ||
    nav
  );
}

/** Still there to take keys: in the page and not turned off. */
const alive = (el: HTMLElement) => el.isConnected && !el.matches(':disabled');
const nowhere = () => !document.activeElement || document.activeElement === document.body;

/**
 * Keeps the keyboard in the terminal manager's list (#572). The list changes by itself: a row
 * moves to another project, falls asleep into its 잠듦 N fold, is woken as a new session, ends, or
 * is dropped, and the button that had the keyboard goes with it. The browser then leaves the
 * keyboard on the page itself, where Tab starts over and Enter means something else. After each
 * drawing it goes on at `listPlace`. Never while the person moved it elsewhere, or `held` (a menu
 * or a panel over the window has it).
 */
export function useListFocus(
  list: RefObject<HTMLElement | null>,
  held: boolean,
  foldOf: (session: string) => string | undefined,
  shown: () => boolean,
) {
  const last = useRef<Held | null>(null);
  useEffect(() => {
    const into = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      last.current = list.current?.contains(el) ? { el, ...placeOf(el) } : null;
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
    // The list stays where it is scrolled: it did not move by the person's act.
    listPlace(nav, was, foldOf, shown()).focus({ preventScroll: true });
  });
}
