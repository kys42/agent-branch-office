import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';

type Answer =
  | { state: 'checking' | 'current' | 'failed' | 'unavailable' | 'inconclusive' }
  | { state: 'available'; version: string; url: string };
export interface ReleaseCheck {
  answer: Answer | null;
  check: () => Promise<void>;
  /** The channel is being saved: a check now could still ask the old one. */
  savingChannel: boolean;
  saveChannel: (save: Promise<unknown>) => void;
}

/**
 * Updates › "Check now" (#525): its last answer, shown beside the button and on the home. The
 * answer belongs to one channel: switching it (here or in another window) drops the answer, and a
 * check still on its way for the old channel is ignored when it lands.
 */
export function useReleaseCheck(previewChannel: boolean): ReleaseCheck {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const generation = useRef(0);
  const [savingChannel, setSavingChannel] = useState(false);
  useEffect(() => {
    generation.current++;
    setAnswer(null);
  }, [previewChannel]);
  const check = async () => {
    const mine = ++generation.current;
    setAnswer({ state: 'checking' });
    let next: Answer;
    try {
      const said = api.checkRelease
        ? await api.checkRelease()
        : ({ status: 'unavailable' } as const);
      next =
        said.status === 'available'
          ? { state: 'available', version: said.version, url: said.url }
          : { state: said.status };
    } catch {
      next = { state: 'failed' };
    }
    if (mine === generation.current) setAnswer(next);
  };
  const saveChannel = (save: Promise<unknown>) => {
    setSavingChannel(true);
    void save.finally(() => setSavingChannel(false));
  };
  return { answer, check, savingChannel, saveChannel };
}
