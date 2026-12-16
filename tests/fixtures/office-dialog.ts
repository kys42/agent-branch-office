import { parseRecords } from '../../server/adapters/normalize.js';
import { applyWaits } from '../../server/adapters/waits.js';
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
 * `signals`: the session's signal file (null: a host without them, nothing to read). `waiting`:
 * the agent's live record says it waits (its `waitingFor`), as the collector reads it too.
 */
export async function throughOffice(
  target: PromptTarget,
  records: Record<string, unknown>[],
  signals: string | null,
  waiting?: string,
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
  const live =
    waiting === undefined
      ? undefined
      : {
          pid: 4242,
          procStart: 'Tue Oct 13 06:41:08 2026',
          sessionId: before.nativeId,
          status: 'waiting',
          waitingFor: waiting,
          updatedAt: at + 10_000,
          statusUpdatedAt: at + 10_000,
        };
  // As every pass of the collector applies them (server/adapters/waits.ts).
  const after = applyWaits(before, live, confirmed, at + 20_000);
  /** What the live record alone would make of it (no dialog confirmed). */
  const guess = applyWaits(before, live, undefined, at + 20_000);
  const state = (s: typeof before) => nowState(s, noticeCandidates(s, at + 20_000));
  return {
    before,
    after,
    list,
    reports,
    /** What the request card shows (and `office:answer` answers), before and after. */
    asked: { before: openRequest(before), after: openRequest(after), guess: openRequest(guess) },
    /** The colleague's state: the card is drawn for `attention`. */
    state: { before: state(before), after: state(after) },
  };
}
