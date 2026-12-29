/**
 * Claude Code's hooks as signals for sessions the app starts itself (the built-in terminal,
 * #513): which call's dialog is open, and which calls got their answer. A session elsewhere (tmux,
 * Orca) gets no hooks: the screen and the transcript tell it as before. The signals only ever add
 * to the screen and the transcript: what they cannot tell for sure, they leave out, and the
 * common flow goes on as for any session (`claude-target.ts`).
 *
 * The hooks come in the session's own `--settings` (never the person's settings files): every
 * event runs one shell command that keeps only the event's name, the session, the tool, the call
 * id and a subagent's id — the event's own, never those inside a tool's input or response — one
 * line each, in the file `$AGENT_OFFICE_SIGNALS` names (left alone when unset). No input,
 * command, answer or path is written. The command always exits 0 and prints nothing, so Claude
 * Code never shows it: an http hook was measured to print `hook failed ECONNREFUSED` in the
 * conversation once the app is gone, while the built-in session lives on in its daemon.
 *
 * Measured on Claude Code 2.1.348 (a disposable tmux server, 2026-12-16):
 *
 * - `PreToolUse` (with `tool_use_id`) comes ~60 ms before a dialog is drawn, then
 *   `PermissionRequest` (no `tool_use_id`, same `tool_name`) as it is drawn — for
 *   AskUserQuestion, ExitPlanMode and a permission alike. A call that needs no dialog has no
 *   `PermissionRequest`.
 * - `PostToolUse` (with `tool_use_id`, and for AskUserQuestion `tool_response.answers`) comes once
 *   the call ran: right as a question or plan dialog closes, after the command for a Bash allowed.
 * - Denied (No, Esc): no hook at all, not even `Stop`. The transcript's error result tells it.
 * - `Notification` (`permission_prompt`) came ~6 s after the dialog: not used.
 * - With any hook set, the transcript has the call's `tool_use` as soon as the dialog shows (a
 *   `--safe-mode` session, no hooks, wrote it only after the answer).
 */
import { SIGNALS_ENV } from '../terminal-host.js';

/** The first Claude Code these hooks were measured on; older ones get none (screen only). */
export const CLAUDE_SIGNALS_SINCE = '2.1.348';

/** Each line's start: the format of what follows (`v2`: the event's own pairs only). */
const FORMAT = 'v2 ';

/**
 * The `awk` program that keeps the event's own pairs, in plain POSIX `awk` (macOS and Linux,
 * nothing to install). A tool's input or response may hold the same keys (an MCP tool taking a
 * `session_id`, an `agent_id` in a main-agent call): their values must never reach the disk.
 *
 * It drops every escape (`\x`), so each remaining `"` opens or closes a string; split on it, the
 * pieces alternate between text outside strings (whose `{ [ } ]` set the depth) and strings. A
 * listed key at depth 1, followed by `:` and a string, gives its value — kept only when it looks
 * like an id (letters, digits, `_ . : -`, at most 200). Nothing else is printed.
 */
const AWK = [
  '{ gsub(/\\\\./, ""); n = split($0, p, "\\""); d = 0; o = "";',
  'for (i = 1; i <= n; i++) {',
  'if (i % 2) { t = p[i]; d += gsub(/\\{/, "", t) + gsub(/\\[/, "", t);',
  'd -= gsub(/\\}/, "", t) + gsub(/\\]/, "", t); continue }',
  'if (d != 1 || i + 2 > n) continue;',
  'if (p[i] !~ /^(hook_event_name|session_id|tool_use_id|tool_name|agent_id)$/) continue;',
  'if (p[i + 1] !~ /^[ \\t]*:[ \\t]*$/) continue;',
  'if (p[i + 2] !~ /^[A-Za-z0-9_.:-]+$/ || length(p[i + 2]) > 200) continue;',
  'o = o " \\"" p[i] "\\":\\"" p[i + 2] "\\"" }',
  'printf "%s", o }',
].join(' ');

/**
 * The hook command. It always reads the whole event, even with no file named: Claude Code writes
 * the event to its stdin, and a hook that stopped reading early would break that pipe. A line
 * with none of the pairs is not written. The file is the owner's alone (`umask 077`), errors are
 * silenced, it exits 0 and prints nothing.
 */
