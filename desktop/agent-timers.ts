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

/**
 * What is still due as of a record's end: each item due until its time (`Infinity`: until seen
 * done). `unknown`: a line about these tools could not be read (cut short, no time): not known.
 */
export interface DueItems {
  until: number[];
  unknown?: boolean;
}

/** Claude Code: a scheduled wakeup of a self-paced loop after its delay, plus this grace. */
const WAKEUP_GRACE_MS = 5 * 60_000;
/** A one-shot cron job: due until its time (from its expression) plus this grace. */
const CRON_GRACE_MS = 5 * 60_000;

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

/** The text of a user row itself: never a tool's result (which may quote anything). */
const saidIn = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((c) => typeof c === 'string' || (c as Block)?.type === 'text')
          .map((c) => (typeof c === 'string' ? c : ((c as Block).text ?? '')))
          .join('\n')
      : '';

/** A task id a background tool's result names ("…with ID: b1x2", "agentId: a1", "task_id": "t1"). */
const taskIdIn = (text: string): string | null =>
  /\bwith ID:\s*([\w-]+)/i.exec(text)?.[1] ??
  /\bagentId:\s*([\w-]+)/.exec(text)?.[1] ??
  /\btask[_ ]?id["']?\s*[:=]\s*["']?([\w-]+)/i.exec(text)?.[1] ??
  /\bID:\s*([\w-]+)/.exec(text)?.[1] ??
  null;

/** A task notification's statuses that end it. Any other (pending, running, unknown): not over. */
const FINISHED = new Set(['completed', 'failed', 'killed', 'stopped', 'cancelled', 'canceled']);

/**
 * Tasks a notification says are over (`<task-notification>` … `<task-id>x</task-id>` …
 * `<status>completed</status>`), read only from the text of a user row (the harness's own
 * notification): never from an assistant's words or a tool's result quoting one.
 */
function finishedIn(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split(/<task-notification>/).slice(1)) {
    const body = block.split(/<\/task-notification>/)[0];
    const id = /<task-id>\s*([\w-]+)\s*<\/task-id>/.exec(body)?.[1];
    const status = /<status>\s*([\w-]+)\s*<\/status>/.exec(body)?.[1]?.toLowerCase();
    if (id && status && FINISHED.has(status)) out.push(id);
  }
  return out;
}

/** One cron field (`*`, `5`, `1-5`, `*\/15`, `1,3-5`, `0-30/10`) as the values it allows, or null. */
function cronField(text: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const from = m[1] === '*' ? min : Number(m[2]);
    const to = m[1] === '*' ? max : m[3] !== undefined ? Number(m[3]) : m[4] ? max : from;
    const step = m[4] !== undefined ? Number(m[4]) : 1;
    if (from < min || to > max || from > to || step < 1) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return out;
}

/**
 * Pure: the first time a 5-field cron expression (minute hour day-of-month month day-of-week,
 * local time, as Claude Code reads it) fires after `after`, or null when it cannot be told (a
 * form not read here, names, or no time within about two years).
 */
export function nextCronAt(expression: string, after: number): number | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const minute = cronField(fields[0], 0, 59);
  const hour = cronField(fields[1], 0, 23);
  const dom = cronField(fields[2], 1, 31);
  const month = cronField(fields[3], 1, 12);
  const dowRaw = cronField(fields[4], 0, 7);
  if (!minute || !hour || !dom || !month || !dowRaw) return null;
  const dow = new Set([...dowRaw].map((d) => d % 7));
  // Both day fields restricted: either matches (as cron does); else the restricted one.
  const domAny = fields[2] === '*';
  const dowAny = fields[4] === '*';
  const dayOk = (d: Date) =>
    domAny && dowAny
      ? true
      : domAny
        ? dow.has(d.getDay())
        : dowAny
          ? dom.has(d.getDate())
          : dom.has(d.getDate()) || dow.has(d.getDay());
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = after + 2 * 366 * 24 * 60 * 60_000;
  while (d.getTime() <= limit) {
    if (!month.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
    } else if (!dayOk(d)) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
    } else if (!hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
    } else if (!minute.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0);
    } else return d.getTime();
  }
  return null;
}

