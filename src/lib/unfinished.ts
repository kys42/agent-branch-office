/**
 * What the person has open or typed in this page that going to another colleague would cover or
 * lose (#574): one asked for from outside (`api.onSelect`) is then only offered in the big office,
 * and opens in another window beside a card.
 */

/** Marks a part of the page that holds something typed and not saved. */
export const unsaved = (on: boolean) => (on ? { 'data-unsaved': '' } : {});

/** A dialog counts unless it holds nothing of the person's (`data-passing`: search, help, guide). */
const UNFINISHED = '[aria-modal="true"]:not([data-passing]), [data-unsaved]';
export const unfinished = () => !!document.querySelector(UNFINISHED);

/**
 * Whether a form of uncontrolled fields differs from what it was drawn with (the saved values):
 * typed and typed back is no difference.
 */
export const edited = (form: HTMLFormElement) =>
  [...form.elements].some((x) =>
    x instanceof HTMLTextAreaElement
      ? x.value !== x.defaultValue
      : x instanceof HTMLInputElement &&
        (x.type === 'radio' || x.type === 'checkbox'
          ? x.checked !== x.defaultChecked
          : x.value !== x.defaultValue),
  );

/**
 * Tells whenever something typed and not saved appears in the page or is gone from it, for the
 * card windows: such a card is not put away or turned to another colleague. Returns how to stop.
 */
export function watchUnsaved(tell: (on: boolean) => void) {
  let last = false;
  const look = () => {
    const on = !!document.querySelector('[data-unsaved]');
    if (on !== last) tell((last = on));
  };
  const watch = new MutationObserver(look);
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-unsaved'],
  });
  look();
  return () => watch.disconnect();
}
