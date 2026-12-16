import type { Session } from '../../src/shared/types.js';
import { applyLiveWait, type ClaudeProcess } from './claude-live.js';
import { applyConfirmedDialog, type ConfirmedDialog } from './live-dialog.js';

/**
 * What a session waits for, on top of its transcript, as every pass applies it to the session as
 * read: a dialog the desktop confirmed names its call for sure (#537), so it decides first; only
 * without one does a live process record that waits make its own guess (the latest call still
 * open, `applyLiveWait`). Neither: the session as read.
 */
export function applyWaits(
  s: Session,
  live: ClaudeProcess | undefined,
  confirmed: ConfirmedDialog | undefined,
  now = Date.now(),
): Session {
  return (
    (confirmed && applyConfirmedDialog(s, confirmed, now)) ||
    (live && applyLiveWait(s, live, now)) ||
    s
  );
}
