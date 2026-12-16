import { createReadStream, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Provider } from '../src/shared/types.js';

/**
 * Whether an agent waits on a clock of its own (#535, docs/development/TERM-HOST.md): work it
 * will pick up later by itself, held in its own process rather than in a child process (those
 * are judged by `processTree`: a background shell or a monitor runs as one, and once its process
 * is gone so is its work). Putting such a session to sleep would silently drop that work, so it
 * stays awake. Each agent's adapter reads its own records; nothing here names a provider
 * outside the table. Not known (unreadable records, an agent without a reader) holds it awake.
 * Ended only by evidence a person cannot write (#536 review 7): never by text in the talk.
 */
export interface AgentTimers {
  /**
   * True: something is still due; false: nothing is; null: could not tell. `sourcePaths`: the
   * conversation's own record files, every part of it as collected (#536 review 6).
   * `helperDone`: a helper it started in the background (its agent id, the record file that
   * started it) is over, as the office tells it (its ✓, `helperResponded`); null: not known
   * (not collected). Without it, such a helper is not known.
   */
  pending(
    conversation: {
      nativeId: string;
      sourcePaths?: readonly string[];
      helperDone?: (agentId: string, sourcePath: string) => boolean | null;
    },
    now: number,
  ): Promise<boolean | null>;
}

/**
 * What is still due as of a record's end: each item due until its time (`Infinity`: until a
 * deletion that worked). `unknown`: a line about these tools could not be read (cut short, no
 * time): not known. `helpers`: background helpers it started (their agent ids), over only once
 * the office sees them done.
 */
export interface DueItems {
  until: number[];
  unknown?: boolean;
  helpers?: string[];
}

/** Claude Code: a scheduled wakeup of a self-paced loop after its delay, plus this grace. */
const WAKEUP_GRACE_MS = 5 * 60_000;

/** Lines worth parsing: the rest of a long record is skipped without JSON parsing. */
const CLAUDE_WORDS = /ScheduleWakeup|CronCreate|CronDelete|run_in_background/;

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

/** A cron job's id its result names ("…job 5a1b2c3d", "ID: x1"). */
const jobIdIn = (text: string): string | null =>
  /\bwith ID:\s*([\w-]+)/i.exec(text)?.[1] ??
  /\bID:\s*([\w-]+)/.exec(text)?.[1] ??
  /\b([0-9a-f]{6,})\b/i.exec(text)?.[1] ??
  null;

/** A background helper's agent id its result names ("…agentId: a1b2c3"). */
const agentIdIn = (text: string): string | null => /\bagentId:\s*([\w-]+)/.exec(text)?.[1] ?? null;

/** A helper started in the background (Claude Code's `Agent`, formerly `Task`). */
const isBackgroundHelper = (b: Block) =>
  (b.name === 'Agent' || b.name === 'Task') && b.input?.run_in_background === true;

/**
 * A wakeup's delay as given: a positive finite number, or a string of digits alone. Anything
 * else (null, '', false, a negative, NaN): NaN, not known (#536 review 6).
 */
export function delaySeconds(value: unknown): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

/** The calls that set or end something on the agent's own clock, inside its own process. */
const isTimerCall = (b: Block) =>
  b.name === 'ScheduleWakeup' ||
  b.name === 'CronCreate' ||
  b.name === 'CronDelete' ||
  isBackgroundHelper(b);

/**
 * Pure: what is still due in a Claude Code record (its JSONL lines, oldest first). Not known
 * for sure to be over: still due (#536 review: nothing is put to sleep on a guess).
 * - `ScheduleWakeup` (a self-paced `/loop`): the latest one taken (its result not an error),
 *   unless it stops the loop, is due until its delay has passed counted from its result's time
 *   (when it was taken), plus a grace (it fires late when the machine slept). A result with no
 *   time, or a delay it cannot read: due until another replaces it. One not answered yet may be
 *   set (due) and leaves the one before in place; one refused changes nothing.
 * - `CronCreate`: a job, recurring or one-shot, until a `CronDelete` of its id says it worked
 *   (#536 review 6). Nothing else ends it here: not its time, not what the conversation says. A
 *   one-shot job that fired and went away by itself keeps its session awake until deleted (or
 *   the session ends): the price of never guessing.
 * - A helper started in the background (`Agent` with `run_in_background`, in the agent's own
 *   process): its agent id read from its result, over only once the office sees that helper
 *   done (`helpers`). Its result naming no id, or no result yet: due.
 * - Not read here (#536 review 7): background shells and monitors (child processes, judged by
 *   `processTree`), and task notifications (text in the talk, which a person can paste).
 * - A line naming these tools that cannot be read (cut short, no time on a call): `unknown`.
 * Lines are taken one at a time (`line`), so a long record is never held whole; only lines that
 * name one of these tools or a call still waiting for its result are parsed.
 */
