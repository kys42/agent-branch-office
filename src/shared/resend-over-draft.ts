import type { SendResult } from './types';

type DraftPrompt = Extract<SendResult, { status: 'needs-confirm' }>;

/**
 * A press this soon after the question appeared is the same press repeating (a double click, a
 * held Enter), not a decision made after reading it: it is ignored.
 */
export const RESEND_SETTLE_MS = 700;

/** The reply as it was sent when the agent's composer text was shown. */
export interface DraftAsked {
  text: string;
  /** Attached image ids, in order. */
  images: readonly string[];
  /** When the question appeared (ms). */
  at: number;
}

/**
 * Whether pressing send again may stand for [Clear & send]: only a draft shown whole, that this
 * connection can clear, and not a recovery after a failed send (that one asks to look at the
 * terminal first). `hidden`: the box shows a cover instead of the text (screen privacy), so the
 * person never saw what would go. Everything else keeps its explicit buttons.
 */
export function resendCanClear(
  prompt: DraftPrompt | null | undefined,
  hidden = false,
): prompt is DraftPrompt {
  return (
    !!prompt &&
    !hidden &&
    prompt.clearable !== false &&
    prompt.partial !== true &&
    prompt.reason === undefined
  );
}

/**
 * What a press of send does while the agent's composer text is shown. `confirm`: the same reply
 * (same text, same images) sent again after the question settled — clear that text (to the
 * clipboard) and send, exactly as [Clear & send]. `ignore`: the first press repeating (a held
 * key's auto-repeat is dropped before this, by the reply boxes). `ask`:
 * anything else (no question, a changed reply, a draft that needs its own button) sends as a new
 * attempt, which checks the composer again. The desktop app still refuses every non-draft reason
 * (waiting for an answer, paused, unreadable screen, a clearing it cannot verify).
 */
export function resendAction(
  prompt: DraftPrompt | null | undefined,
  asked: DraftAsked | undefined,
  now: DraftAsked,
  hidden = false,
): 'confirm' | 'ignore' | 'ask' {
  if (!prompt || !asked || !resendCanClear(prompt, hidden)) return 'ask';
  const same =
    now.text === asked.text &&
    now.images.length === asked.images.length &&
    now.images.every((id, i) => id === asked.images[i]);
  if (!same) return 'ask';
  return now.at - asked.at < RESEND_SETTLE_MS ? 'ignore' : 'confirm';
}
