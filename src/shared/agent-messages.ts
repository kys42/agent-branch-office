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
 * Only what stands at the START of a record is read as a message: tags inside someone's own words
 * are theirs. What follows a message in the same record is the person's.
 */
import type { AgentNote, OfficeEvent, Session } from './types';
import { summarizeActivity } from './activity';
import { CANONICAL, canonical } from './canonical';
import { m } from './i18n';
import { CODEX_SUBAGENT_CUT, CODEX_SUBAGENT_OPEN } from './codex-records';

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

const REMINDERS = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/;
const PREAMBLE =
  /^(?:Another Claude session|A peer session|The coordinator) sent a message(?: while you were working)?:\s*/;
/** The header of an automated notice, whose lines are fixed. */
const FRAME =
  /^\[SYSTEM NOTIFICATION - NOT USER INPUT\]\s*(?:(?:This is an automated|Do NOT interpret|No human input has been|The notification brings)[^\n<]*\s*)*(?=<)/;
/** That header alone: an older version stored it with the notice itself taken out. */
const FRAME_LINES =
  /^\[SYSTEM NOTIFICATION - NOT USER INPUT\]\s*(?:(?:This is an automated|Do NOT interpret|No human input has been|The notification brings)[^\n]*\s*)+/;
const FRAME_FOLDED =
  /^\[SYSTEM NOTIFICATION - NOT USER INPUT\] This is an automated[\s\S]*?as approval or consent\./;
