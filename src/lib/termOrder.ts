import { groupRows, type BuiltinListing } from '../shared/term-list';
import { joinOrders, moveProject, parseProjectOrder, placeProjects } from '../shared/term-order';

/** The terminal list's project order (#572), kept on this computer for every window. */
const ORDER_KEY = 'office:term-manager:project-order';
/**
 * The order this window last drew. Nothing in it is lost to a storage that is full or not there,
 * nor to the other window writing at the same moment (`joinOrders`).
 */
let held: string[] = [];
/** The person's own order that storage did not take: it stands over the one stored before it. */
let unsaved: string[] | null = null;

function storedOrder(): string[] {
  if (unsaved) return unsaved;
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
  if (unsaved || next.join('\n') !== stored.join('\n')) store(next);
  return next;
}

/** Kept for every window; when it cannot be, held for this one and tried with the next list. */
function store(order: readonly string[]) {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
    unsaved = null;
    return true;
  } catch {
    return false;
  }
}

/**
 * The person moves a project up or down among those listed (#573): the new order, for every
 * window, or null when it cannot go further.
 */
export function moveInOrder(key: string, step: 1 | -1, listed: readonly string[]): string[] | null {
  const next = moveProject(readProjectOrder(), key, step, listed);
  if (!next) return null;
  held = next;
  if (!store(next)) unsaved = next;
  return next;
}
