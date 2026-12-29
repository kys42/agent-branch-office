// ⌘1…9 of the terminal manager (#572). A number belongs to a session, not to a row's place in the
// list: whatever falls asleep, ends or goes by itself, ⌘3 stays the session it was, or nothing.
// Typing into the wrong session is the harm, so only the person's own acts give out a number.
import type { BuiltinSessionRow } from './term-list';

/** How many sessions can have a number: ⌘1…⌘9 (⌘0 stays the font reset). */
export const TERM_NUMBERS_MAX = 9;

/** Which number each session has (session id → 1…9), never two with the same. */
export type TermNumbers = ReadonlyMap<string, number>;

/** What the person did since the last list. */
export interface NumberActs {
  /** The window was opened: every session listed without a number may take a free one. */
  opened?: boolean;
  /** Sessions opened, woken or reopened here since. */
  made?: ReadonlySet<string>;
}

/** Running, or ended and still listed: what may have a number. An asleep one has none. */
const numberable = (r: Pick<BuiltinSessionRow, 'asleep' | 'exit'>) => !r.asleep || !!r.exit;

/**
 * The numbers after a new list. `rows`: every session the manager lists, in its order. A session
 * keeps its number while it runs and while it is listed as ended; falling asleep or leaving the
 * list frees it, and nobody moves up. A free number is given out only for the person's own act:
 * to a session made here (the lowest free one), or in list order when the window was opened.
 */
export function nextNumbers(
  numbers: TermNumbers,
  rows: readonly Pick<BuiltinSessionRow, 'id' | 'asleep' | 'exit'>[],
  { opened = false, made = new Set() }: NumberActs = {},
): TermNumbers {
  const can = rows.filter(numberable);
  const next = new Map<string, number>();
  for (const r of can) {
    const n = numbers.get(r.id);
    if (n !== undefined) next.set(r.id, n);
  }
  const taken = new Set(next.values());
  for (const r of can) {
    if (next.has(r.id) || !(opened || made.has(r.id))) continue;
    let n = 1;
    while (taken.has(n)) n++;
    if (n > TERM_NUMBERS_MAX) break;
    taken.add(n);
    next.set(r.id, n);
  }
  return next;
}

/** The numbers as stored (a JSON object, session id → number); anything else in it is dropped. */
export function parseTermNumbers(raw: string | null | undefined): TermNumbers {
  const out = new Map<string, number>();
  try {
    const stored: unknown = JSON.parse(raw ?? '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
    const taken = new Set<number>();
    for (const [id, n] of Object.entries(stored as Record<string, unknown>)) {
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > TERM_NUMBERS_MAX) continue;
      if (taken.has(n)) continue;
      taken.add(n);
      out.set(id, n);
    }
  } catch {
    /* none yet */
  }
  return out;
}

/** As stored, in number order whatever order the list is in: the same numbers, the same text. */
export const storedTermNumbers = (numbers: TermNumbers) =>
  JSON.stringify(Object.fromEntries([...numbers].sort((a, b) => a[1] - b[1])));
