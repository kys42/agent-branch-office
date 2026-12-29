import { useEffect, type RefObject } from 'react';
import { placeOf } from './useListFocus';

/**
 * The list is drawn anew by a click in it (a session found is chosen and the search closes, #573),
 * or by itself, and what stood under the pointer is something else by the second click of a double
 * click. That one does nothing in the list then, nor takes the keyboard there: only what the first
 * click was on, the same button or the same session's row, gets the second too.
 */
export function useDoubleClick(list: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let first: HTMLElement | null = null;
    /** Where it stood: a row can be drawn as another element since. */
    let place: ReturnType<typeof placeOf> = {};
    const on = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null;
      if (e.detail <= 1) {
        first = el;
        place = el ? placeOf(el) : {};
        return;
      }
      if (!el || el === first || !list.current?.contains(el)) return;
      const now = placeOf(el);
      if (place.row && now.row && place.session === now.session) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('mousedown', on, true);
    window.addEventListener('click', on, true);
    return () => {
      window.removeEventListener('mousedown', on, true);
      window.removeEventListener('click', on, true);
    };
  }, [list]);
}
