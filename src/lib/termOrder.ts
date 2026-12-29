import { groupRows, type BuiltinListing } from '../shared/term-list';
import { joinOrders, parseProjectOrder, placeProjects } from '../shared/term-order';

/** The terminal list's project order (#572), kept on this computer for every window. */
const ORDER_KEY = 'office:term-manager:project-order';
/**
 * The order this window last drew. Nothing in it is lost to a storage that is full or not there,
 * nor to the other window writing at the same moment (`joinOrders`).
 */
let held: string[] = [];

function storedOrder(): string[] {
  try {
    return parseProjectOrder(localStorage.getItem(ORDER_KEY));
  } catch {
    return [];
  }
}

export const readProjectOrder = () => joinOrders(storedOrder(), held);

/**
 * The project order with this list's projects placed (`placeProjects`), remembered when storage
 * does not have it yet. Read from storage each time: the manager and Settings show and extend
 * one order. `was`: the projects the sessions were under in the list before (`projectsOf`).
 */
export function keepProjectOrder(
  listing: BuiltinListing,
  was: ReadonlyMap<string, string>,
): string[] {
  const stored = storedOrder();
  const before = joinOrders(stored, held);
  if (listing.hidden) return before;
  const next = placeProjects(before, groupRows(listing.sessions), was);
  // A list the daemon did not answer has only some of the sessions, and one from before the
  // office answered has folders for projects: drawn in order, but nothing is remembered of them.
  if (listing.error || listing.early) return next;
  held = next;
  if (next.join('\n') !== stored.join('\n'))
    try {
      localStorage.setItem(ORDER_KEY, JSON.stringify(next));
    } catch {
      /* held for this window; tried again with the next list */
    }
  return next;
}
