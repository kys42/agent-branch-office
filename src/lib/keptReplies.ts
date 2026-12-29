import { api } from './api';
import { keepInComposerDraft, replyDraftKey } from './useComposerDraft';

/**
 * Puts replies typed in a notification that did not go out (#575) in their colleagues' chat
 * boxes, below what each already holds: on load and when told. The app hands each reply to one
 * window at a time and forgets it only once it is saved here (`done`); one it hands out again,
 * never having heard that, is only acknowledged. One no notification could tell of (`tell`)
 * brings a line for its card.
 */
export function followKeptReplies(kept = api.keptReplies): () => void {
  if (!kept) return () => {};
  const take = async () => {
    for (const { key, id, text, tell } of await kept.list())
      if (keepInComposerDraft(replyDraftKey(id, false), key, text, tell))
        // Not heard: it comes again, and this is all that happens then. The others go on.
        await kept.done(key).catch(() => undefined);
  };
  // A window closing meanwhile: another one takes them.
  const look = () => void take().catch(() => undefined);
  look();
  return kept.onChange(look);
}
