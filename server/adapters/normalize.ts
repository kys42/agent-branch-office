import { admissible, editLocation, toolLocation, wrappedLocations } from './working-location.js';
import { OutputTracker } from './outputs.js';
import { latestTaskStart } from '../../src/shared/lifecycle.js';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { lastMentions } from '../../src/shared/links.js';
import { resolveIdentity } from './identity.js';
import type {
  Mood,
  OfficeEvent,
  Provider,
  Session,
  Usage,
  UsageEntry,
  WorkingLocation,
} from '../../src/shared/types.js';
import { summarizeActivity } from '../../src/shared/activity.js';
import { runtimeObservation, deriveState } from '../../src/shared/runtime.js';
import { messagesFor, type Locale } from '../../src/shared/i18n/index.js';
import { CANONICAL, canonical } from '../../src/shared/canonical.js';
import { inputRequest } from './requests.js';
import { claudeSlashCommand } from '../../src/shared/claude-commands.js';
import {
  agentEventId,
  agentMessage,
  splitAgentMessages,
  splitCodexNotes,
  type AgentSplit,
} from '../../src/shared/agent-messages.js';
import { CODEX_SKILL_FILE } from '../../src/shared/codex-records.js';
export { deriveState } from '../../src/shared/runtime.js';

type Obj = Record<string, any>;
/**
 * Tools that wait for the person: a question (AskUserQuestion, Codex request_user_input) or a
 * plan to approve (Claude Code plan mode ends with ExitPlanMode). Until their result arrives the
 * colleague is calling.
 */
export const REQUEST_INPUT_TOOL = /AskUserQuestion|request_user_input|ExitPlanMode/;
export const PLAN_APPROVAL_TOOL = /ExitPlanMode/;
/** The native tool-call id that pairs a call with its result, when the source provides one. */
const call = (value: unknown): Pick<OfficeEvent, 'callId'> =>
  typeof value === 'string' && value && value.length <= 200 ? { callId: value } : {};
const publicPhase = (value: unknown): OfficeEvent['phase'] =>
  value === 'commentary'
    ? 'commentary'
    : ['final', 'final_answer'].includes(String(value))
      ? 'final'
      : undefined;
export const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex').slice(0, 20);
/**
 * Removes secrets. Collected records use the canonical placeholders (localized on read);
 * text written straight for a reader (notes, handoff) passes that reader's language.
 */
export function redact(value: unknown, limit = 6000, locale: Locale = CANONICAL): string {
  const t = messagesFor(locale).shared.redaction;
  return String(value ?? '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(
      /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?-----END [\w ]*PRIVATE KEY-----/g,
      t.privateKey,
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]+)\b/g,
      t.token,
    )
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization)\s*["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;}&]+/gi,
      (_, prefix: string) => prefix + t.hidden,
    )
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, () => `Bearer ${t.hidden}`)
    .slice(0, limit);
}
/** A secret value: never one that already is a placeholder (`[`…) or a variable (`$`…). */
const VALUE = String.raw`(?![\[$])[^\s"',;}&]+`;
/**
 * `redact` plus more secret shapes, for text that has no stored history: the questions and plans
 * of open requests, and what a permission prompt's screen shows. Event text keeps `redact` as it
 * was, so the notices built from it (their text and version) never change for existing data.
 */
export function redactStrict(value: unknown, limit = 6000, locale: Locale = CANONICAL): string {
  const t = messagesFor(locale).shared.redaction;
  const hide = (_: string, prefix: string) => prefix + t.hidden;
  const text = String(value ?? '')
    .replace(
      /\b(?:hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16})\b/g,
      t.token,
    )
    // Environment-style secrets: AWS_SECRET_ACCESS_KEY=…, GITHUB_TOKEN=…, DB_PASSWORD=… — never
    // a pure number (MAX_TOKEN=4096) or a variable (`${{ secrets.X }}`).
    .replace(
      new RegExp(
        String.raw`\b([A-Z][A-Z0-9_]*_(?:SECRET_ACCESS_KEY|SECRET_KEY|SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?)\s*=\s*["']?)(?!\d+(?:[\s"',;}&]|$))${VALUE}`,
        'g',
      ),
      hide,
    )
    // Command-line secrets: --password x, --token=x.
    .replace(
      new RegExp(
        String.raw`(--(?:password|passwd|token|secret|api-key|access-token)(?:=|\s+)["']?)${VALUE}`,
        'gi',
      ),
      hide,
    )
    // mysql -pSECRET, within the same command only.
    .replace(
      new RegExp(
        String.raw`(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n;&|]*?\s-p)${VALUE}`,
        'g',
      ),
      hide,
    )
    // curl/wget -u user:pass, within the same command only.
    .replace(
      new RegExp(
        String.raw`(\b(?:curl|wget)\b[^\n;&|]*?\s(?:-u|--user)(?:=|\s+)["']?[^\s:"']+:)(?![\[$])[^\s"']+`,
        'g',
      ),
      hide,
    )
    // Credentials in an address: scheme://user:pass@host.
    .replace(
      /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)(?![[$])[^\s@/]+@/gi,
      (_, prefix: string) => `${prefix}${t.hidden}@`,
    );
  return redact(text, limit, locale);
}
export const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
export function timestamp(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e11 ? v * 1000 : v;
  const n = Date.parse(String(v ?? ''));
  return Number.isFinite(n) ? n : fallback;
}
export function contentText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c
    .filter((b) => b && ['text', 'input_text', 'output_text'].includes(b.type))
    .map((b) => b.text ?? '')
    .join('\n');
}
/**
 * The agents' messages in a Claude user record. Each text block is read on its own, so one that
 * follows the person's own block is still found; the person's blocks stay in order.
 */