export function claudeParser() {
  let wakeup: number | null = null;
  let unknown = false;
  /** Cron jobs by id: due until. */
  const crons = new Map<string, number>();
  /** Calls by their tool-use id, until their result names the job or the helper. */
  const cronCalls = new Set<string>();
  const helperCalls = new Set<string>();
  /** `CronDelete` calls by their tool-use id (the job's id): taken only once they worked. */
  const deleteCalls = new Map<string, string>();
  /**
   * `ScheduleWakeup` calls by their tool-use id: until its result says it was taken, the wakeup
   * set before stays (and this one may be set too). Its delay in ms (NaN: not readable), null
   * for a stop of the loop.
   */
  const wakeCalls = new Map<string, number | null>();
  /** Background helpers by agent id. */
  const helpers = new Set<string>();
  /** A background helper whose id was not read: never seen done. */
  let unnamed = false;
  const waitsFor = (line: string) => {
    for (const id of cronCalls) if (line.includes(id)) return true;
    for (const id of helperCalls) if (line.includes(id)) return true;
    for (const id of deleteCalls.keys()) if (line.includes(id)) return true;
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
    if (!Array.isArray(content)) return;
    for (const b of content as Block[]) {
      if (b?.type === 'tool_use') {
        // Known as one of these calls first, then its id asked for (#536 review 8): one with no
        // id (or an empty one) cannot be matched with its result, so what it did is not known.
        if (!isTimerCall(b)) continue;
        if (typeof b.id !== 'string' || !b.id.trim()) {
          unknown = true;
          continue;
        }
        const input = b.input ?? {};
        // A call whose time is not known: when it is due cannot be told.
        if (!Number.isFinite(at)) {
          unknown = true;
          continue;
        }
        if (b.name === 'ScheduleWakeup')
          // Counted from when it is taken (its result), not asked; not readable: NaN.
          wakeCalls.set(b.id, input.stop === true ? null : delaySeconds(input.delaySeconds) * 1000);
        else if (b.name === 'CronCreate') cronCalls.add(b.id);
        else if (b.name === 'CronDelete') {
          if (typeof input.id === 'string') deleteCalls.set(b.id, input.id);
        } else helperCalls.add(b.id);
      } else if (b?.type === 'tool_result' && b.tool_use_id) {
        const result = textOf(b.content);
        const id = b.tool_use_id;
        if (wakeCalls.has(id)) {
          const delay = wakeCalls.get(id)!;
          wakeCalls.delete(id);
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
        const job = deleteCalls.get(id);
        if (job !== undefined) {
          deleteCalls.delete(id);
          if (!b.is_error) crons.delete(job);
        }
        if (cronCalls.has(id)) {
          cronCalls.delete(id);
          // Recurring or one-shot: until a deletion of its id works.
          if (!b.is_error) crons.set(jobIdIn(result) ?? `call:${id}`, Infinity);
        }
        if (helperCalls.has(id)) {
          helperCalls.delete(id);
          // An error: it never started.
          if (!b.is_error) {
            const agent = agentIdIn(result);
            if (agent) helpers.add(agent);
            else unnamed = true;
          }
        }
      }
    }
  };
  const result = (): DueItems => {
    const until: number[] = [...crons.values()];
    if (wakeup !== null) until.push(wakeup);
    if (unnamed) until.push(Infinity);
    // A call whose result is not written yet: it may have started.
    if (cronCalls.size || helperCalls.size) until.push(Infinity);
    // A wakeup asked for, its result not written yet: it may be set (from when, not known).
    for (const w of wakeCalls.values()) if (w !== null) until.push(Infinity);
    return {
      until,
      ...(unknown && { unknown }),
      ...(helpers.size > 0 && { helpers: [...helpers] }),
    };
  };
  return { line, result };
}

/** `claudeParser` over a whole record. */
export function claudeDue(lines: Iterable<string>): DueItems {
  const parser = claudeParser();
  for (const l of lines) parser.line(l);
  return parser.result();
}

/**
 * Something is due at `now`; null: not known (a line about it could not be read, or a helper it
 * started that the office cannot tell done). `helperDone`: as `AgentTimers.pending` has it.
 */
export function dueNow(
  items: DueItems,
  now: number,
  helperDone?: (agentId: string) => boolean | null,
): boolean | null {
  if (items.unknown) return null;
  let due = items.until.some((t) => t > now);
  for (const agent of items.helpers ?? []) {
    const done = helperDone ? helperDone(agent) : null;
    if (done === null) return null;
    due ||= !done;
  }
  return due;
}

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
/**
 * Every part of the conversation (a resumed or forked one keeps several record files): any part
 * not readable, or not known, makes the whole not known (null); else due if any part is. Each
 * part is read on its own: a job made in one part and deleted in another stays due (awake).
 */
const claudeTimers: AgentTimers = {
  pending: async (c, now) => {
    if (!c.sourcePaths?.length) return null;
    let due = false;
    for (const file of c.sourcePaths) {
      let part: boolean | null;
      try {
        part = dueNow(await readClaude(file), now, (agent) => c.helperDone?.(agent, file) ?? null);
      } catch {
        return null;
      }
      if (part === null) return null;
      due ||= part;
    }
    return due;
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
