/**
 * Messages an agent sent this session, which the CLIs record in the user role although the person
 * did not write them. Claude Code wraps them (2.1.358) as
 *
 *     Another Claude session sent a message:
 *     <agent-message from="worker">
 *     words, or a JSON notification
 *     </agent-message>
 *
 *     This came from another Claude session — not typed by your user, …
 *
 * with `<teammate-message teammate_id="…" summary="…">` for a team and `<cross-session-message
 * from="…" from-name="…">` for another session; the first and the last line may be missing. The
 * ingest reads them into events of their own (`kind: 'agent'`), and so do the store and the peer
 * import for records an older version kept as the person's.
 *
 * `envelopes.ts` finds them; what follows a message in the same record is the person's.
 */
import type { AgentNote, OfficeEvent, Session } from './types';
import { summarizeActivity } from './activity';
import { CANONICAL, canonical } from './canonical';
import { m } from './i18n';
import { redact } from './redact';
import { scanEnvelopes } from './envelopes';

export interface AgentPart {
  text: string;
  agent: AgentNote;
}
export interface AgentSplit {
  /** The agents' messages, in order. Empty when the record only held automated notices. */
  agents: AgentPart[];
  /** What the person wrote after them, untouched; empty when they wrote nothing. */
  rest: string;
}
export interface ReadOptions {
  /** A stored notice excerpt: line breaks folded, `_` and backticks gone (`messageExcerpt`). */
  excerpt?: boolean;
  /** The stored text was cut: a message whose tag has no end runs to the end. */
  cut?: boolean;
  /** A title made of a record's first words: cut, its line breaks possibly folded. */
  title?: boolean;
}

/** Stored event text stops here (`redact`). */
const STORED_LIMIT = 6000;
/** A summary or reason longer than this belongs in the body, not in the line above it. */
const LEAD_MAX = 300;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** A sender's name; an address (a socket path, a session link) is none. */
const senderName = (s: string | undefined) => {
  const name = oneLine(s ?? '');
  return name && !/[/\\:]/.test(name) ? name : undefined;
};

/** A token right after an escape (`\nsk-…` in JSON left as written), where `redact` sees one word. */
const ESCAPED_TOKEN =
  /(\\(?:[nrtbf]|u[\da-f]{4}))((?:sk-|gh[pousr]_?|github_?pat_?|xox[baprs]-)[\w-]+)/gi;
/** A notice excerpt has no `_` left (`messageExcerpt`): the tokens it would hide in. */
const FOLDED_TOKEN = /\b(?:gh[pousr]|githubpat)(?=[a-z]*[A-Z0-9])[A-Za-z0-9]{16,}\b/g;
const unfold = (t: string) =>
  t.replace(/^(githubpat|gh.)/, (p) => (p === 'githubpat' ? 'github_pat_' : `${p}_`));
/** Secrets out, whole, before anything is clipped: a clipped one would not be recognized. */
const hide = (s: string) =>
  redact(
    s
      .replace(FOLDED_TOKEN, unfold)
      .replace(
        ESCAPED_TOKEN,
        (_, escape: string, token: string) => escape + redact(token.replace(FOLDED_TOKEN, unfold)),
      ),
    Infinity,
  );
/** Each string a JSON value holds without its secrets, keys too. */
function hideAll(value: unknown): unknown {
  if (typeof value === 'string') return hide(value);
  if (Array.isArray(value)) return value.map(hideAll);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [hide(k), hideAll(v)]));
  return value;
}

/**
 * One message as shown: `lead` heads the text (kept in it, so search and copies have it). Every
 * message is made here, whether just collected, stored by an older version or sent by a peer, so
 * this is where secrets go: what was read before may only now be decoded.
 */
function agentPart(body: string, note: { from?: string; lead?: string; idle?: string }): AgentPart {
  const from = note.from && hide(note.from).slice(0, 120);
  const idle = note.idle && hide(note.idle).slice(0, 80);
  const head = note.lead && hide(note.lead).trim();
  const words = hide(body).trim();
  const short = !!head && !head.includes('\n') && head.length <= LEAD_MAX && head !== words;
  const text = [head === words ? '' : head, words].filter(Boolean).join('\n\n') || (idle ?? '');
  return {
    text: hide(text).slice(0, STORED_LIMIT),
    agent: {
      ...(from ? { from } : {}),
      ...(short ? { lead: head } : {}),
      ...(idle ? { idle } : {}),
    },
  };
}

