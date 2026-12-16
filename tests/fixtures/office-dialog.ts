import { parseRecords } from '../../server/adapters/normalize.js';
import { applyConfirmedDialog } from '../../server/adapters/live-dialog.js';
import { LiveDialogs, type ConfirmedDialogReport } from '../../desktop/live-dialogs.js';
import { claudeCodePrompts, type PromptTarget } from '../../desktop/prompts/index.js';
import { noticeCandidates } from '../../src/shared/notices.js';
import { nowState } from '../../src/shared/now-state.js';
import { openRequest } from '../../src/shared/requests.js';

/**
 * #537 from the office's side, as the app runs it: the transcript as the collector normalizes it
 * (a Claude Code session whose record says busy), the desktop's look at the built-in terminal's
 * signals (`LiveDialogs`, with `target` as the found session), the office taking what it reports
 * (`applyConfirmedDialog`), and what the card is drawn from (`openRequest`, the colleague's state).
 * `signals`: the session's signal file (null: a host without them, nothing to read).
 */
export async function throughOffice(
  target: PromptTarget,
  records: Record<string, unknown>[],
  signals: string | null,
) {
  const at = Date.parse('2026-10-13T06:41:00Z');
  const stamped = records.map((r, i) => ({
    uuid: `r${i}`,
    timestamp: new Date(at + i * 1000).toISOString(),
    ...r,
  }));
  const before = parseRecords(stamped, {
    provider: 'claude',
    sourcePath: `/tmp/office-dialog/${String(records[0]?.sessionId)}.jsonl`,
    mtime: at + 10_000,
    now: at + 20_000,
  });
  const reports: ConfirmedDialogReport[][] = [];
  const dialogs = new LiveDialogs({
    sessions: async () => (signals === null ? [] : ['ao-b1']),
    signals: async () => signals,
    adapters: () => [
      { provider: 'claude', adapter: { ...claudeCodePrompts, target: async () => target } },
    ],
    conversation: async (provider, nativeId) =>
      nativeId === before.nativeId
        ? { id: before.id, provider, nativeId, sourcePath: before.sourcePath }
        : null,
    report: async (list) => reports.push(list),
    now: () => at + 15_000,
  });
  const list = await dialogs.look();
  const confirmed = list.find((c) => c.sessionId === before.id);
  const after = (confirmed && applyConfirmedDialog(before, confirmed, at + 20_000)) || before;
  const state = (s: typeof before) => nowState(s, noticeCandidates(s, at + 20_000));
  return {
    before,
    after,
    list,
    reports,
    /** What the request card shows (and `office:answer` answers), before and after. */
    asked: { before: openRequest(before), after: openRequest(after) },
    /** The colleague's state: the card is drawn for `attention`. */
    state: { before: state(before), after: state(after) },
  };
}