function agentSplit(content: unknown): AgentSplit | undefined {
  const blocks =
    typeof content === 'string'
      ? [content]
      : Array.isArray(content)
        ? content.filter((b) => b?.type === 'text').map((b) => String(b.text ?? ''))
        : [];
  const read = blocks.map((text) => ({ text, split: splitAgentMessages(text) }));
  if (!read.some((b) => b.split)) return undefined;
  return {
    agents: read.flatMap((b) => b.split?.agents ?? []),
    rest: read
      .map((b) => (b.split ? b.split.rest : b.text))
      .filter(Boolean)
      .join('\n'),
  };
}
/** Claude Code's note that the person stopped the turn (Esc), recorded in the user role. */
const INTERRUPTED = /^\s*\[Request interrupted by user[^\]\n]*\]\s*$/i;
/**
 * A background task's notice on lines of its own, or first in the record on a line of its own; on
 * one line among other words it is a quote.
 */
const TASK_NOTICE =
  /(?<![\s\S])(?:\s*<task-notification\b[^>]*>(?:(?!<\/task-notification>)[^\n])*<\/task-notification>[ \t]*\n)+|^[ \t]*<task-notification\b[^>]*>\n[\s\S]*?<\/task-notification>[ \t]*$|^\s*<task-notification\b[^>]*>(?:(?!<\/task-notification>)[\s\S])*<\/task-notification>\s*(?![\s\S])/gm;
/** A background task's notice without its end. */
const CUT_TASK_NOTICE = /^<task-notification\b[^>]*>\s*<(?![\s\S]*<\/task-notification>)/;
/** As versions before agent messages (#565) read a prompt: `identityWords`. */
const OLD_TASK_NOTICE = /<task-notification\b[^>]*>[\s\S]*?<\/task-notification>/gi;
const OLD_TEAMMATE_OPEN = String.raw`<teammate-message(?:\s+[\w-]+="[^"]*")*\s*>`;
const OLD_TEAMMATE = new RegExp(
  String.raw`${OLD_TEAMMATE_OPEN}([\s\S]*?)<\/teammate-message>`,
  'gi',
);
const OLD_TEAMMATE_DANGLING = new RegExp(String.raw`^\s*${OLD_TEAMMATE_OPEN}\s*`, 'i');
/**
 * What a user record without a native id is known by. Never change how it reads: its notices,
 * bookmarks and archived events are found by the hash of it.
 */
