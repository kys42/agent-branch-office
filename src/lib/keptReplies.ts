import { api } from './api';
import { keepInComposerDraft, replyDraftKey } from './useComposerDraft';

/**
 * Puts replies typed in a notification that did not go out (#575) in their colleagues' chat
 * boxes, below what each already holds: on load and when told. The app hands each reply to one
 * window at a time and forgets it only once it is saved here (`done`).
 */
export function followKeptReplies(kept = api.keptReplies): () => void {
  if (!kept) return () => {};
  const take = async () => {
    for (const { key, id, text } of await kept.list())
      if (keepInComposerDraft(replyDraftKey(id, false), text)) await kept.done(key);
  };
  // A window closing meanwhile: another one takes them.
  const look = () => void take().catch(() => undefined);
  look();
  return kept.onChange(look);
}
