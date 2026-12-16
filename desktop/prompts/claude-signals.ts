/**
 * Claude Code's hooks as signals for sessions the app starts itself (the built-in terminal,
 * #513): which call's dialog is open, and which calls got their answer. A session elsewhere (tmux,
 * Orca) gets no hooks: the screen and the transcript tell it as before.
 *
 * The hooks come in the session's own `--settings` (never the person's settings files): every
 * event runs one shell command that keeps only the event's name, the session, the tool and the
 * call id, one line each, in the file `$AGENT_OFFICE_SIGNALS` names (left alone when unset). No
 * input, command, answer or path is written. The command always exits 0 and prints nothing, so
 * Claude Code never shows it: an http hook was measured to print `hook failed ECONNREFUSED` in the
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

/**
 * The hook command. It always reads the whole event, even with no file named: Claude Code writes
 * the event to its stdin, and a hook that stopped reading early would break that pipe. `grep -o`
 * keeps only `"key":"value"` pairs of the listed keys: inside a JSON string every quote is
 * escaped, so a command or an answer can never show such a pair. A nested object (a tool's input)
 * could: a line holding any key twice is never read (see `parseClaudeSignals`).
 */
const COMMAND =
  `f="$${SIGNALS_ENV}"; [ -n "$f" ] || { cat >/dev/null; exit 0; }; ` +
  `s=$(tr -d '\\n' | grep -oE '"(hook_event_name|session_id|tool_use_id|tool_name|agent_id)":"[^"]*"' | tr '\\n' ' '); ` +
  `printf 'v1 %s\\n' "$s" 2>/dev/null >> "$f"; exit 0`;

const hook = (matcher?: string) => [
  { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: COMMAND }] },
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
   * The dialog Claude Code drew last and nothing has closed since: its tool, and its call when
   * exactly one call of that tool waits (two at once leave it unknown).
   */
  open: { tool: string; callId?: string } | null;
  /** Calls that got their answer and ran (`PostToolUse`). */
  done: Set<string>;
}

const PAIR = /"(hook_event_name|session_id|tool_use_id|tool_name|agent_id)":"([^"]*)"/g;

/**
 * The signals of conversation `sessionId` (the process record's), null when the file says nothing
 * of it. Lines of a subagent (`agent_id`) are left out: its dialogs are not the conversation's.
 */
export function parseClaudeSignals(text: string, sessionId: string): ClaudeSignals | null {
  let seen = false;
  let open: ClaudeSignals['open'] = null;
  const done = new Set<string>();
  const pending: { id: string; tool: string }[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('v1 ')) continue;
    // Each key once, or the line is not read: a tool's input holding one of these keys would make
    // it a guess which pair is the event's. Unread, it may hide a dialog or an answer: nothing
    // is taken as open until the next prompt, and the transcript tells what was answered.
    const first = new Map<string, string>();
    let twice = false;
    for (const [, key, value] of line.matchAll(PAIR)) {
      if (first.has(key)) twice = true;
      first.set(key, value);
    }
    if (twice) {
      if (line.includes(`"session_id":"${sessionId}"`)) {
        seen = true;
        open = null;
        pending.length = 0;
      }
      continue;
    }
    const callId = first.get('tool_use_id');
    if (first.get('session_id') !== sessionId || first.has('agent_id')) continue;
    seen = true;
    const tool = first.get('tool_name') ?? '';
    switch (first.get('hook_event_name')) {
      case 'PreToolUse':
        if (callId) pending.push({ id: callId, tool });
        break;
      case 'PermissionRequest': {
        const waiting = pending.filter((p) => p.tool === tool && !done.has(p.id));
        open = { tool, ...(waiting.length === 1 ? { callId: waiting[0].id } : {}) };
        break;
      }
      case 'PostToolUse':
        if (!callId) break;
        done.add(callId);
        if (open?.callId === callId) open = null;
        break;
      case 'UserPromptSubmit':
        // A new prompt: whatever dialog there was is gone.
        open = null;
        pending.length = 0;
        break;
    }
  }
  return seen ? { open, done } : null;
}
