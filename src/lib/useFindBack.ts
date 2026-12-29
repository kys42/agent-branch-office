import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import { findBack, showBack, type BackResult, type ReadBack } from '../shared/conversation-find';
import type { LoadedConversation } from '../shared/conversation-pages';
import type { SessionDetail } from '../shared/types';
import { api } from './api';

/**
 * Looking for words in the messages before the loaded ones (`findBack`), for the card that holds
 * the loaded conversation: once a page holds them, the pages up to it join the conversation.
 */
export function useFindBack(
  view: LoadedConversation,
  setView: Dispatch<SetStateAction<LoadedConversation>>,
) {
  const latest = useRef(view);
  latest.current = view;
  const kept = useRef<ReadBack | null>(null);
  return useCallback(
    async (
      holds: (page: SessionDetail) => Promise<boolean>,
      signal: AbortSignal,
    ): Promise<BackResult> => {
      const found = await findBack({
        view: () => latest.current,
        kept,
        detail: (id, page) => api.detail(id, page),
        holds,
        signal,
      });
      if (found.result === 'found') {
        kept.current = null;
        setView((v) => showBack(v, found));
      }
      return found;
    },
    [setView],
  );
}
