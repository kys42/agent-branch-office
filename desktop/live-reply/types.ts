import type { Provider } from '../../src/shared/types.js';

/** One part of a message an agent is writing, as its own session told it. */
export interface LiveBatch {
  /** The conversation (the agent's own id). */
  nativeId: string;
  /** The message, as the agent's display names it. */
  message: string;
  /** Which part of the message this is, from 0. */
  index: number;
  /** The message's last part. */
  final: boolean;
  text: string;
  /** The folder it works in then: what the person leaves out of the office is by folder. */
  cwd?: string;
  /** Its record, where told: a folder of records may be left out too. */
  record?: string;
}

/**
 * How one agent tells what it is writing (desktop/live-replies.ts holds the common part): what its
 * session leaves in a file, read here.
 */
export interface LiveReplyAdapter {
  provider: Provider;
  /**
   * The conversations a session's command line names (none known: empty); null when it was not
   * launched with this agent's hook, so it never tells anything.
   */
  launched(argv: readonly string[]): string[] | null;
  /**
   * What a file holds: a part of the conversation's own message; `ignored`, something of this
   * agent that is not (a subagent's); null when it is not this agent's, or not whole yet.
   */
  parse(text: string): LiveBatch | 'ignored' | null;
}
