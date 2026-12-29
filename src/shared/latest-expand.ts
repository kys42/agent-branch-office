/**
 * The newest message in the card's chat reads open: older ones stay folded at their usual
 * length. A very long newest message still folds, but at a longer preview. A person's own
 * toggle always wins over this default (`expandedNow`).
 */

/** Newest messages up to this many characters start open (about 4x the usual fold). */
export const LATEST_OPEN_CHARS = 1200;
/** A newest message longer than that folds at this many characters (about 3x the usual fold). */
export const LATEST_PREVIEW_CHARS = 900;
/** The usual fold also stops at 12 lines; a very long newest message keeps this many. */
export const BASE_FOLD_LINES = 12;
export const LATEST_PREVIEW_LINES = 30;

type Kinded = { id: string; kind: string };

/**
 * The message the chat is "at": the last one shown that is not tool work, a lifecycle note or
 * another agent's message (the latest reply, or the person's request when that is the last thing
 * said).
 */
export function latestMessageId(events: readonly Kinded[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const kind = events[i].kind;
    if (kind === 'tool' || kind === 'result' || kind === 'lifecycle' || kind === 'agent') continue;
    return events[i].id;
  }
  return null;
}

export interface MessageFold {
  /** Characters kept while folded. */
  limit: number;
  /** Lines kept while folded. */
  lines: number;
  /** Open before the person touches the toggle. */
  open: boolean;
}

export function messageFold(opts: {
  latest: boolean;
  enabled: boolean;
  length: number;
  baseLimit: number;
}): MessageFold {
  const { latest, enabled, length, baseLimit } = opts;
  if (!latest || !enabled) return { limit: baseLimit, lines: BASE_FOLD_LINES, open: false };
  if (length <= LATEST_OPEN_CHARS) return { limit: baseLimit, lines: BASE_FOLD_LINES, open: true };
  return {
    limit: Math.max(baseLimit, LATEST_PREVIEW_CHARS),
    lines: LATEST_PREVIEW_LINES,
    open: false,
  };
}

/** The person's toggle (true: opened, false: folded) beats the default. */
export function expandedNow(manual: boolean | undefined, fold: MessageFold): boolean {
  return manual ?? fold.open;
}