/** A string field of JSON that stops short, decoded; `name` is a pattern. */
function cutField(json: string, name: string): string | undefined {
  const raw = new RegExp(String.raw`"${name}"\s*:\s*"((?:[^"\\]|\\.)*)`).exec(json)?.[1];
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(
      `"${raw.replace(/\\u[\da-f]{0,3}$/i, '').replace(/\r?\n/g, '\\n')}"`,
    ) as string;
  } catch {
    return raw;
  }
}
/** `{"type":"idle_notification",…}`: an agent telling that it stopped. */
function idleNote(body: string, from: string | undefined, cut: boolean): AgentPart | undefined {
  if (!/^\{\s*"type"\s*:\s*"idle_?notification"/.test(body)) return undefined;
  let field: (name: string) => string;
  try {
    const note = JSON.parse(body) as Record<string, unknown>;
    field = (name) => (typeof note[name] === 'string' ? note[name] : '');
  } catch {
    if (!cut) return undefined;
    // Cut short: what its fields still say.
    field = (name) => cutField(body, name) ?? '';
  }
  return agentPart(field('result'), {
    from: from ?? senderName(field('from')),
    lead: field('failureReason') || field('summary'),
    idle: oneLine(field('idleReason')) || 'idle',
  });
}
function messagePart(body: string, attrs: Map<string, string>, cut: boolean): AgentPart {
  const words = body.trim();
  const from =
    senderName(attrs.get('teammate_id') ?? attrs.get('teammateid')) ??
    senderName(attrs.get('from-name')) ??
    senderName(attrs.get('from'));
  const note = idleNote(words, from, cut);
  if (note) return note;
  let text = words;
  if (/^\{[\s\S]*\}$/.test(words))
    try {
      text = '```json\n' + JSON.stringify(hideAll(JSON.parse(words)), null, 2) + '\n```';
    } catch {
      /* not JSON: as written */
    }
  return agentPart(text, { from, lead: attrs.get('summary') });
}

/** Claude Code's user record as its parts; undefined when it holds only the person's words. */
export function splitAgentMessages(text: string, o: ReadOptions = {}): AgentSplit | undefined {
  return split(text, 'claude', o);
}
/** Codex's user-role record of subagents that ended, and what the person wrote after it. */
export function splitCodexNotes(text: string, o: ReadOptions = {}): AgentSplit | undefined {
  return split(text, 'codex', o);
}
function split(text: string, source: 'claude' | 'codex', o: ReadOptions): AgentSplit | undefined {
  const read = scanEnvelopes(text, {
    source,
    folded: o.excerpt || o.title,
    cut: o.cut || o.title,
    title: o.title,
  });
  return (
    read && {
      agents: read.envelopes.flatMap((e) =>
        e.kind === 'message'
          ? [messagePart(e.body, e.attrs, e.cut)]
          : e.kind === 'subagent'
            ? codexPart(e.body, e.cut)
            : [],
      ),
      rest: read.rest,
    }
  );
}
function codexPart(body: string, cut: boolean): AgentPart[] {
  if (!cut) {
    const note = JSON.parse(body) as Record<string, unknown>;
    return codexNote({ ...note, agent_path: note.agent_path ?? note.agentpath });
  }
  // Who, and how it ended, as far as the text goes.
  const errored = cutField(body, 'errored');
  const status =
    errored !== undefined ? { errored } : { completed: cutField(body, 'completed') ?? body };
  return codexNote({ agent_path: cutField(body, 'agent_?path'), status });
}
function codexNote(note: { agent_path?: unknown; status?: unknown }): AgentPart[] {
  const status = note.status ?? 'idle';
  const [state, words] =
    typeof status === 'string' ? [status, ''] : (Object.entries(status)[0] ?? ['idle', '']);
  const said = typeof words === 'string' ? words : '';
  const failed = state === 'errored';
  const from =
    typeof note.agent_path === 'string' ? note.agent_path.split('/').filter(Boolean).at(-1) : '';
  return [
    agentPart(failed ? '' : said, {
      from: senderName(from),
      ...(failed ? { lead: said } : {}),
      idle: failed ? 'failed' : state === 'completed' ? 'available' : oneLine(state),
    }),
  ];
}

/** How each agent's records are read; one that wraps no such messages has none. */
const READERS: Record<string, (text: string, o: ReadOptions) => AgentSplit | undefined> = {
  claude: splitAgentMessages,
  codex: splitCodexNotes,
};

/**
 * Ids of a record's messages: the person's words keep the record's own id (their notice, their
 * bookmark); a record without any gives it to its first message.
 */
export const agentEventId = (id: string, index: number, withPerson: boolean) =>
  index === 0 && !withPerson ? id : `${id}:agent${index}`;
/** The record an event id belongs to. */
export const recordId = (id: string) => id.replace(/:agent\d+$/, '');

type Stored = Pick<OfficeEvent, 'id' | 'kind' | 'text' | 'agent' | 'command' | 'excerpt'>;
/**
 * Events an older version (or peer) kept as the person's, with the agents' messages in them as
 * events of their own. Everything else is returned as it is.
 */
export function agentEvents<T extends Stored>(
  events: T[],
  provider: string | undefined,
  /** These are retained notice excerpts (`messageExcerpt`), not records whole or merely cut. */
  folded = false,
): T[] {
  const read = provider && READERS[provider];
  if (!read) return events;
  let changed = false;
  const out = events.flatMap((e): T[] => {
    if (e.kind !== 'user' || e.command) return [e];
    // A notice excerpt ends in `…`; a peer's event stops at 2,000 characters in a snapshot.
    const cut = e.excerpt
      ? e.text.endsWith('…') || e.text.length >= 2000
      : e.text.length >= STORED_LIMIT;
    const split = read(e.text, { cut, excerpt: folded });
    if (!split) return [e];
    changed = true;
    return [
      ...split.agents
        .filter((a) => a.text)
        .map(
          (a, i) => ({ ...e, ...a, kind: 'agent', id: agentEventId(e.id, i, !!split.rest) }) as T,
        ),
      ...(split.rest ? [{ ...e, text: split.rest }] : []),
    ];
  });
  return changed ? out : events;
}

/** Whether a title was made of an agent's message rather than the person's words. */
export const agentTitle = (title: string, provider: string) =>
  !!READERS[provider]?.(title, { title: true });

/** A stored or received session with `agentEvents` applied, and nothing left that counts them. */
export function withAgentMessages(s: Session): Session {
  const events = agentEvents(s.events, s.provider);
  const read = READERS[s.provider];
  const named = agentTitle(s.title, s.provider);
  const asked =
    s.activity?.kind === 'request' &&
    (events !== s.events || !!read?.(s.activity.text, { cut: true, excerpt: true }));
  if (events === s.events && !named && !asked) return s;
  const next = { ...s, events };
  if (asked) {
    next.activity = summarizeActivity(events, s.observedStatus ?? s.status, s.updatedAt, CANONICAL);
    next.action = next.activity.text;
  }
  if (named)
    next.title =
      oneLine(events.find((e) => e.kind === 'user')?.text ?? '').slice(0, 140) ||
      canonical().server.session.untitled(s.project);
  return next;
}

/** An agent message as shown: who, the line above the words, and the words. */
export function agentMessage(e: Pick<OfficeEvent, 'kind' | 'text' | 'agent'>) {
  if (e.kind !== 'agent') return undefined;
  const { from, lead, idle } = e.agent ?? {};
  const head = lead && e.text.startsWith(lead) ? lead : undefined;
  const body = head ? e.text.slice(head.length).trimStart() : idle && e.text === idle ? '' : e.text;
  return { from, lead: head, idle, body };
}

/** The one line above an agent message's words: who stopped and why, or its summary. */
export function agentLine(e: Pick<OfficeEvent, 'kind' | 'text' | 'agent'>): string {
  const a = agentMessage(e);
  if (!a?.idle) return a?.lead ?? '';
  const states: Record<string, string> = m().conversation.agentState;
  const state = Object.hasOwn(states, a.idle) ? states[a.idle] : a.idle;
  return [a.from, state, a.lead].filter(Boolean).join(' · ');
}
/** An agent message as copied or handed on: its line and its words. Other events: their text. */
export function eventText(e: Pick<OfficeEvent, 'kind' | 'text' | 'agent'>): string {
  const a = agentMessage(e);
  return a ? [agentLine(e), a.body].filter(Boolean).join('\n\n') : e.text;
}
