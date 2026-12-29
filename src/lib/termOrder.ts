import { groupRows, type BuiltinListing } from '../shared/term-list';
import { parseProjectOrder, placeProjects } from '../shared/term-order';

/** The terminal list's project order (#572), kept on this computer for every window. */
const ORDER_KEY = 'office:term-manager:project-order';
/** Where storage is unavailable: the order of this window, so the list still stands still. */
let held: string[] = [];

export function readProjectOrder(): string[] {
  try {
    return parseProjectOrder(localStorage.getItem(ORDER_KEY));
  } catch {
    return held;
  }
}

function writeProjectOrder(order: string[]) {
  held = order;
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    /* kept for this window only */
  }
}

/**
 * The project order with this list's projects placed (`placeProjects`), remembered when it
 * changed. Read from storage each time: the manager and Settings show and extend one order.
 * `was`: the projects the sessions were under in the list before (`projectsOf`).
 */
export function keepProjectOrder(
  listing: BuiltinListing,
  was: ReadonlyMap<string, string>,
): string[] {
  const before = readProjectOrder();
  if (listing.hidden) return before;
  const next = placeProjects(before, groupRows(listing.sessions), was);
  // A list the daemon did not answer has only some of the sessions, and one from before the
  // office answered has folders for projects: drawn in order, but nothing is remembered of them.
  if (!listing.error && !listing.early && next.join('\n') !== before.join('\n'))
    writeProjectOrder(next);
  return next;
}
