import { createReadStream, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Provider } from '../src/shared/types.js';

/**
 * Whether an agent waits on a clock of its own (#535, docs/development/TERM-HOST.md): work it
 * will pick up later by itself, held in its own process rather than in a child process (those
 * are judged by `processTree`). Putting such a session to sleep would silently drop that work,
 * so it stays awake. Each agent's adapter reads its own records; nothing here names a provider
 * outside the table. Not known (unreadable records, an agent without a reader) holds it awake.
 */
export interface AgentTimers {
  /**
   * True: something is still due; false: nothing is; null: could not tell. `sourcePath`: the
   * conversation's own record file, as collected.
   */
  pending(
    conversation: { nativeId: string; sourcePath?: string },
    now: number,
  ): Promise<boolean | null>;
}

/** What is still due as of a record's end: each item due until its time (`Infinity`: until seen done). */
export interface DueItems {
  until: number[];
}

/** Claude Code: a scheduled wakeup of a self-paced loop after its delay, plus this grace. */
const WAKEUP_GRACE_MS = 5 * 60_000;
/** A one-shot cron job whose firing the record cannot show: held this long after it was made. */
const ONE_SHOT_MS = 24 * 60 * 60_000;
/** Recurring cron jobs end by themselves after this (Claude Code expires them after 7 days). */
const RECURRING_MS = 7 * 24 * 60 * 60_000;
/** Background work whose id its result did not name: held this long after it started. */
const UNNAMED_MS = 24 * 60 * 60_000;

/** Lines worth parsing: the rest of a long record is skipped without JSON parsing. */
const CLAUDE_WORDS =
  /ScheduleWakeup|CronCreate|CronDelete|run_in_background|"Monitor"|task-notification|TaskStop|KillShell|KillBash/;

type Block = {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
  text?: string;
};

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((c) =>
            typeof c === 'string' ? c : textOf((c as Block)?.text ?? (c as Block)?.content),
          )
          .join('\n')
      : '';

/** A task id a background tool's result names ("…with ID: b1x2", "agentId: a1", "task_id": "t1"). */
const taskIdIn = (text: string): string | null =>
  /\bwith ID:\s*([\w-]+)/i.exec(text)?.[1] ??
  /\bagentId:\s*([\w-]+)/.exec(text)?.[1] ??
  /\btask[_ ]?id["']?\s*[:=]\s*["']?([\w-]+)/i.exec(text)?.[1] ??
  /\bID:\s*([\w-]+)/.exec(text)?.[1] ??
  null;

/** Tasks a notification says are over (`<task-id>x</task-id> … <status>completed</status>`). */
function finishedIn(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split(/<task-notification>/).slice(1)) {
    const id = /<task-id>\s*([\w-]+)\s*<\/task-id>/.exec(block)?.[1];
    const status = /<status>\s*([\w-]+)\s*<\/status>/.exec(block)?.[1]?.toLowerCase();
    if (id && status && status !== 'running' && status !== 'started') out.push(id);
  }
  return out;
}

/**
 * Pure: what is still due in a Claude Code record (its JSONL lines, oldest first).
 * - `ScheduleWakeup` (a self-paced `/loop`): the latest one taken (its result not an error),
 *   unless it stops the loop, is due until its delay has passed (plus a grace: it fires late when
 *   the machine slept). One not answered yet leaves the one before in place and may be set too;
 *   one refused changes nothing; one whose delay cannot be read is held for a day.
 * - `CronCreate` without a later `CronDelete` of its id: a recurring one for its 7 days, a
 *   one-shot one for a day (its firing is not in the record).
 * - Background work (`run_in_background`, `Monitor`): due until a task notification says it is
 *   over, or it is stopped (`TaskStop`, `KillShell`); its id read from its result. A deletion
 *   or a stop counts only once its own result says it worked (an error, or no result: still due). One whose
 *   result names no id is held for a day; one whose result is an error never started.
 * Lines are taken one at a time (`line`), so a long record is never held whole; only lines that
 * name one of these tools, a notification, or a call still waiting for its result are parsed.
 */