/** The tools that set or end something on the agent's own clock. */
const isTimerCall = (b: Block) =>
  b.name === 'ScheduleWakeup' ||
  b.name === 'CronCreate' ||
  b.name === 'CronDelete' ||
  b.name === 'TaskStop' ||
  b.name === 'KillShell' ||
  b.name === 'KillBash' ||
  b.name === 'Monitor' ||
  b.input?.run_in_background === true;

/**
 * Pure: what is still due in a Claude Code record (its JSONL lines, oldest first). Not known
 * for sure to be over: still due (#536 review: nothing is put to sleep on a guess).
 * - `ScheduleWakeup` (a self-paced `/loop`): the latest one taken (its result not an error),
 *   unless it stops the loop, is due until its delay has passed counted from its result's time
 *   (when it was taken), plus a grace (it fires late when the machine slept). A result with no
 *   time, or a delay it cannot read: due until another replaces it. One not answered yet may be
 *   set (due) and leaves the one before in place; one refused changes nothing.
 * - `CronCreate`: a job until a `CronDelete` of its id says it worked. A one-shot job also ends
 *   once its time (read from its expression) plus a grace has passed; one whose time cannot be
 *   read waits for the deletion. A recurring one never ends by itself here. Nothing else (what
 *   the conversation says afterwards) is taken as a sign it fired.
 * - Background work (`run_in_background`, `Monitor`): due until a task notification (a user
 *   row's own text, never a quote in an answer or a tool's result) says it ended (`FINISHED`:
 *   pending, running or a status not known is not), or it is stopped (`TaskStop`, `KillShell`);
 *   its id read from its result. A deletion
 *   or a stop counts only once its own result says it worked (an error, or no result: still
 *   due). One whose result names no id, or a call with no result yet, stays due; one whose
 *   result is an error never started.
 * - A line naming these tools that cannot be read (cut short, no time on a call): `unknown`.
 * Lines are taken one at a time (`line`), so a long record is never held whole; only lines that
 * name one of these tools, a notification, or a call still waiting for its result are parsed.
 */
