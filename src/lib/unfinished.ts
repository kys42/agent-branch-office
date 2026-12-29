/**
 * What the person has open or typed in this page that going to another colleague would cover or
 * lose. A colleague asked for from outside it (the next to-do shortcut, a notification, the quick
 * switch: `api.onSelect`) waits for it (#574).
 */

/** Marks a part of the page that holds something typed and not saved. */
export const unsaved = (on: boolean) => (on ? { 'data-unsaved': '' } : {});

/** A dialog counts unless it holds nothing of the person's (`data-passing`: search, help, guide). */
const UNFINISHED = '[aria-modal="true"]:not([data-passing]), [data-unsaved]';
export const unfinished = (root: ParentNode = document) => !!root.querySelector(UNFINISHED);

/** Calls `done` once nothing unfinished is left on the page. Returns how to stop waiting. */
export function onceFinished(done: () => void) {
  const watch = new MutationObserver(() => {
    if (unfinished()) return;
    watch.disconnect();
    done();
  });
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-unsaved'],
  });
  return () => watch.disconnect();
}
