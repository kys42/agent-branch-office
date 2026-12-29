/**
 * Claude Code's `MessageDisplay` hook as the source of live replies, for sessions the app starts
 * itself (the built-in terminal). The hook runs each time a batch of whole lines is ready to be
 * drawn (https://code.claude.com/docs/en/hooks#messagedisplay), and Claude Code waits for it
 * before drawing them, so it does as little as can be: one `cat` of the event into a file of its
 * own. Everything else is the app's work.
 *
 * Unlike the signals (desktop/prompts/claude-signals.ts, which never write any content and stay as
 * they are), this file holds what Claude writes, so where it goes is held tight:
 *
 * - `$AGENT_OFFICE_LIVE_REPLY` names `<folder>/<session>`; the event goes to `<that>.<pid>`, the
 *   owner's alone (`umask 077` in a 0700 folder).
 * - `<folder>/<session>.on` is there only while the app listens to that session (running, setting
 *   on, screen not hidden, its project not left out): without it the hook reads the event and
 *   writes nothing.
 * - An app that died without taking it away leaves at most `FILES` files of `BLOCKS` blocks each
 *   per session, which its next start clears. `ulimit -f` holds a file to that; the signal it
 *   would send is ignored, so `cat` just fails and the rest of the event is still read.
 * - It prints nothing and exits 0 whatever happens: Claude Code then draws its own text.
 *
 * A file per event rather than one that grows: nothing is ever cut or removed while it is being
 * appended to, and each goes as soon as it is read.
 */
import { LIVE_REPLY_ENV } from '../terminal-host.js';
import type { LiveReplyAdapter } from './types.js';

/** The first Claude Code with the hook, by its documentation. */
export const CLAUDE_LIVE_REPLY_SINCE = '2.1.152';

/** Most files a session may leave unread. */
const FILES = 400;
/** `ulimit -f`: 512-byte blocks in `sh` (256 KB; some shells count 1 KB blocks). */
const BLOCKS = 512;

const COMMAND =
  `{ umask 077; f="$${LIVE_REPLY_ENV}"; ` +
  // Not marked: nobody listens. The rest is the shell's own doing, no process.
  `if [ -n "$f" ] && [ -e "$f.on" ] && set -- "$f".* && [ $# -lt ${FILES} ]; then ` +
  `trap '' XFSZ; ulimit -f ${BLOCKS}; cat > "$f.$$" || cat >/dev/null; ` +
  `else cat >/dev/null; fi; } 2>/dev/null; exit 0`;

/** The hook as Claude Code's settings take it. Seconds: the display never waits longer. */
export const CLAUDE_LIVE_REPLY_HOOKS = {
  MessageDisplay: [{ hooks: [{ type: 'command', command: COMMAND, timeout: 2 }] }],
};

const ID = /^[A-Za-z0-9_.:-]{1,200}$/;

export const claudeLiveReplies: LiveReplyAdapter = {
  provider: 'claude',
  launched(argv) {
    if (!argv.some((word) => word.includes(`$${LIVE_REPLY_ENV}`))) return null;
    // A fork names both: its own and the one it goes on from.
    return ['--session-id', '--resume'].flatMap((flag) => {
      const id = argv[argv.indexOf(flag) + 1];
      return argv.includes(flag) && id && ID.test(id) ? [id] : [];
    });
  },
  parse(text) {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(text);
    } catch {
      return null; // Still being written, or cut at the limit.
    }
    if (event?.hook_event_name !== 'MessageDisplay') return null;
    // A subagent's or a teammate's words are not this conversation's reply.
    if (event.agent_id !== undefined && event.agent_id !== null) return 'ignored';
    const { session_id: nativeId, message_id: message, index, final, delta } = event;
    if (
      typeof nativeId !== 'string' ||
      !ID.test(nativeId) ||
      typeof message !== 'string' ||
      !ID.test(message) ||
      typeof index !== 'number' ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      typeof delta !== 'string'
    )
      return 'ignored';
    return {
      nativeId,
      message,
      index,
      final: final === true,
      text: delta,
      ...(typeof event.cwd === 'string' && { cwd: event.cwd }),
      ...(typeof event.transcript_path === 'string' && { record: event.transcript_path }),
    };
  },
};