export function claudeParser() {
  let wakeup: number | null = null;
  let unknown = false;
  /** Cron jobs by id: due until. */
  const crons = new Map<string, number>();
  /** Calls by their tool-use id, until their result names the job or the task. */
  const cronCalls = new Map<string, { at: number; recurring: boolean; cron?: string }>();
  const backgroundCalls = new Map<string, number>();
  /**
   * Calls that would end a cron job or a task (`CronDelete`, `TaskStop`, `KillShell`), by their
   * tool-use id: taken only once their result says it worked. Refused, or no result yet: the
   * job or task is still there.
   */
  const stopCalls = new Map<string, { cron?: string; task?: string }>();
  /**
   * `ScheduleWakeup` calls by their tool-use id: until its result says it was taken, the wakeup
   * set before stays (and this one may be set too). Its delay in ms (NaN: not readable), null
   * for a stop of the loop.
   */
  const wakeCalls = new Map<string, number | null>();
  const tasks = new Set<string>();
  const done = new Set<string>();
  /** Background work whose id was not read: never seen over. */
  let unnamed = false;
  const waitsFor = (line: string) => {
    for (const id of cronCalls.keys()) if (line.includes(id)) return true;
    for (const id of backgroundCalls.keys()) if (line.includes(id)) return true;
    for (const id of stopCalls.keys()) if (line.includes(id)) return true;
    for (const id of wakeCalls.keys()) if (line.includes(id)) return true;
    return false;
  };
  const line = (text: string) => {
    if (!CLAUDE_WORDS.test(text) && !waitsFor(text)) return;
    let row: { type?: string; timestamp?: string; message?: { role?: string; content?: unknown } };
    try {
      row = JSON.parse(text);
    } catch {
      // About these tools, and not readable (cut short): not known what it said.
      if (text.trim()) unknown = true;
      return;
    }
    const at = Date.parse(row.timestamp ?? '');
    const content = row.message?.content;
    // Only the harness's own notification: a user row's text, not a tool's result in it.
    if (row.type === 'user' || row.message?.role === 'user')
      for (const id of finishedIn(saidIn(content))) done.add(id);
    if (!Array.isArray(content)) return;
    for (const b of content as Block[]) {
      if (b?.type === 'tool_use' && b.name && b.id) {
        const input = b.input ?? {};
        if (!isTimerCall(b)) continue;
        // A call whose time is not known: when it is due cannot be told.
        if (!Number.isFinite(at)) {
          unknown = true;
          continue;
        }
        if (b.name === 'ScheduleWakeup') {
          const delay = Number(input.delaySeconds);
          // Counted from when it is taken (its result), not asked; not readable: NaN.
          wakeCalls.set(
            b.id,
            input.stop === true ? null : Number.isFinite(delay) && delay >= 0 ? delay * 1000 : NaN,
          );
        } else if (b.name === 'CronCreate')
          cronCalls.set(b.id, {
            at,
            recurring: input.recurring !== false,
            ...(typeof input.cron === 'string' && { cron: input.cron }),
          });
        else if (b.name === 'CronDelete') {
          if (typeof input.id === 'string') stopCalls.set(b.id, { cron: input.id });
        } else if (b.name === 'TaskStop' || b.name === 'KillShell' || b.name === 'KillBash') {
          const id = input.task_id ?? input.shell_id ?? input.id;
          if (typeof id === 'string') stopCalls.set(b.id, { task: id });
        } else backgroundCalls.set(b.id, at);
      } else if (b?.type === 'tool_result' && b.tool_use_id) {
        const result = textOf(b.content);
        if (wakeCalls.has(b.tool_use_id)) {
          const delay = wakeCalls.get(b.tool_use_id)!;
          wakeCalls.delete(b.tool_use_id);
          // Taken: it replaces (or, a stop, ends) the wakeup set before. Refused: that one stays.
          // Its time from the result (when it was taken); a result with no time, or a delay not
          // read: not known when it fires, due until another replaces it.
          if (!b.is_error)
            wakeup =
              delay === null
                ? null
                : Number.isFinite(at) && Number.isFinite(delay)
                  ? at + delay + WAKEUP_GRACE_MS
                  : Infinity;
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
          if (!b.is_error) {
            const fires = cron.recurring || !cron.cron ? null : nextCronAt(cron.cron, cron.at);
            crons.set(
              taskIdIn(result) ??
                /\b([0-9a-f]{6,})\b/i.exec(result)?.[1] ??
                `call:${b.tool_use_id}`,
              // Recurring, or a time not read: until deleted. One-shot: its time and a grace.
              fires === null ? Infinity : fires + CRON_GRACE_MS,
            );
          }
        }
        const started = backgroundCalls.get(b.tool_use_id);
        if (started !== undefined) {
          backgroundCalls.delete(b.tool_use_id);
          if (b.is_error) continue;
          const id = taskIdIn(result);
          if (id) tasks.add(id);
          else unnamed = true;
        }
      }
    }
  };
  const result = (): DueItems => {
    const until: number[] = [...crons.values()];
    if (wakeup !== null) until.push(wakeup);
    for (const id of tasks) if (!done.has(id)) until.push(Infinity);
    if (unnamed) until.push(Infinity);
    // A call whose result is not written yet: it may have started.
    if (cronCalls.size || backgroundCalls.size) until.push(Infinity);
    // A wakeup asked for, its result not written yet: it may be set (from when, not known).
    for (const w of wakeCalls.values()) if (w !== null) until.push(Infinity);
    return { until, ...(unknown && { unknown }) };
  };
  return { line, result };
}

/** `claudeParser` over a whole record. */
export function claudeDue(lines: Iterable<string>): DueItems {
  const parser = claudeParser();
  for (const l of lines) parser.line(l);
  return parser.result();
}

/** Something is due at `now`; null: a line about it could not be read (not known). */
export const dueNow = (items: DueItems, now: number): boolean | null =>
  items.unknown ? null : items.until.some((t) => t > now);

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
