import { CLAUDE_LIVE_REPLY_HOOKS, CLAUDE_LIVE_REPLY_SINCE } from '../live-reply/claude.js';
import { CLAUDE_SIGNAL_SETTINGS, CLAUDE_SIGNALS_SINCE } from '../prompts/claude-signals.js';
import { gte } from 'semver';

/**
 * The `--settings` a built-in Claude session gets, for that session only: the signals of its
 * dialogs (#513, as they are) and its replies while it writes them. Claude Code takes one
 * `--settings`, so both go in one value, from the version that knows them all.
 */
export const CLAUDE_BUILTIN_SETTINGS = JSON.stringify({
  hooks: { ...JSON.parse(CLAUDE_SIGNAL_SETTINGS).hooks, ...CLAUDE_LIVE_REPLY_HOOKS },
});

export const CLAUDE_BUILTIN_SETTINGS_SINCE = gte(CLAUDE_SIGNALS_SINCE, CLAUDE_LIVE_REPLY_SINCE)
  ? CLAUDE_SIGNALS_SINCE
  : CLAUDE_LIVE_REPLY_SINCE;
