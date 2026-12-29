import type { BuiltinListing, BuiltinSessionRow } from '../shared/term-list';
import {
  nextNumbers,
  parseTermNumbers,
  storedTermNumbers,
  type TermNumbers,
} from '../shared/term-numbers';

/**
 * The manager's ⌘1…9 (#572), kept on this computer so closing the window renumbers nobody. Only
 * the manager writes them, and there is one manager: Settings shows none and never touches them.
 */
const NUMBERS_KEY = 'office:term-manager:numbers';

export function readTermNumbers(): TermNumbers {
  try {
    return parseTermNumbers(localStorage.getItem(NUMBERS_KEY));
  } catch {
    return new Map();
  }
}

/** The numbers of one open manager window, from one list to the next (`nextNumbers`). */
export class ManagerNumbers {
  numbers = readTermNumbers();
  /** The first whole list since the window opened gives the free numbers out. */
  private opened = true;
  private readonly made = new Set<string>();

  /** A session the person opened, woke or reopened here: numbered once a list has it. */
  add(session: string) {
    this.made.add(session);
  }

  /** After a new list; `rows`: what the manager lists of it, in its order. */
  follow(listing: BuiltinListing, rows: readonly BuiltinSessionRow[]): TermNumbers {
    // Without the daemon's answer sessions are missing that did not go. Hidden or before the
    // office answered, the projects (the order numbers are given in) are not known yet.
    if (listing.error || listing.hidden || listing.early) return this.numbers;
    const next = nextNumbers(this.numbers, rows, { opened: this.opened, made: this.made });
    this.opened = false;
    for (const r of rows) this.made.delete(r.id);
    const stored = storedTermNumbers(next);
    if (stored === storedTermNumbers(this.numbers)) return this.numbers;
    this.numbers = next;
    try {
      localStorage.setItem(NUMBERS_KEY, stored);
    } catch {
      /* kept for this window only */
    }
    return next;
  }
}
