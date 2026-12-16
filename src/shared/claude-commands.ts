/**
 * Claude Code does not record a slash command as the person typed it. It writes the command as
 * tags in a user record: a command that expands into a prompt for the model (a custom command,
 * a skill) as `<command-message>name</command-message> <command-name>/name</command-name>
 * <command-args>…</command-args>`, followed by the expanded prompt as an `isMeta` user record; a
 * local command (`/usage`, `/model` …) starts with `<command-name>` instead (2.1.322 `kO`).
 *
 * The office shows and matches the command as typed (`/name args`). Read by the ingest (what the
 * conversation, titles, notices and briefs get) and by the app, for records an older version
 * stored or a peer sent with the tags still in them.
 */
export interface SlashCommand {
  /** The command with its slash: `/work-manager`, `/plugin:skill`. */
  command: string;
  /** What followed it, trimmed; empty when nothing did. */
  args: string;
  /** As typed: `/work-manager args`. */
  text: string;
  /** A command Claude Code ran itself (`<command-name>` first), not a prompt for the model. */
  local: boolean;
}

const TAGS = new Set(['command-message', 'command-name', 'command-args']);
const OPEN = /^\s*<([a-z-]+)>/;
const NAME = /^\/?([^\s<>/][^\s<>]{0,199})$/;

/**
 * The command a Claude Code record holds, when the record is nothing but its command tags (text
 * around or between them, or any other tag, means it is not one: a message that only mentions
 * the tags stays as written).
 */
export function claudeSlashCommand(text: string): SlashCommand | undefined {
  const tags = new Map<string, string>();
  let rest = text;
  let first: string | undefined;
  while (rest.trim()) {
    const open = OPEN.exec(rest);
    if (!open || !TAGS.has(open[1]) || tags.has(open[1])) return undefined;
    const name = open[1];
    const close = rest.indexOf(`</${name}>`, open[0].length);
    if (close < 0) return undefined;
    tags.set(name, rest.slice(open[0].length, close).trim());
    first ??= name;
    rest = rest.slice(close + name.length + 3);
  }
  // An older record names the command only in its message (`review is running…`).
  const named = tags.get('command-name') || tags.get('command-message')?.split(/\s/)[0] || '';
  const name = NAME.exec(named)?.[1];
  if (!name) return undefined;
  const args = (tags.get('command-args') ?? '').trim();
  const command = `/${name}`;
  return {
    command,
    args,
    text: args ? `${command} ${args}` : command,
    local: first === 'command-name',
  };
}

/**
 * A notice excerpt (`messageExcerpt`, 800 characters) of a long command still in its tags: the
 * header whole, the arguments cut short with `…` before their closing tag.
 */
function cutCommand(text: string): SlashCommand | undefined {
  if (!text.endsWith('…')) return undefined;
  const open = text.lastIndexOf('<command-args>');
  if (open < 0 || text.includes('</command-args>', open)) return undefined;
  const head = claudeSlashCommand(`${text.slice(0, open)}<command-args></command-args>`);
  if (!head || head.local) return undefined;
  const args = text.slice(open + '<command-args>'.length).trim();
  return { ...head, args, text: `${head.command} ${args}` };
}

/**
 * A request's text as the person typed it: a prompt command's tags read back to `/name args`.
 * Anything else, a local command's record included, is returned unchanged.
 */
export function typedRequest(text: string): string {
  const slash = claudeSlashCommand(text);
  return slash && !slash.local ? slash.text : text;
}

/**
 * A Claude session's requests as the person typed them: one an older version stored (or a peer
 * sent) still in its command tags reads as `/name args`, with its `command`, as the ingest now
 * records it. Other agents' words, and everything else, stay as they are.
 */
export function typedEvents<
  T extends { kind: string; text: string; command?: string; excerpt?: boolean },
>(events: T[], provider: string | undefined): T[] {
  if (provider !== 'claude') return events;
  let changed = false;
  const out = events.map((e) => {
    if (e.kind !== 'user' || e.command) return e;
    const slash = claudeSlashCommand(e.text) ?? (e.excerpt ? cutCommand(e.text) : undefined);
    if (!slash || slash.local) return e;
    changed = true;
    return { ...e, text: slash.text, command: slash.command };
  });
  return changed ? out : events;
}

/**
 * The slash command a request starts with (`OfficeEvent.command`), for the conversation to show
 * apart from its words. Only when it leads the text it belongs to.
 */
export function requestCommand(e: {
  kind: string;
  text: string;
  command?: string;
}): { command: string; args: string } | undefined {
  if (e.kind !== 'user' || !e.command) return undefined;
  const t = e.text.trimStart();
  if (t === e.command || t.startsWith(`${e.command} `) || t.startsWith(`${e.command}\n`))
    return { command: e.command, args: t.slice(e.command.length).trim() };
  return undefined;
}