const COMMAND =
  `{ umask 077; f="$${SIGNALS_ENV}"; ` +
  `if [ -n "$f" ]; then s=$(tr -d '\\n\\r' | awk '${AWK}'); ` +
  // `awk` puts a space before each pair: right after the format's name.
  `[ -z "$s" ] || printf '${FORMAT.trim()}%s\\n' "$s" >> "$f"; ` +
  `else cat >/dev/null; fi; } 2>/dev/null; exit 0`;

const hook = (matcher?: string) => [
  {
    ...(matcher ? { matcher } : {}),
    // Seconds: a hook that hangs never holds the session up for long.
    hooks: [{ type: 'command', command: COMMAND, timeout: 5 }],
  },
];

/** The `--settings` value: hooks only, for this session only. */
export const CLAUDE_SIGNAL_SETTINGS = JSON.stringify({
  hooks: {
    PreToolUse: hook('*'),
    PermissionRequest: hook('*'),
    PostToolUse: hook('*'),
    UserPromptSubmit: hook(),
  },
});

/** What the hooks said, read from the end of the session's file. */
export interface ClaudeSignals {
  /**
   * The dialog Claude Code drew last (`PermissionRequest`) and nothing has closed since: its
   * tool, and the calls of that tool it may be for (started, not answered when it was drawn). A
   * denial sends no hook: the transcript closes those (`claude-target.ts` settles it).
   */
  open: { tool: string; calls: string[] } | null;
  /** Calls that got their answer and ran (`PostToolUse`). */
  done: Set<string>;
}

const PAIR = /"(hook_event_name|session_id|tool_use_id|tool_name|agent_id)":"([^"]*)"/g;

/**
 * The signals of conversation `sessionId` (the process record's), null when the file says nothing
 * of it. A line is read only when whole (it ends in a newline: the last may still be written) and
 * with each key once; a subagent's (`agent_id`, the event's own) is not the conversation's. A line
 * not read changes nothing: what was open stays open, and the screen and transcript decide.
 */
export function parseClaudeSignals(text: string, sessionId: string): ClaudeSignals | null {
  let seen = false;
  let open: ClaudeSignals['open'] = null;
  const done = new Set<string>();
  let pending: { id: string; tool: string }[] = [];
  for (const line of text.split('\n').slice(0, -1)) {
    if (!line.startsWith(FORMAT)) continue;
    const pairs = new Map<string, string>();
    let twice = false;
    for (const [, key, value] of line.matchAll(PAIR)) {
      if (pairs.has(key)) twice = true;
      pairs.set(key, value);
    }
    if (pairs.has('agent_id') || twice) continue;
    if (pairs.get('session_id') !== sessionId) continue;
    const event = pairs.get('hook_event_name');
    if (!event) continue;
    seen = true;
    const callId = pairs.get('tool_use_id');
    const tool = pairs.get('tool_name') ?? '';
    switch (event) {
      case 'PreToolUse':
        if (callId) pending.push({ id: callId, tool });
        break;
      case 'PermissionRequest':
        if (!tool) break;
        open = { tool, calls: pending.filter((p) => p.tool === tool).map((p) => p.id) };
        break;
      case 'PostToolUse':
        if (!callId) break;
        done.add(callId);
        pending = pending.filter((p) => p.id !== callId);
        // The dialog was this call's, or may have been: which dialog shows is no longer told.
        if (open?.calls.includes(callId)) open = null;
        break;
      case 'UserPromptSubmit':
        // A new prompt: whatever dialog there was is gone.
        open = null;
        pending = [];
        break;
    }
  }
  return seen ? { open, done } : null;
}

const SESSION = /"session_id":"([A-Za-z0-9_.:-]{1,200})"/;

/** The conversation that wrote this file last: what its terminal session runs. */
export function lastSignalled(text: string): string | undefined {
  for (const line of text.split('\n').slice(0, -1).reverse()) {
    const id = line.startsWith(FORMAT) && line.match(SESSION)?.[1];
    if (id) return id;
  }
}

/**
 * The conversations (native ids) whose hooks in this file say a dialog is open now: where to look
 * closer (`PromptTarget.confirmed`), never an answer by itself.
 */
export function signalledConversations(text: string): string[] {
  const ids = new Set<string>();
  for (const line of text.split('\n').slice(0, -1))
    if (line.startsWith(FORMAT)) {
      const id = line.match(SESSION)?.[1];
      if (id) ids.add(id);
    }
  return [...ids].filter((id) => parseClaudeSignals(text, id)?.open);
}
