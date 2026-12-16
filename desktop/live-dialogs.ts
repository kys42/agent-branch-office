import type { Provider, SessionIdentity } from '../src/shared/types.js';
import type { ConfirmedCall, PromptAdapter } from './prompts/types.js';

/** One confirmed open dialog, as the office takes it (server/adapters/live-dialog.ts). */
export interface ConfirmedDialogReport extends ConfirmedCall {
  /** The office session it is in. */
  sessionId: string;
  /** When it was confirmed open first (ms). */
  at: number;
}

export interface LiveDialogDeps {
  /** The terminal sessions whose programs give their own signals, by id (none: an empty list). */
  sessions(): Promise<string[]>;
  /** A session's signals as they are now (`HostIO.signals`), null when it has none. */
  signals(session: string): Promise<string | null>;
  /** Every agent's adapter. */
  adapters(): readonly { provider: Provider; adapter: PromptAdapter }[];
  /** The office's own (local) conversation of this agent's native id, null when not known. */
  conversation(provider: Provider, nativeId: string): Promise<SessionIdentity | null>;
  /** Tells the office the dialogs open now (the whole list, replacing the last). */
  report(list: ConfirmedDialogReport[]): Promise<unknown>;
  now?(): number;
}

/**
 * Which sessions have a dialog open for sure (#537), whatever their agent's record says: a
 * session's signals name the call, and its screen shows that call's dialog (each adapter decides,
 * `PromptAdapter.signalled` then `PromptTarget.confirmed`). The office then shows the request card
 * as for any wait (a teammate running keeps the record busy, the prompt is still there). Without
 * signals nothing is told and nothing changes. Reports only when the list changes; a failed report,
 * or one the office may have lost since (`forget`), is sent again on the next look.
 */
export class LiveDialogs {
  private open = new Map<string, ConfirmedDialogReport>();
  /** The list the office has (as sent); null: not known (sent again on the next look). */
  private sent: string | null = '[]';
  /** Bumped when the office may have lost what was sent (`forget`). */
  private generation = 0;
  private looking: Promise<ConfirmedDialogReport[]> | null = null;

  constructor(private readonly deps: LiveDialogDeps) {}

  /**
   * The office may no longer have what was sent (its collector failed or started again): the
   * next look sends the list as it is then, also when it did not change, and a report under way
   * meanwhile does not count as received.
   */
  forget() {
    this.generation++;
    this.sent = null;
  }

  /** One look (a look already under way is shared). */
  look(): Promise<ConfirmedDialogReport[]> {
    return (this.looking ??= this.scan().finally(() => (this.looking = null)));
  }

  private async scan(): Promise<ConfirmedDialogReport[]> {
    const sessions = await this.deps.sessions().catch(() => []);
    const texts = (
      await Promise.all(sessions.map((id) => this.deps.signals(id).catch(() => null)))
    ).filter((t): t is string => !!t);
    const now = this.deps.now?.() ?? Date.now();
    const next = new Map<string, ConfirmedDialogReport>();
    for (const { provider, adapter } of this.deps.adapters()) {
      if (!adapter.signalled) continue;
      const told = new Set(texts.flatMap((t) => adapter.signalled!(t)));
      for (const nativeId of told) {
        const session = await this.deps.conversation(provider, nativeId).catch(() => null);
        if (!session || next.has(session.id)) continue;
        const target = await adapter.target(session, false).catch(() => null);
        const call = await target?.confirmed?.().catch(() => null);
        if (!call) continue;
        const before = this.open.get(session.id);
        next.set(session.id, {
          sessionId: session.id,
          callId: call.callId,
          tool: call.tool,
          at: before?.callId === call.callId ? before.at : now,
        });
      }
    }
    this.open = next;
    const list = [...next.values()].sort((a, b) => a.sessionId.localeCompare(b.sessionId));
    const signature = JSON.stringify(list);
    if (signature !== this.sent) {
      const generation = this.generation;
      await this.deps.report(list);
      if (generation === this.generation) this.sent = signature;
    }
    return list;
  }
}
