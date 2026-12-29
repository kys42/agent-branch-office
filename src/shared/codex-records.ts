/**
 * Codex puts a skill file into the turn as a user-role record: `<skill>`, its `<name>` and
 * `<path>`, then the file, then `</skill>`. It is not the person's words; their request comes as
 * its own message. Words that only sit inside a `<skill>` tag are still the person's.
 */
export const CODEX_SKILL_FILE =
  /^<skill>\s*<name>[^<>\n]+<\/name>\s*<path>[^<>\n]+<\/path>[\s\S]*<\/skill>$/;
/** Codex's user-role record of a subagent's end: nothing but the tag and its JSON. */
export const CODEX_SUBAGENT_NOTE =
  /^\s*<subagent_?notification>\s*(\{[\s\S]*\})\s*<\/subagent_?notification>\s*$/;
/** The same cut before its end: a notice excerpt (`…`), or where stored text stops. */
export const CODEX_SUBAGENT_CUT =
  /^<subagent_?notification>\s*(\{\s*"agent_?(?:path|id)"[\s\S]*?)…?$/;
/** The same record as a notice excerpt keeps it: spacing folded, cut short (`messageExcerpt`). */
export const CODEX_SKILL_EXCERPT = /^<skill> ?<name>[^<>]+<\/name> ?<path>[^<>]+<\/path>/;
