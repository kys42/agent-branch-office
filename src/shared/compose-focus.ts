/**
 * A card opened to write (the quick switch's choice, #466): the caret goes to its chat box once
 * that box is there, and stays there while the card settles. A new card window loads the office
 * after its target, so the box may come late, together with the card, whose own opening moves the
 * focus to itself; the window may also get the keys only after the box took the caret. Until the
 * person does something themselves, a caret that ends up nowhere in particular (the page, the
 * card itself) goes back to the box.
 */

/** Gives up on a box that never comes (a colleague without one): the ask lapses. */
export const COMPOSE_LAPSE_MS = 10_000;
/** The box had the caret with the window in front for this long: the card has settled. */
export const COMPOSE_SETTLE_MS = 1500;

/**
 * What can hold the caret on purpose. Anything else (the page, the card's panel focused as it
 * opens, `tabindex="-1"`) is nowhere in particular.
 */
export const COMPOSE_CONTROLS =
  'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])';
/** A layer over the card that takes the keys on purpose, though its own frame is `tabindex="-1"`. */
export const COMPOSE_LAYERS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"]';

export type ComposeCaret = 'box' | 'idle' | 'control';

/** The few element methods `composeCaret` reads (a DOM element, or a stand-in in tests). */
export interface CaretElement {
  matches(selector: string): boolean;
  closest(selector: string): unknown;
}

/** Where the caret is (`document.activeElement`), as `composeFocusStep` reads it. */
export function composeCaret(
  active: CaretElement | null,
  page: { box: CaretElement | null; body: CaretElement | null; root: CaretElement | null },
): ComposeCaret {
  if (active && active === page.box) return 'box';
  if (!active || active === page.body || active === page.root) return 'idle';
  return active.matches(COMPOSE_CONTROLS) || active.closest(COMPOSE_LAYERS) ? 'control' : 'idle';
}

export type ComposeFocusStep = 'focus' | 'wait' | 'done';

export function composeFocusStep(ask: {
  /** The chat box is there, enabled and shown. */
  box: boolean;
  /** Where the caret is: in the box, nowhere in particular, or in another control. */
  caret: ComposeCaret;
  /** The box had the caret once already: the first take moves it from anywhere. */
  taken: boolean;
  /** The person pressed or typed since the ask: from then on the caret is theirs. */
  acted: boolean;
  /** Since the ask. */
  ms: number;
  /** Since the box has had the caret with the window in front (null: not now). */
  settledMs: number | null;
}): ComposeFocusStep {
  if (ask.acted) return 'done';
  if (ask.settledMs !== null && ask.settledMs >= COMPOSE_SETTLE_MS) return 'done';
  if (ask.ms >= COMPOSE_LAPSE_MS) return 'done';
  if (!ask.box || ask.caret === 'box') return 'wait';
  if (!ask.taken || ask.caret === 'idle') return 'focus';
  // Another control took the caret after the box had it (a question's own field, say).
  return 'done';
}

/**
 * A key that is the person's own doing, ending the ask: a fresh press, not a modifier on its own
 * (still down from ⌥⌘K) nor a key held from the choice (Enter repeating into the card once it has
 * the keys). Typing while the card still loads (no box had the caret yet, nothing in particular
 * has it) is the person starting to write: the ask stands, and the box gets the caret once there.
 */
export function composeKeyActs(
  key: { key: string; repeat?: boolean },
  ask: { taken: boolean; caret: ComposeCaret },
) {
  if (key.repeat) return false;
  if (['Meta', 'Alt', 'Control', 'Shift', 'CapsLock', 'Fn', 'OS'].includes(key.key)) return false;
  const typing = [...key.key].length === 1 || key.key === 'Process' || key.key === 'Dead';
  return !(typing && !ask.taken && ask.caret === 'idle');
}