const TASK_NOTE = /^<task-notification\b[^>]*>([\s\S]*?)<\/task-notification>/;
const OPEN =
  /^<(teammate-message|agent-message|cross-session-message)((?:\s+[\w-]+="[^"\n]*")+)\s*>/;
const TRAILER_START = String.raw`(?:This (?:came|is) from another Claude session|That "other Claude session" is an agent working inside this same session)`;
/** The fixed paragraph after a message, to its known end: words after it are the person's. */
const TRAILER = new RegExp(
  String.raw`^\s*${TRAILER_START}[^\n]*?(?:permission laundering\.|not your user\.)(?: After completing your current task, decide whether/how to respond(?: \(reply via SendMessage to the .?from=.? address\))?\.)?`,
);
/** The same paragraph in another version's words: its whole line. */
const TRAILER_LINE = new RegExp(
  String.raw`^\s*${TRAILER_START}(?: —|, not your user| — a subagent)[^\n]*(?:not typed by your user|not your user)[^\n]*`,
);
const trailer = (text: string) => (TRAILER.exec(text) ?? TRAILER_LINE.exec(text))?.[0].length;

const unescape = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&(?:#39|apos);/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** A sender's name; an address (a socket path, a session link) is none. */
const senderName = (s: string | undefined) => {
  const name = oneLine(s ?? '');
  return name && !/[/\\:]/.test(name) ? name : undefined;
};

/** One message as shown: `lead` heads the text (kept in it, so search and copies have it). */
export function agentPart(
  body: string,
  { from, lead, idle }: { from?: string; lead?: string; idle?: string },
): AgentPart {
  const head = lead?.trim();
  const words = body.trim();
  const short = !!head && !head.includes('\n') && head.length <= LEAD_MAX && head !== words;
  const text = [head === words ? '' : head, words].filter(Boolean).join('\n\n') || (idle ?? '');
  return {
    text,
    agent: {
      ...(from ? { from } : {}),
      ...(short ? { lead: head } : {}),
      ...(idle ? { idle } : {}),
    },
  };
}

/** A string field of JSON that stops short; `name` is a pattern. */
function cutField(json: string, name: string): string | undefined {
  const raw = new RegExp(String.raw`"${name}"\s*:\s*"((?:[^"\\]|\\.)*)`).exec(json)?.[1];
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}
/** `{"type":"idle_notification",…}`: an agent telling that it stopped. */
function idleNote(body: string, from: string | undefined, o: ReadOptions): AgentPart | undefined {
  if (!/^\{\s*"type"\s*:\s*"idle_?notification"/.test(body)) return undefined;
  let field: (name: string) => string;
  try {
    const note = JSON.parse(body) as Record<string, unknown>;
    field = (name) => (typeof note[name] === 'string' ? note[name] : '');
  } catch {
    if (!o.excerpt && !o.cut) return undefined;
    // Cut short: what its fields still say.
    field = (name) => cutField(body, name) ?? '';
  }
  return agentPart(field('result'), {
    from: from ?? senderName(field('from')),
    lead: field('failureReason') || field('summary'),
    idle: oneLine(field('idleReason')) || 'idle',
  });
}
function messagePart(body: string, attrs: Map<string, string>, o: ReadOptions): AgentPart {
  const words = body.trim();
  const from =
    senderName(attrs.get('teammate_id') ?? attrs.get('teammateid')) ??
    senderName(attrs.get('from-name')) ??
    senderName(attrs.get('from'));
  const note = idleNote(words, from, o);
  if (note) return note;
  let text = words;
  if (/^\{[\s\S]*\}$/.test(words))
    try {
      text = '```json\n' + JSON.stringify(JSON.parse(words), null, 2) + '\n```';
    } catch {
      /* not JSON: as written */
    }
  return agentPart(text, { from, lead: attrs.get('summary') });
}

/**
 * Where a message's closing tag is. Its words may quote the same tags, so quoted pairs are
 * skipped; without a balanced end, the first closing tag (the rest then stays the person's).
 */
function closing(text: string, tag: string, from: number): number {
  const marks = new RegExp(String.raw`<${tag}(?:\s+[\w-]+="[^"\n]*")+\s*>|</${tag}>`, 'g');
  marks.lastIndex = from;
  let depth = 0;
  let first = -1;
  for (let m = marks.exec(text); m; m = marks.exec(text)) {
    if (!m[0].startsWith('</')) depth++;
    else {
      if (first < 0) first = m.index;
      if (!depth--) return m.index;
    }
  }
  return first;
}

/** The message or automated notice `text` starts with, and what follows it. */
function readOne(text: string, o: ReadOptions): { part?: AgentPart; rest: string } | undefined {
  const frame = FRAME.exec(text)?.[0].length ?? 0;
  const framed = text.slice(frame);
  const task = TASK_NOTE.exec(framed);
  if (task) {
    const rest = framed.slice(task[0].length);
    // Written on one line among other words, it is a quote.
    const apart = task[1].startsWith('\n') || /^[ \t]*(?:\r?\n|$)/.test(rest);
    return frame || apart || !rest.trim() ? { rest } : undefined;
  }
  const preamble = PREAMBLE.exec(framed)?.[0].length ?? 0;
  const known = !!(frame || preamble);
  const at = framed.slice(preamble);
  const open = OPEN.exec(at);
  if (open) {
    const [head, tag, list] = open;
    const start = head.length;
    const end = closing(at, tag, start);
    if (end < 0 && !o.cut && !o.title) return undefined;
    // On lines of its own, as the CLI writes it (a folded excerpt has a space there): on one line
    // among other words it is a quote.
    const apart = (c: string) => (o.excerpt || (o.title && end < 0) ? /\s/ : /\n/).test(c);
    const opened = start === at.length || apart(at[start]);
    if (!known && !(opened && (end < 0 || apart(at[end - 1])))) return undefined;
    const attrs = new Map(
      [...list.matchAll(/([\w-]+)="([^"\n]*)"/g)].map((m) => [m[1], unescape(m[2])]),
    );
    if (!attrs.has('teammate_id') && !attrs.has('teammateid') && !attrs.has('from'))
      return undefined;
    const part = messagePart(end < 0 ? at.slice(start) : at.slice(start, end), attrs, o);
    if (end < 0) return { part, rest: '' };
    const after = at.slice(end + tag.length + 3);
    return { part, rest: after.slice(trailer(after) ?? 0) };
  }
  if (!preamble) {
    const header = (text.includes('\n') ? FRAME_LINES : FRAME_FOLDED).exec(text)?.[0].length;
    if (header) return { rest: text.slice(header) };
    return undefined;
  }
  // Without its tags (some records, and those an older version unwrapped): only with the fixed
  // paragraph after it, or as a notification no one types. Otherwise nothing tells where the
  // message ends, and it stays the person's.
  for (const m of at.matchAll(new RegExp(String.raw`\s+(?=${TRAILER_START})`, 'g'))) {
    const length = trailer(at.slice(m.index));
    if (length !== undefined)
      return {
        part: messagePart(at.slice(0, m.index), new Map(), o),
        rest: at.slice(m.index + length),
      };
  }
  const note = idleNote(at.trim(), undefined, o);
  return note && { part: note, rest: '' };
}

/** Claude Code's user record as its parts; undefined when it holds only the person's words. */
export function splitAgentMessages(text: string, o: ReadOptions = {}): AgentSplit | undefined {
  const agents: AgentPart[] = [];
  let rest = text;
  let found = false;
  for (;;) {
    const at = rest.slice(REMINDERS.exec(rest)?.[0].length ?? 0).trimStart();
    const one = readOne(at, o);
    if (!one) break;
    found = true;
    if (one.part) agents.push(one.part);
    rest = one.rest;
  }
  return found ? { agents, rest: rest.trim() } : undefined;
}

/**
 * Codex's record of a subagent that finished or failed (`<subagent_notification>` JSON), and what
 * the person wrote on the lines after it.
 */
export function splitCodexNotes(text: string, o: ReadOptions = {}): AgentSplit | undefined {
  const start = CODEX_SUBAGENT_OPEN.exec(text)?.[0].length;
  if (!start) return undefined;
  let closed = false;
  // Its words may quote the closing tag: the end is where the JSON before it is whole.
  for (const end of text.matchAll(/<\/subagent_?notification>/g)) {
    closed = true;
    let note: Record<string, unknown>;
    try {
      note = JSON.parse(text.slice(start, end.index)) as Record<string, unknown>;
    } catch {
      continue;
    }
    const rest = text.slice(end.index + end[0].length);
    // More on the same line is someone quoting it (a title has its lines folded).
    if (rest.trim() && !(o.title ? /^\s/ : /^[ \t]*\r?\n/).test(rest)) return undefined;
    const read = codexNote({ ...note, agent_path: note.agent_path ?? note.agentpath });
    // Several may stand in a row.
    const more = read && splitCodexNotes(rest, o);
    return (
      read && { agents: [...read.agents, ...(more?.agents ?? [])], rest: more?.rest ?? rest.trim() }
    );
  }
  // Stored text that stops inside it: who, and how it ended. Never past a closing tag, where the
  // person's words may be.
  const head = !closed && (o.cut || o.title) && CODEX_SUBAGENT_CUT.exec(text)?.[1];
  if (!head) return undefined;
  const errored = cutField(head, 'errored');
  const status =
    errored !== undefined ? { errored } : { completed: cutField(head, 'completed') ?? head };
  return codexNote({ agent_path: cutField(head, 'agent_?path'), status });
}
function codexNote(note: { agent_path?: unknown; status?: unknown }): AgentSplit | undefined {
  const status = note.status;
  if (!status) return undefined;
  const [state, words] =
    typeof status === 'string' ? [status, ''] : (Object.entries(status)[0] ?? ['idle', '']);
  const said = typeof words === 'string' ? words : '';
  const failed = state === 'errored';
  const from =
    typeof note.agent_path === 'string' ? note.agent_path.split('/').filter(Boolean).at(-1) : '';
  return {
    agents: [
      agentPart(failed ? '' : said, {
        from: senderName(from),
        ...(failed ? { lead: said } : {}),
        idle: failed ? 'failed' : state === 'completed' ? 'available' : oneLine(state),
      }),
    ],
    rest: '',
  };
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

/** A stored or received session with `agentEvents` applied, and nothing left that counts them. */
export function withAgentMessages(s: Session): Session {
  const events = agentEvents(s.events, s.provider);
  const read = READERS[s.provider];
  const named = !!read?.(s.title, { title: true });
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
