import { useState, useEffect } from 'react';
import type { Session, Snapshot } from '../shared/types';
import { api } from './api';

// Only the record the person actually opened may outlive its live snapshot.
export function useSelectedRecord(snapshot: Snapshot | null, id?: string | null) {
  const live = snapshot?.sessions.find((s) => s.id === id);
  const [record, setRecord] = useState<Session>();
  const stamp = snapshot?.archiveStamp;
  const fetchId = !live && stamp ? id : null;
  useEffect(() => {
    if (!fetchId) {
      setRecord(undefined);
      return;
    }
    let active = true;
    api.detail(fetchId).then(
      (row) => {
        if (active) setRecord(row);
      },
      () => {
        if (active) setRecord(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [fetchId, stamp, snapshot?.locale, snapshot?.epoch]);
  return live ?? (fetchId && record?.id === fetchId ? record : undefined);
}
