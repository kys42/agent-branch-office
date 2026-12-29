import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import { findBack, showBack, type BackResult, type ReadBack } from '../shared/conversation-find';
import type { LoadedConversation } from '../shared/conversation-pages';
import type { SessionDetail } from '../shared/types';
import { api } from './api';

/** Looks for a page that `holds` the words, going on from `kept` (the find row's, gone with it). */
export type FindOlder = (o: {
  kept: { current: ReadBack | null };
  holds: (page: SessionDetail) => Promise<boolean>;
  signal: AbortSignal;
}) => Promise<BackResult>;

/**
 * Looking for words in the messages before the loaded ones (`findBack`), for the card that holds
 * the loaded conversation: once a page holds them, the pages up to it join the conversation.
 */
export function useFindBack(
  view: LoadedConversation,
  setView: Dispatch<SetStateAction<LoadedConversation>>,
): FindOlder {
  const latest = useRef(view);
  latest.current = view;
  return useCallback(
    async (o) => {
      const found = await findBack({
        ...o,
        view: () => latest.current,
        detail: (id, page) => api.detail(id, page),
      });
      if (found.result === 'found') setView((v) => showBack(v, found));
      return found;
    },
    [setView],
  );
}
