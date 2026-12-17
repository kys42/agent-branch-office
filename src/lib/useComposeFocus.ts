import { useLayoutEffect, useRef } from 'react';
import { composeCaret, composeFocusStep, composeKeyActs } from '../shared/compose-focus';

/** The card's chat box when it can take the caret: there, enabled and shown. */
export function cardComposerBox(root: ParentNode = document) {
  const box = root.querySelector<HTMLTextAreaElement>('.card-composer .terminal-send textarea');
  return box && !box.disabled && box.getClientRects().length > 0 ? box : null;
}

/**
 * Puts the caret in the card's chat box for an ask to write (`ask` set; a new value is a new ask)
 * and keeps it there while the card settles (`composeFocusStep`); `onDone` once the ask is over.
 */
export function useComposeFocus(
  ask: unknown,
  onDone: () => void,
  find: () => HTMLTextAreaElement | null = cardComposerBox,
) {
  const done = useRef(onDone);
  done.current = onDone;
  const finder = useRef(find);
  finder.current = find;
  // A layout effect: an ask that ends with the card's target (another colleague opened) stops
  // within that very commit, before the observer sees the next colleague's box (a passive
  // effect's cleanup comes only after it).
  useLayoutEffect(() => {
    if (ask === null || ask === undefined) return;
    const started = Date.now();
    let taken = false;
    let acted = false;
    let settledAt: number | null = null;
    let over = false;
    const caretOf = (box: HTMLTextAreaElement | null) =>
      composeCaret(document.activeElement, {
        box,
        body: document.body,
        root: document.documentElement,
      });
    const check = () => {
      if (over) return;
      const box = finder.current();
      let caret = caretOf(box);
      // Already there (a card shown again on the colleague it had): taken all the same.
      if (caret === 'box') taken = true;
      const now = Date.now();
      if (caret !== 'box' || !document.hasFocus()) settledAt = null;
      else if (settledAt === null) settledAt = now;
      const step = composeFocusStep({
        box: !!box,
        caret,
        taken,
        acted,
        ms: now - started,
        settledMs: settledAt === null ? null : now - settledAt,
      });
      if (step === 'done') return finish();
      if (step !== 'focus' || !box) return;
      box.focus({ preventScroll: true });
      taken = true;
      caret = caretOf(box);
      if (caret === 'box' && document.hasFocus()) settledAt = now;
    };
    // Checked once the focus change is complete (on `focusout` nothing has the caret yet).
    const soon = () => queueMicrotask(check);
    // The person's own press or key: from then on the caret is theirs.
    const press = () => {
      acted = true;
      check();
    };
    const key = (e: KeyboardEvent) => {
      if (!composeKeyActs(e, { taken, caret: caretOf(finder.current()) })) return;
      acted = true;
      check();
    };
    const watch = new MutationObserver(check);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true });
    window.addEventListener('focus', check);
    document.addEventListener('focusin', soon, true);
    document.addEventListener('focusout', soon, true);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', key, true);
    // Settling and lapsing are about time: looked at again meanwhile.
    const tick = setInterval(check, 250);
    function stop() {
      over = true;
      watch.disconnect();
      clearInterval(tick);
      window.removeEventListener('focus', check);
      document.removeEventListener('focusin', soon, true);
      document.removeEventListener('focusout', soon, true);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', key, true);
    }
    function finish() {
      stop();
      done.current();
    }
    check();
    return stop;
  }, [ask]);
}