export function claudeParser() {
  let wakeup: number | null = null;
  const crons = new Map<string, number>();
  /** Calls by their tool-use id, until their result names the job or the task. */
  const cronCalls = new Map<string, { at: number; recurring: boolean }>();
  const backgroundCalls = new Map<string, number>();
  /**
   * Calls that would end a cron job or a task (`CronDelete`, `TaskStop`, `KillShell`), by their
   * tool-use id: taken only once their result says it worked. Refused, or no result yet: the
   * job or task is still there.
   */
  const stopCalls = new Map<string, { cron?: string; task?: string }>();
  /**
   * `ScheduleWakeup` calls by their tool-use id: until its result says it was taken, the wakeup
   * set before stays (and this one may be set too). `until`: when it would be over, null for a
   * stop of the loop.
   */
  const wakeCalls = new Map<string, number | null>();
  const tasks = new Map<string, number>();
  const done = new Set<string>();
  const unnamed: number[] = [];
  const waitsForResult = (line: string) => {
    for (const id of cronCalls.keys()) if (line.includes(id)) return true;
    for (const id of backgroundCalls.keys()) if (line.includes(id)) return true;
    for (const id of stopCalls.keys()) if (line.includes(id)) return true;
    for (const id of wakeCalls.keys()) if (line.includes(id)) return true;
    return false;
  };
  const line = (text: string) => {
    if (!CLAUDE_WORDS.test(text) && !waitsForResult(text)) return;
    let row: { timestamp?: string; message?: { content?: unknown } };
    try {
      row = JSON.parse(text);
    } catch {
      return;
    }
    const at = Date.parse(row.timestamp ?? '');
    if (!Number.isFinite(at)) return;
    const content = row.message?.content;
    for (const id of finishedIn(textOf(content))) done.add(id);
    if (!Array.isArray(content)) return;
    for (const b of content as Block[]) {
      if (b?.type === 'tool_use' && b.name && b.id) {
        const input = b.input ?? {};
        if (b.name === 'ScheduleWakeup') {
          const delay = Number(input.delaySeconds);
          // A delay it cannot read: not known when it fires, so held like unnamed work.
          wakeCalls.set(
            b.id,
            input.stop === true
              ? null
              : Number.isFinite(delay) && delay >= 0
                ? at + delay * 1000 + WAKEUP_GRACE_MS
                : at + UNNAMED_MS,
          );
        } else if (b.name === 'CronCreate')
          cronCalls.set(b.id, { at, recurring: input.recurring !== false });
        else if (b.name === 'CronDelete' && typeof input.id === 'string')
          stopCalls.set(b.id, { cron: input.id });
        else if (b.name === 'TaskStop' || b.name === 'KillShell' || b.name === 'KillBash') {
          const id = input.task_id ?? input.shell_id ?? input.id;
          if (typeof id === 'string') stopCalls.set(b.id, { task: id });
        } else if (input.run_in_background === true || b.name === 'Monitor')
          backgroundCalls.set(b.id, at);
      } else if (b?.type === 'tool_result' && b.tool_use_id) {
        const result = textOf(b.content);
        if (wakeCalls.has(b.tool_use_id)) {
          const until = wakeCalls.get(b.tool_use_id)!;
          wakeCalls.delete(b.tool_use_id);
          // Taken: it replaces (or, a stop, ends) the wakeup set before. Refused: that one stays.
          if (!b.is_error) wakeup = until;
        }
        const stop = stopCalls.get(b.tool_use_id);
        if (stop) {
          stopCalls.delete(b.tool_use_id);
          if (!b.is_error) {
            if (stop.cron !== undefined) crons.delete(stop.cron);
            if (stop.task !== undefined) done.add(stop.task);
          }
        }
        const cron = cronCalls.get(b.tool_use_id);
        if (cron) {
          cronCalls.delete(b.tool_use_id);
          if (!b.is_error)
            crons.set(
              taskIdIn(result) ??
                /\b([0-9a-f]{6,})\b/i.exec(result)?.[1] ??
                `call:${b.tool_use_id}`,
              cron.at + (cron.recurring ? RECURRING_MS : ONE_SHOT_MS),
            );
        }
        const started = backgroundCalls.get(b.tool_use_id);
        if (started !== undefined) {
          backgroundCalls.delete(b.tool_use_id);
          if (b.is_error) continue;
          const id = taskIdIn(result);
          if (id) tasks.set(id, Infinity);
          else unnamed.push(started + UNNAMED_MS);
        }
      }
    }
  };
  const result = (): DueItems => {
    const until: number[] = [...crons.values(), ...unnamed];
    if (wakeup !== null) until.push(wakeup);
    for (const [id, end] of tasks) if (!done.has(id)) until.push(end);
    // A call whose result is not written yet: it is still starting.
    for (const c of cronCalls.values()) until.push(c.at + UNNAMED_MS);
    for (const at of backgroundCalls.values()) until.push(at + UNNAMED_MS);
    // A wakeup asked for, its result not written yet: it may be set.
    for (const w of wakeCalls.values()) if (w !== null) until.push(w);
    return { until };
  };
  return { line, result };
}

/** `claudeParser` over a whole record. */
export function claudeDue(lines: Iterable<string>): DueItems {
  const parser = claudeParser();
  for (const l of lines) parser.line(l);
  return parser.result();
}

export const dueNow = (items: DueItems, now: number) => items.until.some((t) => t > now);

/** A record file read once per change (its size and time), its due items kept. */
function fileReader(parser: () => { line(text: string): void; result(): DueItems }) {
  const cache = new Map<string, { mark: string; items: DueItems }>();
  return async (file: string): Promise<DueItems> => {
    const stat = statSync(file);
    const mark = `${stat.size}:${stat.mtimeMs}`;
    const kept = cache.get(file);
    if (kept?.mark === mark) return kept.items;
    const p = parser();
    const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
    for await (const line of rl) p.line(line);
    const items = p.result();
    if (cache.size > 200) cache.clear();
    cache.set(file, { mark, items });
    return items;
  };
}

const readClaude = fileReader(claudeParser);

/** Its own clock is kept in its records (Claude Code). */
const claudeTimers: AgentTimers = {
  pending: async (c, now) => {
    if (!c.sourcePath) return null;
    try {
      return dueNow(await readClaude(c.sourcePath), now);
    } catch {
      return null;
    }
  },
};
/**
 * No clock of its own: its background work runs as child processes (`processTree` holds it).
 * Antigravity: not measured (agy was not installed when this was written), taken as Codex.
 */
const noTimers: AgentTimers = { pending: async () => false };
/** Not known: it never sleeps for want of a reader. */
const unknownTimers: AgentTimers = { pending: async () => null };

export const AGENT_TIMERS: Record<Provider, AgentTimers> = {
  claude: claudeTimers,
  codex: noTimers,
  antigravity: noTimers,
  openclaw: unknownTimers,
};

export const agentTimers = (provider: string): AgentTimers =>
  Object.hasOwn(AGENT_TIMERS, provider) ? AGENT_TIMERS[provider as Provider] : unknownTimers;
