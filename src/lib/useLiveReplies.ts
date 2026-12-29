import { useEffect, useState } from 'react';
import type { LiveReply } from '../shared/live-reply';
import { api } from './api';
import { isPageHidden, onPageVisibility } from './visibility';

/**
 * What this conversation's agent is writing now (desktop app only). Read while the page is in
 * sight; nothing is kept when it is not, off, or another conversation.
 */
export function useLiveReplies(sessionId: string, enabled: boolean): LiveReply[] | undefined {
  const [held, setHeld] = useState<{ id: string; replies: LiveReply[] } | null>(null);
  useEffect(() => {
    if (!enabled || !api.liveReplies) return;
    let close: (() => void) | null = null;
    const follow = () => {
      if (isPageHidden()) {
        close?.();
        close = null;
        setHeld(null);
      } else
        close ??= api.liveReplies!(sessionId, (replies) => setHeld({ id: sessionId, replies }));
    };
    follow();
    const stop = onPageVisibility(follow);
    return () => {
      stop();
      close?.();
      setHeld(null);
    };
  }, [sessionId, enabled]);
  return enabled && held?.id === sessionId ? held.replies : undefined;
}
