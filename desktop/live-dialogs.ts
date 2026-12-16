import type { Provider, SessionIdentity } from '../src/shared/types.js';
import type { ConfirmedCall, DialogCheck, PromptAdapter } from './prompts/types.js';

/**
 * How long a confirmed dialog is kept while it cannot be looked at (a list, signal, terminal or
 * screen read failed): a look that fails once never drops the card, one that keeps failing does.
 */
export const HOLD_MS = 10_000;

/** One confirmed open dialog, as the office takes it (server/adapters/live-dialog.ts). */
export interface ConfirmedDialogReport extends ConfirmedCall {
  /** The office session it is in. */
  sessionId: string;
  /** When it was confirmed open first (ms). */
  at: number;
}

export interface LiveDialogDeps {
  /**
   * The terminal sessions whose programs give their own signals, by id (none: an empty list; a
   * failed read throws). A session no longer listed has ended.
   */
  sessions(): Promise<string[]>;
  /** A session's signals as they are now (`HostIO.signals`), null when it has none; throws when unread. */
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
 * signals nothing is told and nothing changes. A dialog leaves the list at once only when it is
 * closed for sure (its answer told, the screen showing no dialog or another call's) or its
 * terminal session ended; while it cannot be looked at, it is kept up to `HOLD_MS` after it was
 * last confirmed. Reports only when the list changes; a failed report, or one the office may have
 * lost since (`forget`), is sent again on the next look.
 */
const UNKNOWN: DialogCheck = { kind: 'unknown' };

export class LiveDialogs {
  /** By office session: what was reported, from which terminal, last confirmed when. */
  private open = new Map<
    string,
    { report: ConfirmedDialogReport; terminal: string; seen: number }
  >();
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
    const now = this.deps.now?.() ?? Date.now();
    const next: typeof this.open = new Map();
    /** Kept as it was (not known now), while it was confirmed recently. */
    const keep = (id: string) => {
      const held = this.open.get(id);
      if (held && !next.has(id) && now - held.seen <= HOLD_MS) next.set(id, held);
    };
    const sessions = await this.deps.sessions().catch(() => null);
    if (sessions === null) for (const id of this.open.keys()) keep(id);
    else {
      const texts = new Map<string, string>();
      const unread = new Set<string>();
      await Promise.all(
        sessions.map(async (terminal) => {
          try {
            const text = await this.deps.signals(terminal);
            if (text) texts.set(terminal, text);
          } catch {
            unread.add(terminal);
          }
        }),
      );
      for (const [id, held] of this.open) if (unread.has(held.terminal)) keep(id);
      for (const { provider, adapter } of this.deps.adapters()) {
        if (!adapter.signalled) continue;
        for (const [terminal, text] of texts)
          for (const nativeId of adapter.signalled(text)) {
            const session = await this.deps.conversation(provider, nativeId).catch(() => undefined);
            if (session === undefined) {
              // Not known now: what this terminal had stays as it was.
              for (const [id, held] of this.open) if (held.terminal === terminal) keep(id);
              continue;
            }
            if (!session || next.has(session.id)) continue;
            const check: DialogCheck = await adapter
              .target(session, false)
              .then((target) => target?.confirmed?.() ?? UNKNOWN)
              .catch(() => UNKNOWN);
            if (check.kind === 'unknown') keep(session.id);
            if (check.kind !== 'open') continue;
            const before = this.open.get(session.id)?.report;
            next.set(session.id, {
              report: {
                sessionId: session.id,
                callId: check.call.callId,
                tool: check.call.tool,
                at: before?.callId === check.call.callId ? before.at : now,
              },
              terminal,
              seen: now,
            });
          }
      }
    }
    this.open = next;
    const list = [...next.values()]
      .map((held) => held.report)
      .sort((a, b) => a.sessionId.localeCompare(b.sessionId));
    const signature = JSON.stringify(list);
    if (signature !== this.sent) {
      const generation = this.generation;
      await this.deps.report(list);
      if (generation === this.generation) this.sent = signature;
    }
    return list;
  }
}