const identityWords = (t: string) => cleanPrompt(t, true);
export function cleanPrompt(t: string, old = false): string {
  const teammates = (s: string) =>
    old
      ? s
          .replace(OLD_TEAMMATE, (_, words: string) => words.trim())
          .replace(OLD_TEAMMATE_DANGLING, '')
      : s;
  return teammates(
    t
      .replace(
        /<(?:environment_context|permissions instructions|system-reminder|user_instructions|INSTRUCTIONS|available_skills|system)[^>]*>[\s\S]*?<\/(?:environment_context|permissions instructions|system-reminder|user_instructions|INSTRUCTIONS|available_skills|system)>/gi,
        '',
      )
      .replace(/<in-app-browser-context\b[^>]*>[\s\S]*?<\/in-app-browser-context>/gi, '')
      // Harness notes recorded in the user role are not the person's words.
      .replace(old ? OLD_TASK_NOTICE : TASK_NOTICE, '')
      .replace(INTERRUPTED, ''),
  )
    .replace(
      /<external_codex_apps_open_page\b[^>]*>[\s\S]*?<\/external_codex_apps_open_page>/gi,
      '',
    )
    .replace(/^# AGENTS\.md instructions[\s\S]*/, '')
    .replace(/^\s*## My request:\s*/i, '')
    .trim();
}
/**
 * Claude Code's records of what ran in the CLI itself, never sent to the model: a local slash
 * command (`/usage`, `/cost`, `/model`, `/compact` …), whose record starts with `<command-name>`,
 * and its output, the caveat before it, and a `!` shell command with its output (2.1.322 `kO`,
 * `I4`). A command that expands into a prompt for the model (a custom command, a skill) starts
 * with `<command-message>` instead and stays a request. `line` is what the conversation shows
 * for the command; output and caveat show nothing.
 */
export function localCommand(text: string): { line?: string } | undefined {
  const t = text.trimStart();
  const tag = (name: string) =>
    new RegExp(String.raw`<${name}>([\s\S]*?)</${name}>`).exec(t)?.[1]?.trim() ?? '';
  // Redact the whole command first: clipping could cut a secret short of what redact matches.
  const clip = (s: string) => {
    const one = redact(s, 100_000).replace(/\s+/g, ' ').trim();
    return one.length > 120 ? one.slice(0, 119).trimEnd() + '…' : one;
  };
  if (t.startsWith('<command-name>')) {
    const name = tag('command-name').replace(/^\/+/, '');
    return name ? { line: clip(`/${name} ${tag('command-args')}`) } : {};
  }
  if (t.startsWith('<bash-input>')) {
    const command = tag('bash-input');
    return command ? { line: clip(`!${command}`) } : {};
  }
  if (/^<(?:local-command-(?:stdout|stderr|caveat)|bash-(?:stdout|stderr))>/.test(t)) return {};
  return undefined;
}
export function cleanTitle(value: unknown): string {
  // A title taken from a record's first words may start with an agent's message, cut short.
  const words = String(value ?? '');
  const read =
    splitAgentMessages(words, { title: true }) ?? splitCodexNotes(words, { title: true });
  const text = cleanPrompt(read?.rest ?? words);
  // A DB title can be a truncated prefix without its closing context tag.
  return /^\s*(?:#{1,3}\s*)?<(?:in-app-browser-context|environment_context|external_codex_apps_open_page|INSTRUCTIONS)\b/i.test(
    text,
  )
    ? ''
    : redact(text.replace(/\s+/g, ' ').trim(), 160);
}
export const emptyUsage = (): Usage => ({
  input: null,
  output: null,
  cached: null,
  total: null,
  contextUsed: null,
  contextWindow: null,
  scope: 'session',
  source: canonical().server.session.usageNotCollected,
});
export interface ParseOptions {
  /** Optional persistence sink for normalized events preceding the live tail. */
  onEarlier?: (events: Session['events']) => void;
  provider: Provider;
  sourcePath: string;
  now?: number;
  mtime: number;
  partial?: boolean;
  agentName?: string;
  nativeId?: string;
  title?: string;
  cwd?: string;
  branch?: string;
  model?: string;
  sourceKind?: 'jsonl' | 'sqlite';
}
/** Parsed sessions are canonical (see src/shared/canonical.ts), whatever the display language. */
export function parseRecords(raw: Obj[], opt: ParseOptions): Session {
  const now = opt.now ?? Date.now();
  const t = canonical().server;
  const resolved = resolveIdentity(raw, opt);
  const { owner, relation } = resolved;
  const isSubagent = relation.kind === 'subagent';
  const ownerAt = timestamp(owner.timestamp ?? resolved.ownerRecord?.timestamp, 0);
  const records = raw
    .map((r, i) => ({ r, i, at: timestamp(r.timestamp, opt.mtime) }))
    .filter(({ r, at }) => !isSubagent || !ownerAt || at >= ownerAt || r.type === 'session_meta')
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const authoritativeId = resolved.nativeId;
  let nativeId = authoritativeId;
  const sourceTitle = opt.title ?? resolved.title;
  let title = cleanTitle(sourceTitle),
    cwd = opt.cwd ?? null,
    branch = opt.branch ?? null,
    gitCommit: string | null = null,
    model = opt.model ?? null,
    version = 'unknown',
    parentId = relation.parentNativeId;
  let nativeTitle = !!cleanTitle(sourceTitle);
  let titleRank = nativeTitle ? 4 : 0;
  // An agent-team member goes by its member name, over a generated title; a name the person
  // gave the session (custom title) still wins.
  const member = cleanTitle(resolved.member);
  if (member && titleRank < 3.5) {
    title = member;
    titleRank = 3.5;
    nativeTitle = true;
  }
  let startedAt = opt.mtime,
    updatedAt = 0,
    status: Mood = 'idle',
    reason = t.reason.saved,
    usage = emptyUsage();
  const events: OfficeEvent[] = [];
  const seen = new Map<string, number>();
  const usageByMessage = new Map<string, Usage>();
  const usageEntries = new Map<string, UsageEntry>();
  // A repeated response can turn up after midnight. Keep its first observation and fullest usage.
  const recordUsage = (entry: UsageEntry) => {
    const previous = usageEntries.get(entry.id);
    if (!previous || previous.output <= entry.output)
      usageEntries.set(entry.id, { ...entry, at: previous?.at ?? entry.at });
  };
  let workingLocation: WorkingLocation | undefined;
  const hasNativeUsage = records.some(
    ({ r }) => r.type === 'token_usage_record' && r.payload?.usage && r.payload?.response_id,
  );
  let lastCodexTotal: string | undefined;
  // Where the session started: evidence there always counts (even in a support folder).
  let launch: string | undefined;
  // Claude tool calls wait for their result: a denied or failed call is no evidence.
  const pending = new Map<string, WorkingLocation>();
  /**
   * Work evidence of one tool call. Calls start where the record says (`cwd`): Claude writes the
   * shell's current directory on every record, and Codex runs in the turn's cwd.
   */
  const locate = (name: string, args: unknown, at: number, callId?: string) => {
    const wrapped =
      name === 'functions.exec' ||
      (name === 'exec' &&
        typeof args === 'string' &&
        /tools\.(?:exec_command|apply_patch)/.test(args));
    const here = cwd ?? undefined;
    const location = wrapped
      ? wrappedLocations(args, at, here).at(-1)
      : (editLocation(name, args, here, at) ?? toolLocation(name, args, at, here));
    if (!admissible(location, launch)) return;
    if (callId) pending.set(callId, location);
    else workingLocation = location;
  };
  const add = (
    r: Obj,
    at: number,
    kind: OfficeEvent['kind'],
    text: string,
    tool?: string,
    suffix = '',
    metadata: Pick<OfficeEvent, 'phase' | 'lifecycle' | 'callId' | 'command' | 'agent'> = {},
    /** The record's own words, when `text` reads them otherwise: an id without a native one. */
    identity = text,
  ): OfficeEvent | undefined => {
    if (!text.trim()) return;
    // An ordinal is local to a transport page, not a native event ID. Using it
    // across continuation files silently overwrites different turns.
    // An agent's message is in a user-role record, and was that before it was told apart.
    const fallback = hash(`${at}:${kind === 'agent' ? 'user' : kind}:${identity}`);
    // Two senders may say the same at once: the words alone then name the first one only.
    const said = (e: Pick<OfficeEvent, 'kind' | 'agent'>) =>
      JSON.stringify([e.kind, e.agent?.from, e.agent?.idle]);
    const taken = events[seen.get(fallback + suffix) ?? -1];
    const own =
      taken && said(taken) !== said({ kind, agent: metadata.agent })
        ? hash(`${fallback}:${said({ kind, agent: metadata.agent })}`)
        : fallback;
    const id = String(r.uuid ?? r.id ?? own) + suffix;
    const legacyId = String(r.uuid ?? r.id ?? r.ordinal ?? own) + suffix;
    const index = seen.get(id) ?? events.length;
    seen.set(id, index);
    events[index] = {
      id,
      ...(legacyId !== id ? { legacyId } : {}),
      at,
      kind,
      text: redact(text),
      tool,
      intent:
        kind === 'tool'
          ? REQUEST_INPUT_TOOL.test(tool ?? '')
            ? 'request-input'
            : 'tool-use'
          : undefined,
      ...metadata,
      sourceRef: `${opt.sourcePath}#${id}`,
    };
    updatedAt = Math.max(updatedAt, at);
    startedAt = Math.min(startedAt, at);
    return events[index];
  };
  // A helper nobody asked but another agent is named after that agent's message.
  let given = '';
  /**
   * The messages of other agents a user-role record holds (`AgentSplit`), as events of their
   * own. The session answers them, but nothing here is the person's request.
   */
  const agentNotes = (
    r: Obj,
    at: number,
    split: AgentSplit | undefined,
    withPerson: boolean,
    /** The record's `identityWords`. */
    words: string,
  ) => {
    // Redacted whole, then clipped: a clipped secret would no longer be recognized.
    const clip = (s: string | undefined, max: number) =>
      s ? redact(s, 100_000).slice(0, max) : undefined;
    split?.agents.forEach((part, i) => {
      const from = clip(part.agent.from, 120);
      const lead = clip(part.agent.lead, 1000);
      const idle = clip(part.agent.idle, 80);
      const agent = {
        ...(from ? { from } : {}),
        ...(lead ? { lead } : {}),
        ...(idle ? { idle } : {}),
      };
      const suffix = agentEventId('', i, withPerson);
      const e = add(r, at, 'agent', part.text, undefined, suffix, { agent }, words);
      if (!e) return;
      given ||= (agentMessage(e)?.body || e.text).slice(0, 140);
      set('think', t.reason.afterAgent);
    });
  };
  // Each tool call's input, by event id: read once the pass knows which calls are still open.
  const inputs = new Map<string, unknown>();
  // Files this record says the session made, and the Artifacts it linked (#350).
  const outputs = new OutputTracker();
  const set = (s: Mood, why: string) => {
    status = s;
    reason = why;
  };
  /**
   * A command run in Claude Code itself (`localCommand`): a small line in the conversation that
   * is no request and no activity. Status and the last activity time stay as they were, so an
   * idle colleague does not wake as if it answered.
   */
  const localLine = (r: Obj, at: number, line: string) => {
    const kept = updatedAt;
    add(r, at, 'lifecycle', t.event.localCommand(line), undefined, ':command');
    updatedAt = kept;
  };
  for (const { r, at } of records) {
    const p = r.payload ?? {};
    const m = r.message ?? {};
    if (r.sessionId && !authoritativeId) nativeId = r.sessionId;
    if (r.cwd) cwd = r.cwd;
    if (r.gitBranch) branch = r.gitBranch;
    if (r.version) version = String(r.version);
    if (r.type === 'session_meta' || r.type === 'session') {
      const metaId = p.id ?? p.session_id ?? p.thread_id ?? r.id ?? r.session_id;
      if (authoritativeId && metaId && metaId !== authoritativeId) continue;
      nativeId = authoritativeId;
      cwd = p.cwd ?? r.cwd ?? cwd;
      version = String(p.cli_version ?? r.version ?? version);
      branch = p.git?.branch ?? branch;
      gitCommit = p.git?.commit_hash ?? gitCommit;
      startedAt = Math.min(startedAt, timestamp(p.timestamp ?? r.timestamp, opt.mtime));
    }
    if (r.type === 'turn_context') {
      model = p.model ?? model;
      cwd = p.cwd ?? cwd;
    }
    if (r.type === 'model_change') model = r.modelId ?? model;
    const rank =
      r.type === 'custom-title' ? 4 : r.type === 'ai-title' ? 3 : r.type === 'agent-name' ? 2 : 0;
    const namedTitle = cleanTitle(r.customTitle ?? r.aiTitle ?? r.agentName ?? r.title);
    if (rank && rank >= titleRank && namedTitle) {
      title = namedTitle;
      titleRank = rank;
      nativeTitle = true;
    }
    if (r.type === 'summary' && !title) title = cleanTitle(r.summary);
    launch ??= cwd ?? undefined;
    if (r.type === 'response_item' && ['function_call', 'custom_tool_call'].includes(p.type)) {
      locate(String(p.name ?? ''), p.arguments ?? p.input, at);
      outputs.call(String(p.name ?? ''), p.arguments ?? p.input, cwd, p.call_id ?? undefined);
    }
    if (Array.isArray(m.content))
      for (const b of m.content)
        if (['tool_use', 'toolCall'].includes(b.type)) {
          locate(
            String(b.name ?? ''),
            b.input ?? b.arguments,
            at,
            b.type === 'tool_use' ? (b.id ?? undefined) : undefined,
          );
          outputs.call(String(b.name ?? ''), b.input ?? b.arguments, cwd, b.id ?? undefined);
        }
    if (r.type === 'token_usage_record') {
      const sample = p.usage;
      if (
        p.response_id &&
        sample &&
        num(sample.input_tokens) !== null &&
        num(sample.output_tokens) !== null
      ) {
        const cached = num(sample.cached_input_tokens) ?? 0;
        const write = num(sample.cache_write_input_tokens) ?? 0;
        const id = `response:${p.response_id}`;
        recordUsage({
          id,
          at,
          model,
          input: Math.max(0, sample.input_tokens - cached - write),
          output: sample.output_tokens,
          cached,
          cacheWrite: write,
          cacheWriteHour: 0,
        });
      }
      const u = p.thread_token_usage;
      if (u) {
        usage = {
          ...usage,
          input: num(u.input_tokens),
          output: num(u.output_tokens),
          cached: num(u.cached_input_tokens),
          total: num(u.total_tokens),
          source: 'Codex thread_token_usage',
          scope: 'session',
        };
      }
    }
    if (r.type === 'event_msg') {
      const type = p.type;
      if (type === 'token_count' && p.info) {
        const u = p.info.total_token_usage;
        const last = p.info.last_token_usage;
        const totalKey =
          u && [u.input_tokens, u.output_tokens, u.cached_input_tokens, u.total_tokens].join(':');
        // A native last-request sample tied to the cumulative snapshot is stable
        // across repeated token_count notifications. Never sum cumulative totals.
        if (
          !hasNativeUsage &&
          last &&
          totalKey &&
          totalKey !== lastCodexTotal &&
          num(last.input_tokens) !== null &&
          num(last.output_tokens) !== null
        ) {
          const cached = num(last.cached_input_tokens) ?? 0;
          recordUsage({
            id: `codex:${totalKey}`,
            at,
            model,
            input: Math.max(0, last.input_tokens - cached),
            output: last.output_tokens,
            cached,
            cacheWrite: 0,
            cacheWriteHour: 0,
          });
        }
        if (totalKey) lastCodexTotal = totalKey;
        if (u)
          usage = {
            ...usage,
            input: num(u.input_tokens),
            output: num(u.output_tokens),
            cached: num(u.cached_input_tokens),
            total: num(u.total_tokens),
            source: 'Codex total_token_usage',
            scope: 'session',
          };
        usage.contextWindow = num(p.info.model_context_window) ?? usage.contextWindow;
        usage.contextUsed = num(p.info.last_token_usage?.input_tokens) ?? usage.contextUsed;
      }
      if (type === 'task_started') {
        set('think', t.reason.taskStarted);
        add(r, at, 'lifecycle', t.event.turnStarted, undefined, '', { lifecycle: 'started' });
        usage.contextWindow = num(p.model_context_window) ?? usage.contextWindow;
      }
      if (type === 'task_complete') {
        set('done', t.reason.taskComplete);
        add(r, at, 'lifecycle', t.event.turnCompleted, undefined, '', { lifecycle: 'completed' });
      }
      if (type === 'turn_aborted') {
        set('idle', t.reason.turnAborted);
        add(r, at, 'lifecycle', t.event.turnAborted, undefined, '', { lifecycle: 'aborted' });
      }
      if (type === 'user_message') {
        const said = String(p.message ?? '');
        const notes = opt.provider === 'codex' ? splitCodexNotes(said) : undefined;
        const text = cleanPrompt(notes?.rest ?? said);
        const words = identityWords(said);
        agentNotes(r, at, notes, !!text, words);
        if (!title && text) title = text.slice(0, 140);
        add(r, at, 'user', text, undefined, '', {}, words);
        if (text) set('think', t.reason.afterUser);
      }
      if (type === 'agent_message' && !['analysis', 'reasoning'].includes(p.phase ?? p.channel)) {
        const e = add(r, at, 'assistant', String(p.message ?? ''), undefined, '', {
          phase: publicPhase(p.phase ?? p.channel),
        });
        outputs.say(String(p.message ?? ''), at, cwd, e?.id);
      }
      if (type === 'patch_apply_end' && p.success === true) outputs.applied(p.changes, at, cwd);
    }
    if (r.type === 'response_item') {
      if (p.type === 'message' && ['user', 'assistant'].includes(p.role)) {
        if (p.role === 'assistant' && ['analysis', 'reasoning'].includes(p.phase ?? p.channel))
          continue;
        const said = contentText(p.content);
        const own = { ...r, id: p.id ?? r.id };
        const notes =
          p.role === 'user' && opt.provider === 'codex' ? splitCodexNotes(said) : undefined;
        const text = p.role === 'user' ? cleanPrompt(notes?.rest ?? said) : said;
        const words = p.role === 'user' ? identityWords(said) : text;
        agentNotes(own, at, notes, !!text, words);
        // A skill file Codex expanded into the turn, like Claude Code's `isMeta` skill body:
        // the person's own words come as their own message.
        if (p.role === 'user' && CODEX_SKILL_FILE.test(text)) continue;
        if (p.role === 'user' && !title && text) title = text.slice(0, 140);
        const e = add(
          own,
          at,
          p.role,
          text,
          undefined,
          '',
          { phase: publicPhase(p.phase ?? p.channel) },
          words,
        );
        if (p.role === 'assistant') outputs.say(text, at, cwd, e?.id);
        if (p.role === 'user' && text) set('think', t.reason.afterUser);
      }
      if (['function_call', 'custom_tool_call'].includes(p.type)) {
        const tool = String(p.name ?? 'tool');
        const e = add(
          { ...r, id: p.call_id ?? p.id },
          at,
          'tool',
          t.event.toolRun(tool),
          tool,
          '',
          call(p.call_id),
        );
        if (e?.intent === 'request-input') inputs.set(e.id, p.arguments ?? p.input);
        set(
          tool.includes('request_user_input') ? 'call' : 'work',
          tool.includes('request_user_input') ? t.reason.inputTool : t.reason.toolCall,
        );
      }
      if (['function_call_output', 'custom_tool_call_output'].includes(p.type)) {
        const e = add(
          { ...r, id: `${p.call_id ?? p.id}:result` },
          at,
          'result',
          String(typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '')).slice(
            0,
            1800,
          ),
          undefined,
          '',
          call(p.call_id),
        );
        // After its event: an output it reports is placed there in the chat (#358).
        outputs.result(
          p.call_id ?? undefined,
          typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? ''),
          at,
          false,
          undefined,
          e?.id,
        );
        set('work', t.reason.toolResultWaiting);
      }
    }
    // Claude Code keeps what a person types mid-turn as a queued command, not a user message.
    const queued = r.type === 'attachment' ? r.attachment : null;
    if (queued?.type === 'queued_command') {
      const human =
        (queued.origin?.kind ?? 'human') === 'human' &&
        (queued.commandMode ?? 'prompt') === 'prompt';
      // Another agent's message waits in the same queue.
      const split = opt.provider === 'claude' ? agentSplit(queued.prompt) : undefined;
      const text = human ? cleanPrompt(split ? split.rest : contentText(queued.prompt)) : '';
      const words = identityWords(contentText(queued.prompt));
      agentNotes(r, at, split, !!text, words);
      // Older records may leave out the origin; a hand-back cut short still reads as one.
      if (text && !CUT_TASK_NOTICE.test(text)) {
        if (!title) title = text.slice(0, 140);
        add(r, at, 'user', text, undefined, '', {}, words);
        set('think', t.reason.afterUser);
      }
    }
    // Newer Claude Code writes some local commands and their output as system records.
    if (r.type === 'system' && r.subtype === 'local_command' && typeof r.content === 'string') {
      const line = localCommand(r.content)?.line;
      if (line) localLine(r, at, line);
    }
    if (['assistant', 'user', 'message'].includes(r.type) && m.role) {
      const role = m.role;
      // Other agents' messages first: what the person wrote after them stays their request.
      const split =
        opt.provider === 'claude' && r.type === 'user' && role === 'user' && !r.isCompactSummary
          ? agentSplit(m.content)
          : undefined;
      const text =
        role === 'user'
          ? cleanPrompt(split ? split.rest : contentText(m.content))
          : contentText(m.content);
      const words = role === 'user' ? identityWords(contentText(m.content)) : text;
      agentNotes(r, at, split, !!text && !r.isMeta, words);
      const local = r.type === 'user' && role === 'user' ? localCommand(text) : undefined;
      if (local?.line && !r.isMeta) localLine(r, at, local.line);
      // Neither a local command nor a compaction summary (written by the model, not the person)
      // is a request: no turn opens, nothing waits for an answer.
      else if (!local && role === 'user' && !r.isMeta && !r.isCompactSummary && text) {
        // A custom command or skill is recorded as tags: shown and matched as typed (`/name args`).
        const slash = r.type === 'user' ? claudeSlashCommand(text) : undefined;
        const typed = slash?.text ?? text;
        // Redacted whole first: clipping could leave a secret too short for redact to match.
        if (!title) title = redact(typed, 100_000).slice(0, 140);
        // The command is kept as the redacted text shows it: never a hidden secret.
        const command = slash ? redact(slash.command) : '';
        // Identified by the record's own words, as before it was read as typed.
        add(r, at, 'user', typed, undefined, '', command ? { command } : {}, words);
        set('think', t.reason.afterUser);
      }
      // Stopped by the person: the turn ended without a final answer, as Codex's turn_aborted.
      const aborted = () => {
        set('idle', t.reason.turnAborted);
        add(r, at, 'lifecycle', t.event.turnAborted, undefined, ':aborted', {
          lifecycle: 'aborted',
        });
      };
      if (role === 'user' && INTERRUPTED.test(contentText(m.content))) aborted();
      if (role === 'assistant') {
        model = m.model ?? model;
        const said = !['analysis', 'reasoning'].includes(m.phase ?? m.channel)
          ? add(r, at, 'assistant', text, undefined, ':text', {
              phase:
                publicPhase(m.phase ?? m.channel) ??
                (['end_turn', 'stop'].includes(m.stop_reason ?? m.stopReason)
                  ? 'final'
                  : ['tool_use', 'toolUse'].includes(m.stop_reason ?? m.stopReason) ||
                      (Array.isArray(m.content) &&
                        m.content.some((b: Obj) => ['tool_use', 'toolCall'].includes(b.type)))
                    ? 'commentary'
                    : undefined),
            })
          : undefined;
        if (!['analysis', 'reasoning'].includes(m.phase ?? m.channel))
          outputs.say(text, at, cwd, said?.id);
        if (text) set('think', t.reason.recentReply);
        const u = m.usage;
        if (u) {
          const input = num(u.input_tokens ?? u.input),
            output = num(u.output_tokens ?? u.output),
            cached = num(u.cache_read_input_tokens ?? u.cacheRead);
          const write = num(u.cache_creation_input_tokens ?? u.cacheWrite) ?? 0;
          const value: Usage = {
            ...emptyUsage(),
            input,
            output,
            cached,
            total:
              num(u.totalTokens) ??
              (input !== null && output !== null ? input + output + (cached ?? 0) + write : null),
            contextUsed: input === null ? null : input + (cached ?? 0) + write,
            source: opt.provider === 'claude' ? 'Claude message.usage' : 'OpenClaw message.usage',
            scope: opt.partial ? 'sample' : 'session',
          };
          const key = String(m.id ?? r.id ?? r.uuid ?? at);
          if (input !== null && output !== null) {
            const hour = num(u.cache_creation?.ephemeral_1h_input_tokens) ?? 0;
            const entry: UsageEntry = {
              id: `message:${key}`,
              at,
              model,
              input,
              output,
              cached: cached ?? 0,
              cacheWrite: Math.max(0, write - hour),
              cacheWriteHour: hour,
            };
            recordUsage(entry);
          }
          const prev = usageByMessage.get(key);
          if (!prev || (value.output ?? 0) >= (prev.output ?? 0)) usageByMessage.set(key, value);
        }
        if (['end_turn', 'stop'].includes(m.stop_reason ?? m.stopReason)) {
          set('done', t.reason.replyEnded);
        }
      }
      if (Array.isArray(m.content))
        for (const [i, b] of m.content.entries()) {
          if (['tool_use', 'toolCall'].includes(b.type)) {
            const tool = String(b.name ?? 'tool');
            const e = add(
              { ...r, id: b.id ?? r.id ?? r.uuid },
              at,
              'tool',
              t.event.toolRun(tool),
              tool,
              `:tool${i}`,
              call(b.id),
            );
            if (e?.intent === 'request-input') inputs.set(e.id, b.input ?? b.arguments);
            set(
              REQUEST_INPUT_TOOL.test(tool) ? 'call' : 'work',
              PLAN_APPROVAL_TOOL.test(tool) ? t.reason.planApproval : t.reason.toolCall,
            );
          }
          if (b.type === 'tool_result') {
            // The call ran: its evidence counts now, unless it was denied or failed.
            const evidence = pending.get(b.tool_use_id);
            pending.delete(b.tool_use_id);
            if (evidence && !b.is_error) workingLocation = evidence;
            const e = add(
              { ...r, id: b.tool_use_id ?? r.uuid },
              at,
              'result',
              contentText(b.content) || String(b.content ?? '').slice(0, 1800),
              undefined,
              ':result',
              call(b.tool_use_id),
            );
            // After its event: an output it reports is placed there in the chat (#358).
            outputs.result(
              b.tool_use_id ?? undefined,
              contentText(b.content) || String(b.content ?? ''),
              at,
              !!b.is_error,
              r.toolUseResult && typeof r.toolUseResult === 'object' ? r.toolUseResult : undefined,
              e?.id,
            );
            // A subagent stopped mid-tool records the interruption as the tool's error result.
            if (b.is_error && INTERRUPTED.test(contentText(b.content) || String(b.content ?? '')))
              aborted();
            else set('work', t.reason.toolResultRecovering);
          }
        }
      if (role === 'toolResult') {
        add(r, at, 'result', text || t.event.toolResult(m.toolName ?? t.event.tool), m.toolName);
        set('work', t.reason.toolResult);
      }
    }
  }
  if (usageByMessage.size) {
    const values = [...usageByMessage.values()];
    const sum = (k: 'input' | 'output' | 'cached' | 'total') =>
      values.some((v) => v[k] !== null) ? values.reduce((n, v) => n + (v[k] ?? 0), 0) : null;
    usage = {
      ...values.at(-1)!,
      input: sum('input'),
      output: sum('output'),
      cached: sum('cached'),
      total: sum('total'),
    };
  }
  attachRequests(events, inputs);
  if (!title && isSubagent) title = given;
  nativeId = authoritativeId ?? nativeId;
  updatedAt = updatedAt || opt.mtime;
  const state = deriveState(status, updatedAt, now, false, undefined, undefined, CANONICAL);
  const project = cwd ? path.basename(cwd) : (opt.agentName ?? t.session.unknownWorkspace);
  if (events.length > 180) opt.onEarlier?.(events.slice(0, -180));
  const activity = summarizeActivity(events, status, updatedAt, CANONICAL);
  const action = activity.text;
  const fromAgents = events.filter((e) => e.kind === 'agent').length;
  const artifacts = lastMentions(
    events.flatMap(
      (e) => e.text.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+/g) ?? [],
    ),
    12,
  );
  const outputList = outputs.list();
  return {
    protocolVersion: 1,
    id: `${opt.provider}:${opt.agentName ? opt.agentName + ':' : ''}${nativeId}`,
    nativeId,
    identity: resolved.identity,
    sourcePaths: [opt.sourcePath],
    provider: opt.provider,
    agentName: opt.agentName,
    actor:
      opt.provider === 'openclaw' && opt.agentName
        ? {
            id: `openclaw:${opt.agentName}`,
            name: opt.agentName,
            source: 'OpenClaw agent directory',
          }
        : undefined,
    origin: resolved.origin,
    title: redact(title || t.session.untitled(project), 160),
    nativeTitle,
    alias: '',
    project: redact(project, 120),
    cwd,
    workingLocation,
    usageEntries: [...usageEntries.values()],
    branch: redact(branch) || null,
    gitCommit,
    model,
    startedAt,
    taskStartedAt: latestTaskStart(events),
    updatedAt,
    observedAt: now,
    status: state.status,
    observedStatus: status,
    runtime: runtimeObservation(status, updatedAt, reason),
    statusEvidence: state.reason ? 'derived' : 'observed',
    statusReason: state.reason ?? reason,
    action,
    activity,
    sourcePath: opt.sourcePath,
    sourceKind: opt.sourceKind ?? 'jsonl',
    sourceVersion: version,
    partial: !!opt.partial || events.length > 180,
    windowed: opt.partial || undefined,
    archived: false,
    pinned: false,
    parentId,
    relation: { ...relation, parentNativeId: parentId },
    usage,
    events: events.slice(-180),
    artifacts,
    ...(outputList.length ? { outputs: outputList } : {}),
    notes: '',
    revision: hash(
      `${nativeId}:${updatedAt}:${events.length}:${action}:${JSON.stringify([...usageEntries.values()])}:${JSON.stringify(workingLocation)}${fromAgents ? `:agents${fromAgents}` : ''}`,
    ),
    completed: false,
  };
}

/**
 * What open calls ask, from their input (see requests.ts): every unanswered question or plan
 * approval. No other tool input is kept, and answered calls keep nothing.
 */
function attachRequests(events: OfficeEvent[], inputs: Map<string, unknown>) {
  if (!inputs.size) return;
  // The same pairing as isResultOf (shared/notices.ts), as sets: transcripts can be long.
  const calls = new Set<string>();
  const ids = new Set<string>();
  for (const e of events)
    if (e.kind === 'result') {
      if (e.callId) calls.add(e.callId);
      ids.add(e.id);
    }
  const open = (e: OfficeEvent) =>
    !(e.callId && calls.has(e.callId)) && !ids.has(`${e.id.replace(/:tool\d+$/, '')}:result`);
  events.forEach((e, i) => {
    if (e.kind !== 'tool' || e.intent !== 'request-input' || !inputs.has(e.id) || !open(e)) return;
    const request = inputRequest(e.tool ?? '', inputs.get(e.id));
    if (request) events[i] = { ...e, request };
  });
}
