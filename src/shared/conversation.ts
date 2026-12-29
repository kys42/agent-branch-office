import { messageExcerpt } from './activity';
import type { OfficeEvent, OfficeNotice } from './types';
import { liveLabels } from './labels';
import { CODEX_SKILL_EXCERPT, CODEX_SKILL_FILE } from './codex-records';
import { requestCommand, typedEvents } from './claude-commands';
import { agentLine, agentMessage } from './agent-messages';

export type ConversationKind = 'request' | 'progress' | 'reply' | 'message' | 'agent' | 'work';
export type ConversationFilter = 'all' | Exclude<ConversationKind, 'work'>;
export const CONVERSATION_LABELS: Record<ConversationKind, string> = liveLabels(
  (t) => t.shared.conversation,
);
/** A public assistant message is final only when its source provides completion evidence. */
export function conversationKind(e: OfficeEvent): ConversationKind {
  if (e.kind === 'user') return 'request';
  if (e.kind === 'agent') return 'agent';
  if (e.kind !== 'assistant') return 'work';
  return e.phase === 'final' ? 'reply' : e.phase === 'commentary' ? 'progress' : 'message';
}
export function conversationEvents(events: OfficeEvent[], provider?: string) {
  const out: OfficeEvent[] = [],
    seen = new Map<string, number>();
  for (const e of events) {
    // Codex may expose both message and event forms. Different phases are not duplicates.
    const key = `${e.kind}:${e.phase ?? ''}:${e.agent?.from ?? ''}:${e.agent?.idle ?? ''}:${e.text}`;
    if (
      // Claude Code records a message once: the same short words twice were said twice.
      !(provider === 'claude' && e.kind === 'assistant') &&
      ['user', 'agent', 'assistant'].includes(e.kind) &&
      Math.abs(e.at - (seen.get(key) ?? -Infinity)) < 3000
    )
      continue;
    seen.set(key, e.at);
    out.push(e);
  }
  return out;
}

/**
 * Fill gaps in bounded source windows with explicitly labelled, locally retained excerpts.
 * `provider`: the session's agent, whose records an older version may have stored as written
 * (a Claude slash command in its tags, a Codex skill file kept as a request).
 */
export function retainedConversation(
  events: OfficeEvent[],
  notices: OfficeNotice[],
  provider?: string,
) {
  // A Codex skill file an older version (or peer) kept as a request is not the person's words.
  const result =
    provider === 'codex'
      ? events.filter((e) => e.kind !== 'user' || !CODEX_SKILL_FILE.test(e.text))
      : [...events];
  for (const n of notices) {
    if (!['request', 'progress', 'reply', 'message'].includes(n.kind)) continue;
    // Kept by an older version for a record that is not the person's words (a Codex skill file):
    // the whole record when the excerpt holds its end, its start when it was cut before that.
    if (
      provider === 'codex' &&
      n.kind === 'request' &&
      (n.text.includes('</skill>') || !n.text.endsWith('…')
        ? CODEX_SKILL_FILE
        : CODEX_SKILL_EXCERPT
      ).test(n.text)
    )
      continue;
    const kind = n.kind === 'request' ? 'user' : 'assistant';
    const phase = n.phase ?? (n.kind === 'progress' ? 'commentary' : undefined);
    if (
      result.some(
        (e) =>
          e.id === n.eventId ||
          (e.kind === kind &&
            e.phase === phase &&
            Math.abs(e.at - n.at) < 3000 &&
            messageExcerpt(e.text, 800) === n.text),
      )
    )
      continue;
    result.push({
      id: n.eventId,
      kind,
      phase,
      at: n.at,
      text: n.text,
      sourceRef: `notice:${n.id}`,
      excerpt: true,
    });
  }
  return conversationEvents(
    typedEvents(result, provider).sort((a, b) => a.at - b.at),
    provider,
  );
}

/**
 * The messages of a loaded stretch of the record. Excerpts fill gaps only within it: with more to
 * read before or after it, an older (or newer) notice waits for its page, so a message not yet
 * read is never shown as if the record had lost it.
 */
export function loadedConversation(
  events: OfficeEvent[],
  notices: OfficeNotice[],
  o: { provider?: string; older?: boolean; newer?: boolean },
) {
  const first = o.older ? events[0]?.at : undefined;
  const last = o.newer ? events.at(-1)?.at : undefined;
  return retainedConversation(
    events,
    notices.filter(
      (n) => (first === undefined || n.at >= first) && (last === undefined || n.at <= last),
    ),
    o.provider,
  );
}

/** What the conversation is set to show: the kinds left out are not drawn at all. */
export interface ConversationView {
  filter: ConversationFilter;
  tools: boolean;
  hideProgress: boolean;
}
/** One bubble, or a run of tool work folded into one group. */
export interface ConversationGroup {
  id: string;
  events: OfficeEvent[];
  work: boolean;
}
export function conversationGroups(
  events: OfficeEvent[],
  { filter, tools, hideProgress }: ConversationView,
): ConversationGroup[] {
  const out: ConversationGroup[] = [];
  for (const e of events) {
    const category = conversationKind(e);
    const work = category === 'work';
    if (work ? !tools || filter !== 'all' : filter !== 'all' && category !== filter) continue;
    if (hideProgress && category === 'progress' && filter === 'all') continue;
    const last = out.at(-1);
    if (work && last?.work) last.events.push(e);
    else out.push({ id: e.id, events: [e], work });
  }
  return out;
}

/**
 * A message as its bubble shows it: a slash command the person typed as a chip with its arguments
 * as the words; another agent's message with who stopped and why (or its summary) on a line above
 * its words.
 */
export function messageShown(e: OfficeEvent): { command?: string; line?: string; body: string } {
  const slash = requestCommand(e);
  if (slash) return { command: slash.command, body: slash.args };
  const note = agentMessage(e);
  return note ? { line: agentLine(e) || undefined, body: note.body } : { body: e.text };
}
