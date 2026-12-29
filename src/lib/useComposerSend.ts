import { useEffect, useRef, useState } from 'react';
import type { SendResult } from '../shared/types';
import { useComposerDraft } from './useComposerDraft';
import { useComposerImages } from './useComposerImages';
import { importDraft } from './terminalDraft';
import { resendAction, type DraftAsked } from '../shared/resend-over-draft';
import { isPageHidden, onPageVisibility } from './visibility';

export type DraftPrompt = Extract<SendResult, { status: 'needs-confirm' }>;

/**
 * What every follow-up box shares (the work card's and the bubble's quick reply): the text being
 * written, sending, the error, and the agent's composer text waiting for a decision. A send that
 * finds text in the composer comes back with it; nothing was typed, the reply stays as written,
 * and [Clear & send] sends again with that exact text to clear. Pressing send again with the same
 * reply, once the question has settled, does the same (`resendAction`). Cancel only drops the
 * question.
 */
export type ComposerSender = (
  text: string,
  replaceDraft?: string,
  allowPartialDraft?: boolean,
  /** Attached image ids, in order (absent: none). */
  images?: string[],
  /** `replaceDraft` is the box's rows taken in to edit: replaced only while drawn exactly so. */
  exactDraft?: boolean,
) => Promise<SendResult>;

export function useComposerSend(
  onSend: ComposerSender,
  onSent: (sent: string) => void,
  draftKey?: string,
  /** The composer text shown is covered (screen privacy): a second press never clears it. */
  hidden = false,
) {
  const { text, setText, clearText, keptNote } = useComposerDraft(draftKey);
  const attached = useComposerImages(draftKey);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<DraftPrompt | null>(null);
  /**
   * The terminal box the person took into this box to edit ([Edit in card]): its rows as drawn
   * (`rows`, indents kept — the preview's `text`). The next send replaces it: main clears that
   * text (to the clipboard) before typing, only while the box still draws exactly those rows,
   * so the edited version never lands next to the original and no edit made there meanwhile —
   * not even an indent — is cleared unasked (`changed` then asks, as for any draft).
   */
  const [replaces, setReplaces] = useState<string | undefined>(undefined);
  /** The reply that met the shown composer text, and when: a second press of it confirms. */
  const asked = useRef<DraftAsked | undefined>(undefined);
  // Covered once (screen privacy): uncovered, the next press asks afresh and shows the text.
  // Read when an answer arrives too, so privacy turned on mid-send counts.
  const covered = useRef(hidden);
  covered.current = hidden;
  useEffect(() => {
    if (hidden) asked.current = undefined;
  }, [hidden]);
  // Out of sight (the window hidden): the settle time must pass while the question is seen.
  useEffect(
    () =>
      onPageVisibility(() => {
        if (isPageHidden()) asked.current = undefined;
      }),
    [],
  );
  /** `instead`: the composer's own text goes out in place of the reply, which then stays. */
  const send = async (
    replaceDraft?: string,
    instead?: string,
    allowPartialDraft?: boolean,
    exactDraft?: boolean,
  ) => {
    const message = instead ?? text;
    // The composer's own text, sent as is, goes without the images: they stay for the reply.
    const ids = instead === undefined ? attached.images.map((image) => image.id) : [];
    if ((!message.trim() && !ids.length) || sending || attached.uploading) return;
    setSending(true);
    setError('');
    try {
      const result = await onSend(
        message,
        replaceDraft,
        allowPartialDraft,
        ids.length ? ids : undefined,
        exactDraft,
      );
      if (result.status === 'needs-confirm') {
        // Only the reply itself, asked about in the open: the composer's own text sent as is, a
        // reply replacing the box's rows taken in to edit (matched exactly, indents too, which
        // the plain clearing does not), or a question shown covered or out of sight (window
        // hidden) never confirm by repeating.
        // A [Clear & send] that found newer text does: that text is what is shown now.
        asked.current =
          instead === undefined && !exactDraft && !covered.current && !isPageHidden()
            ? { text: message, images: ids, at: Date.now() }
            : undefined;
        setDraft(result);
        setSending(false);
        return;
      }
      asked.current = undefined;
      setDraft(null);
      setSending(false);
      if (instead === undefined) {
        attached.clearSent(ids);
        setReplaces(undefined);
        onSent(message);
      }
    } catch (e) {
      asked.current = undefined;
      setError((e as Error).message);
      setDraft(null);
      setSending(false);
    }
  };
  /** The reply as it would go now; `at` the press (infinity: whenever it settled). */
  const now = (at: number): DraftAsked => ({
    text,
    images: attached.images.map((image) => image.id),
    at,
  });
  const confirm = () => (draft ? send(draft.draft, undefined, draft.partial === true) : undefined);
  return {
    text,
    setText,
    clearText,
    keptNote,
    attached,
    /** Something to send: text, or images alone. */
    ready: !!text.trim() || attached.images.length > 0,
    sending,
    error,
    draft,
    submit: () => {
      const action = resendAction(draft, asked.current, now(Date.now()), hidden);
      if (action === 'ignore') return undefined;
      if (action === 'confirm') return confirm();
      return replaces === undefined ? send() : send(replaces, undefined, false, true);
    },
    /** A second press of send would clear the shown composer text and send (see `submit`). */
    resendClears:
      resendAction(draft, asked.current, now(Number.POSITIVE_INFINITY), hidden) === 'confirm',
    /** The terminal box's rows this box took in to edit, until it is sent. */
    replaces,
    /**
     * Takes the terminal box's text in to edit: `typed` (as typed) into this box, `rows` (as
     * drawn, the preview's `text`) kept to authorise replacing exactly that box on send.
     */
    importDraft: (typed: string, rows: string) => {
      setText(importDraft(text, typed));
      setReplaces(rows);
    },
    confirm,
    /** The composer's text, sent as it is (typed over itself after the same clearing). */
    sendDraft: () => (draft ? send(draft.draft, draft.draft) : undefined),
    cancel: () => {
      asked.current = undefined;
      setDraft(null);
    },
  };
}
