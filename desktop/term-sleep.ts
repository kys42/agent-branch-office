import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BuiltinSessionRow, TermProject } from '../src/shared/term-list.js';
import type { Provider } from '../src/shared/types.js';
import { agentRefusal, agentRuns, agentSkips, anyAgentCli } from './launch/agents.js';
import type { ListResult, SessionStats } from './term-host/protocol.js';

/**
 * Sleeping idle built-in sessions (Settings › 내장 터미널 › 쉬는 세션 재우기, TERM-HOST.md): a
 * session left quiet for a while has its agent ended to give back its memory (Claude Code holds
 * a few hundred MB), and stays listed as asleep (잠듦). Opening it again resumes the very
 * conversation in a new session through the built-in launch destination, in the same folder.
 *
 * - The decision is pure (`sleepBlock`, `sessionsToSleep`): rows, conversation states, the
 *   person's choice and the clock in, the sessions to put to sleep out.
 * - Only what can come back sleeps: one office conversation found running in the session, the
 *   session's program is that agent, and its adapter can resume it (`agentRefusal`). Shells and
 *   programs the office does not know never sleep.
 * - A session whose agent has other work running under it (a dev server, a watcher, a build, a
 *   background shell) never sleeps: ending the agent ends its whole process group. Only MCP
 *   servers and a few known helpers count as the agent's own (`processTree`); anything else, or
 *   a tree that could not be read, holds it awake.
 * - Asleep sessions are kept in a small file of the app's data folder, so they stay listed after
 *   the app (or the terminal host) restarts. The term-host protocol is untouched.
 */

/** An office conversation found running in a session, with what decides whether it may sleep. */
export interface SleepConversation {
  /** The office session id. */
  id: string;
  provider: string;
  nativeId: string;
  /** The office's status for it (`Mood`). */
  status: string;
  /** Its runtime phase when observed (`ExecutionPhase`). */
  phase?: string;
  /** Epoch ms of its latest activity. */
  updatedAt: number;
  /**
   * Its state may be old: the office is not collecting from its agent now (collection paused, or
   * its connector not connected). Such a conversation never sleeps.
   */
  stale?: boolean;
  /** What the list shows for it (kept while asleep). */
  name: string;
  alias?: string;
  title?: string;
  project?: TermProject;
  /** The office's project of it (`Session.project`): what an exclusion names (#494). */
  officeProject?: string;
}

/** A built-in session as the decision sees it. */
export interface SleepCandidate {
  id: string;
  /** Still running (not ended). */
  live: boolean;
  /** Its program's name (`claude`, `codex`, `zsh`, …), for its row. */
  program: string;
  /** Its executable as started (`argv[0]`), matched by the agent's adapter (`agentRuns`). */
  command: string;
  /**
   * What runs under its agent (`processTree`): only its own helpers, other work, or not known.
   * Anything but `quiet` holds it awake.
   */
  tree: ProcessTree;
  /** Views attached in the daemon now (a shown window, the manager's view). */
  attached: number;
  /** One of the app's windows shows it, or the terminal manager has it selected. */
  shown: boolean;
  /** Epoch ms of its latest output or input seen (`ActivityTracker`). */
  lastActivity: number;
  /** The office conversations found running in it. */
  conversations: SleepConversation[];
  /**
   * Its agent waits on a clock of its own (#535: a scheduled wakeup, a loop, a cron job, background
   * work it was told about), as its adapter reads it (`agentTimers`): true, or null when that
   * could not be read, holds it awake. Missing: not looked at (no adapter given).
   */
  timers?: boolean | null;
}

export interface SleepPrefs {
  enabled: boolean;
  minutes: number;
}

/** What runs under a session's agent process. */
export type ProcessTree = 'quiet' | 'busy' | 'unknown';

/** Shells: never a helper, whatever they run (`sh -c npm run build --prefix …/mcp-server`). */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'tcsh', 'csh']);
/** Runtimes and package runners whose first non-option word is what they run. */
const RUNNERS = new Set(['node', 'bun', 'bunx', 'deno', 'npx', 'pnpx', 'uvx', 'python', 'python3']);
/** An MCP server's own name: `mcp-server-git`, `github-mcp-server`, `@x/mcp`, `fastmcp`. */
const MCP_NAME = /(^|[-_.])(fast)?mcp([-_.]|$)/i;
const base = (word: string) => word.split('/').pop() ?? '';

/**
 * The package a script path belongs to (`…/node_modules/@scope/name/dist/index.js` →
 * `@scope/name`), or the word itself when it names a package (`@scope/name@1`, `name`).
 */
function packageOf(word: string): string {
  const at = word.lastIndexOf('node_modules/');
  if (at >= 0) {
    const [scope, name] = word.slice(at + 'node_modules/'.length).split('/');
    return scope?.startsWith('@') && name ? `${scope}/${name}` : (scope ?? '');
  }
  if (word.includes('/') && !word.startsWith('@')) return base(word);
  return word.replace(/(.)@[^/]*$/, '$1');
}

/**
 * A child an agent runs as part of itself, judged by what it executes (never by its other
 * arguments or folders): `caffeinate` (Claude keeps the Mac awake while it works), or an MCP
 * server: an executable or package named as one (`mcp-server-git`, `@modelcontextprotocol/…`),
 * run directly or by a runtime / package runner (`node …/node_modules/<pkg>/…`, `npx -y <pkg>`,
 * `uvx <pkg>`), or a CLI's own `mcp` subcommand (`aside mcp`). Shells never are.
 */
export function helperCommand(command: string): boolean {
  const words = command.trim().split(/\s+/);
  const exe = base(words[0] ?? '');
  if (!exe || SHELLS.has(exe)) return false;
  if (exe === 'caffeinate') return true;
  let at = 0;
  if (RUNNERS.has(exe.replace(/\d+(\.\d+)*$/, ''))) {
    at = words.findIndex((w, i) => i > 0 && !w.startsWith('-') && w !== 'run');
    if (at < 0) return false;
  }
  const entry = words[at];
  const pkg = packageOf(entry);
  if (
    pkg.startsWith('@modelcontextprotocol/') ||
    MCP_NAME.test(base(pkg)) ||
    MCP_NAME.test(pkg.split('/')[0].replace(/^@/, ''))
  )
    return true;
  // Its own `mcp` subcommand: the first word after what it runs.
  const sub = words.slice(at + 1).find((w) => !w.startsWith('-'));
  return sub === 'mcp' || sub === 'mcp-server';
}

/** The words after the agent CLI in a command line (`node …/codex resume x` → `resume x`). */
const agentArgs = (words: string[]) => {
  const at = words.findIndex((w) => anyAgentCli(w));
  return at < 0 ? null : words.slice(at + 1).join(' ');
};

/**
 * What runs with the agent `root` (its session's process group leader) in a
 * `ps -axo pid=,ppid=,pgid=,command=` table. Ending a session signals its whole process group,
 * so two sets are judged: `root`'s descendants (by parent) and every member of its group (a
 * worker reparented away still in it). Each must be a verified helper (`helperCommand`) or the
 * agent's own implementation: a wrapper's one direct child running an agent CLI with the very
 * same arguments (npm's `codex resume x` → `…/codex resume x`). Any other agent process (a
 * child `codex exec …`) is work, as is anything unknown.
 * `quiet`: nothing else runs; `busy`: something does (or the tree is too deep); `unknown`:
 * `root` is not in the table. Errs on staying awake.
 */
export function processTree(table: string, root: number): ProcessTree {
  const rows = new Map<number, { pid: number; ppid: number; pgid: number; words: string[] }>();
  for (const line of table.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const row = {
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      words: m[4].trim().split(/\s+/),
    };
    rows.set(row.pid, row);
  }
  const top = rows.get(root);
  if (!top) return 'unknown';
  const topArgs = agentArgs(top.words);
  let implementation: number | null = null;
  for (const row of rows.values())
    if (
      row.ppid === root &&
      anyAgentCli(row.words[0] ?? '') &&
      topArgs !== null &&
      agentArgs(row.words) === topArgs &&
      implementation === null
    )
      implementation = row.pid;
  const allowed = (row: { pid: number; words: string[] }) =>
    row.pid === root || row.pid === implementation || helperCommand(row.words.join(' '));
  // Descendants by parent, at most 6 deep.
  const children = new Map<number, number[]>();
  for (const row of rows.values()) {
    const list = children.get(row.ppid) ?? [];
    list.push(row.pid);
    children.set(row.ppid, list);
  }
  const judge = (pid: number, depth: number): boolean =>
    (children.get(pid) ?? []).every((child) => {
      const row = rows.get(child)!;
      return allowed(row) && depth < 6 && judge(child, depth + 1);
    });
  if (!judge(root, 0)) return 'busy';
  // Every member of its process group, wherever its parent is now.
  for (const row of rows.values()) if (row.pgid === root && !allowed(row)) return 'busy';
  return 'quiet';
}

/** A session's byte counters (output read, output forwarded, keys written) as one mark. */
const counters = (s: Pick<SessionStats, 'bytesIn' | 'bytesOut' | 'bytesWritten'>) =>
  `${s.bytesIn}:${s.bytesOut}:${s.bytesWritten}`;

/** Why a session may not sleep now. */
export type SleepBlock = 'ended' | 'unknown' | 'busy' | 'scheduled' | 'shown' | 'active';

/** Statuses and phases of a conversation at work or waiting for the person. */
const BUSY_STATUS = new Set(['work', 'think', 'call']);
const BUSY_PHASE = new Set(['working', 'thinking', 'needs-input']);

/** At work or waiting for the person, by the office's state of it: never put to sleep. */
export const conversationBusy = (c: Pick<SleepConversation, 'status' | 'phase'>) =>
  BUSY_STATUS.has(c.status) || (!!c.phase && BUSY_PHASE.has(c.phase));

/** The one conversation a session can be resumed as, or null (none, several, not resumable). */
export function resumableConversation(
  c: Pick<SleepCandidate, 'command' | 'conversations'>,
): SleepConversation | null {
  if (c.conversations.length !== 1) return null;
  const conversation = c.conversations[0];
  // The session runs the agent itself (the built-in launch runs it directly): a shell that
  // happens to hold an agent would lose whatever else it runs.
  if (!agentRuns(conversation.provider, c.command)) return null;
  const refusal = agentRefusal({
    kind: 'resume',
    provider: conversation.provider as Provider,
    nativeId: conversation.nativeId,
  });
  return refusal ? null : conversation;
}

/**
 * Why this session may not sleep now (null: it may). `manual` (지금 재우기): the person asked,
 * so a window on it and recent activity do not hold it back; a conversation at work or waiting,
 * or one that cannot be resumed, still does.
 */
export function sleepBlock(
  c: SleepCandidate,
  now: number,
  windowMs: number,
  manual = false,
): SleepBlock | null {
  if (!c.live) return 'ended';
  const conversation = resumableConversation(c);
  if (!conversation) return 'unknown';
  if (
    conversation.stale ||
    conversationBusy(conversation) ||
    // Ending the agent ends its process group: other work under it (or a tree not read) stays.
    c.tree !== 'quiet'
  )
    return 'busy';
  // Its agent's own timer or background work (not a process of its own): ending it loses that.
  if (c.timers !== undefined && c.timers !== false) return 'scheduled';
  if (manual) return null;
  if (c.shown || c.attached > 0) return 'shown';
  if (now - c.lastActivity < windowMs || now - conversation.updatedAt < windowMs) return 'active';
  return null;
}

/** The sessions to put to sleep now: none while the setting is off. */
export function sessionsToSleep(
  candidates: SleepCandidate[],
  prefs: SleepPrefs,
  now: number,
): string[] {
  if (!prefs.enabled || !(prefs.minutes > 0)) return [];
  const windowMs = prefs.minutes * 60_000;
  return candidates.filter((c) => sleepBlock(c, now, windowMs) === null).map((c) => c.id);
}

/**
 * When each live session last printed or took input: its byte counters (output read, output
 * forwarded, keys written) compared list to list. A session first seen counts as active then,
 * so nothing sleeps sooner than a whole window after the app started watching it.
 */
export class ActivityTracker {
  private seen = new Map<string, { mark: string; at: number }>();

  observe(
    sessions: Pick<SessionStats, 'id' | 'bytesIn' | 'bytesOut' | 'bytesWritten' | 'exit'>[],
    now: number,
  ) {
    const live = new Set<string>();
    for (const s of sessions) {
      if (s.exit) continue;
      live.add(s.id);
      const mark = `${s.bytesIn}:${s.bytesOut}:${s.bytesWritten}`;
      const before = this.seen.get(s.id);
      if (!before || before.mark !== mark) this.seen.set(s.id, { mark, at: now });
    }
    for (const id of this.seen.keys()) if (!live.has(id)) this.seen.delete(id);
  }

  /** Epoch ms of its latest activity seen (undefined: never seen). */
  last(id: string): number | undefined {
    return this.seen.get(id)?.at;
  }
}

/** An asleep session: what brings its conversation back, and what its row shows meanwhile. */
export interface SleptSession {
  /** The session id it had (its row keeps it). */
  id: string;
  provider: string;
  nativeId: string;
  cwd: string;
  program: string;
  startedAt: number;
  /** When it was put to sleep. */
  at: number;
  /** The office conversation (its card, its duplicate check). */
  officeId: string;
  name: string;
  alias?: string;
  title?: string;
  project?: TermProject;
  /**
   * It ran without permission prompts (its agent's skip flag): a wake starts it the same way.
   * Always written; a record from before it was kept (missing) wakes with prompts.
   */
  skipPermissions?: boolean;
  /**
   * Ended to move to a new terminal host daemon (#458, desktop/term-handover.ts), not for being
   * idle: the handover wakes it once the new daemon runs, and shows it where it was shown.
   */
  handover?: { window?: boolean; manager?: boolean; focused?: boolean };
  /**
   * Not put to sleep: it was open in an earlier terminal host daemon that went away (a Mac
   * restart, a crash, a kill) and is listed again from the app's snapshot of it (#494,
   * desktop/term-restore.ts). `daemon`: that earlier daemon (pid, start time). Nothing starts
   * it by itself; opening it wakes it like any asleep session.
   */
  restored?: { daemon: { pid: number; startedAt: number } };
  /** The office's project of its conversation (`Session.project`), when known (#494). */
  officeProject?: string;
}

/** Longer than an end takes (SIGHUP, then SIGKILL after 3 s): a live session past it is awake. */
export const SLEEP_GRACE_MS = 15_000;

/** At most this many asleep sessions are kept (the oldest go first). */
export const SLEPT_MAX = 100;

/**
 * At most this many restored sessions (#494) are kept, apart from the asleep ones: a restart
 * never pushes out a conversation the person or the sleeper put to sleep.
 */
export const RESTORED_MAX = 100;

const validRecord = (r: unknown): r is SleptSession => {
  const x = r as SleptSession;
  return (
    !!x &&
    typeof x.id === 'string' &&
    typeof x.provider === 'string' &&
    typeof x.nativeId === 'string' &&
    typeof x.cwd === 'string' &&
    typeof x.program === 'string' &&
    typeof x.officeId === 'string' &&
    typeof x.name === 'string' &&
    Number.isFinite(x.startedAt) &&
    Number.isFinite(x.at)
  );
};

/** Where asleep sessions are kept; a missing or broken file is an empty list. */
export interface SleepFile {
  read(): string | null;
  write(text: string): void;
}

/** A small JSON file of the app's data folder (`term-sleep.json`, or another one's name). */
export function sleepFile(dataDir: string, name = 'term-sleep.json'): SleepFile {
  const file = path.join(dataDir, name);
  return {
    read: () => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
    write: (text) => {
      mkdirSync(dataDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      // Flushed to disk before it replaces the file: a handover ends a session only after its
      // record is surely kept (#458).
      writeFileSync(tmp, text, { mode: 0o600, flush: true });
      renameSync(tmp, file);
    },
  };
}

/**
 * The one-time word that sleeping is on by default now (#535): due while the built-in terminal is
 * on and the person never chose either way (`builtinTerminalSleep` missing), until said once.
 */
export const sleepNoticeDue = (
  prefs: { builtinTerminal?: boolean; builtinTerminalSleep?: boolean } | null | undefined,
  told: boolean,
) => !told && prefs?.builtinTerminal === true && prefs.builtinTerminalSleep === undefined;

/**
 * Says it once, wherever it is first seen (an app notification, else the terminal manager when
 * it opens), and remembers that in the app's data folder (`term-sleep-told.json`).
 */
export class SleepNotice {
  private said: boolean | null = null;
  /** An app notification put up, not yet known to have shown: not put up again meanwhile. */
  private waiting = false;
  /** One did not show this run (blocked, failed, never appeared): the manager says it instead. */
  private missed = false;

  constructor(private readonly file: SleepFile) {}

  private told() {
    this.said ??= this.file.read() !== null;
    return this.said;
  }

  private remember() {
    if (this.said === true) return;
    this.said = true;
    try {
      this.file.write(JSON.stringify({ at: Date.now() }));
    } catch {
      /* said for this run at least */
    }
  }

  /**
   * By an app notification: `show` puts it up (false: could not, e.g. notifications are off) and
   * hands `seen` on, told later whether it really showed (#536 review 4). Remembered as said only
   * once it showed; one that did not leaves it to the manager (`say`), never tried again this
   * run. Answers whether it was put up now.
   */
  offer(
    prefs: Parameters<typeof sleepNoticeDue>[0],
    show: (seen: (shown: boolean) => void) => boolean,
  ): boolean {
    if (this.waiting || this.missed || !sleepNoticeDue(prefs, this.told())) return false;
    this.waiting = true;
    let told = false;
    const seen = (shown: boolean) => {
      if (told) return;
      told = true;
      this.waiting = false;
      if (shown) this.remember();
      else this.missed = true;
    };
    let up = false;
    try {
      up = show(seen);
    } finally {
      // Not put up at all (off in Settings): not tried in vain, just not said yet.
      if (!up && !told) {
        told = true;
        this.waiting = false;
      }
    }
    return up;
  }

  /**
   * In the manager's own line (it surely shows): said now, if still due. Not while an app
   * notification of it waits to be seen (#536 review 9): only once that failed or never showed.
   */
  say(prefs: Parameters<typeof sleepNoticeDue>[0]): boolean {
    if (this.waiting || !sleepNoticeDue(prefs, this.told())) return false;
    this.remember();
    return true;
  }
}

export class SleepStore {
  private records: SleptSession[] | null = null;
  constructor(private readonly file: SleepFile) {}

  list(): SleptSession[] {
    if (!this.records) {
      try {
        const parsed = JSON.parse(this.file.read() ?? '[]') as unknown;
        this.records = Array.isArray(parsed) ? parsed.filter(validRecord) : [];
      } catch {
        this.records = [];
      }
    }
    return this.records;
  }

  get(id: string) {
    return this.list().find((r) => r.id === id);
  }

  /** Answers whether it was written to the file (it is kept in memory either way). */
  add(record: SleptSession): boolean {
    return this.save(this.withAdded([record]));
  }

  /**
   * Adds these records at once (#494's restore), taking out `remove` (records they replace):
   * merged into the file as it is now (another instance of the app may have written it), written
   * in one go, and kept only if written; a failed write leaves the list as it was (nothing it
   * would have pushed out is lost).
   */
  addAll(records: SleptSession[], remove: string[] = []): boolean {
    const gone = new Set(remove);
    const next = this.withAdded(records, this.onDisk() ?? this.list()).filter(
      (r) => !gone.has(r.id),
    );
    try {
      this.file.write(JSON.stringify(next));
    } catch {
      return false;
    }
    this.records = next;
    return true;
  }

  /** The records in the file right now (null: it could not be read as a list). */
  private onDisk(): SleptSession[] | null {
    try {
      const parsed = JSON.parse(this.file.read() ?? '[]') as unknown;
      return Array.isArray(parsed) ? parsed.filter(validRecord) : null;
    } catch {
      return null;
    }
  }

  /** The list (by default the one held) with these records in, within its limits. */
  private withAdded(records: SleptSession[], base = this.list()): SleptSession[] {
    const ids = new Set(records.map((r) => r.id));
    const all = [...base.filter((r) => !ids.has(r.id)), ...records].sort((a, b) => a.at - b.at);
    // A handover's records are brief and must come back: never counted against the limit, and
    // never the reason an older asleep conversation's record is dropped.
    const moved = all.filter((r) => r.handover);
    // Restored ones (#494) are counted apart: they never push out a conversation put to sleep.
    const restored = all.filter((r) => !r.handover && r.restored).slice(-RESTORED_MAX);
    const asleep = all.filter((r) => !r.handover && !r.restored).slice(-SLEPT_MAX);
    return [...asleep, ...restored, ...moved].sort((a, b) => a.at - b.at);
  }

  remove(id: string): boolean {
    const list = this.list();
    if (!list.some((r) => r.id === id)) return false;
    this.save(list.filter((r) => r.id !== id));
    return true;
  }

  private save(next: SleptSession[]): boolean {
    this.records = next;
    try {
      this.file.write(JSON.stringify(next));
      return true;
    } catch {
      /* kept in memory: the list still shows it until the app quits */
      return false;
    }
  }
}

/** An asleep session's row in the list (no process, no window). */
export function asleepRow(r: SleptSession, said = '', waking = false): BuiltinSessionRow {
  return {
    id: r.id,
    program: r.program,
    cwd: r.cwd,
    agents: [
      {
        id: r.officeId,
        name: r.name,
        provider: r.provider,
        ...(r.alias && { alias: r.alias }),
        ...(r.title && { title: r.title }),
        ...(r.project && { project: r.project }),
        // Its conversation's last message, as the office still reads it (the manager's preview).
        ...(said && { said }),
      },
    ],
    ...(r.project && { project: r.project }),
    startedAt: r.startedAt,
    pid: 0,
    windowOpen: false,
    attached: 0,
    asleep: { at: r.at, ...(r.restored && { restored: true }), ...(waking && { waking: true }) },
  };
}

/** Why the person's 지금 재우기 or 깨우기 was refused (in their language, by main). */
/**
 * How a wake runs (#528): `unattended`, nobody watches it (it never asks anything);
 * `stillWanted`, looked at again right before its session starts (false: nothing starts).
 */
export interface WakeOptions {
  unattended?: boolean;
  stillWanted?: () => boolean;
}

export class SleepError extends Error {
  constructor(
    readonly code: SleepBlock | 'gone' | 'waking',
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface TermSleeperDeps {
  prefs(): SleepPrefs;
  /** The daemon's list, fresh (null: none runs). Never starts a daemon. */
  listing(): Promise<ListResult | null>;
  /**
   * The office conversations running in these sessions. `fresh`: located anew, no cached
   * terminal lookups (the look right before a session is put to sleep).
   */
  conversationsIn(
    sessions: { id: string; cwd: string }[],
    fresh?: boolean,
  ): Promise<Map<string, SleepConversation[]>>;
  /** A window of the app shows it, or the terminal manager has it selected. */
  shown(session: string): boolean;
  /** What runs under each of these agent processes (`processTree`; missing: unknown). */
  trees(pids: number[]): Promise<Map<number, ProcessTree>>;
  /** Ends the session (the usual end, without asking). */
  kill(session: string): Promise<boolean>;
  /**
   * Resumes an asleep session's conversation in a new built-in session; answers its id (null:
   * it may have started but was not seen yet). Throws with the reason when it was refused.
   */
  resume(record: SleptSession, options?: WakeOptions): Promise<string | null>;
  /**
   * Whether its agent waits on a clock of its own (`SleepCandidate.timers`): its adapter's read
   * of its records; null when not known. Missing: never looked at.
   */
  timers?(conversation: SleepConversation): Promise<boolean | null>;
  store: SleepStore;
  now?: () => number;
}

/**
 * The sleeping itself: a tick now and then (only while the setting is on) puts the idle ones to
 * sleep; the person's 지금 재우기 and 깨우기 come through `sleep` and `wake`.
 */
export class TermSleeper {
  readonly tracker = new ActivityTracker();
  private waking = new Set<string>();
  /** Office conversations whose wake started a session, and when (`coming`). */
  private woken = new Map<string, number>();
  /** Wakes under way, by office conversation: shared by the sends that come meanwhile. */
  private wakes = new Map<string, Promise<string | null>>();
  private putting = new Set<string>();
  private running = false;
  private readonly now: () => number;

  constructor(private readonly deps: TermSleeperDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** The asleep sessions, newest first. */
  asleep(): SleptSession[] {
    return [...this.deps.store.list()].sort((a, b) => b.at - a.at);
  }

  has(id: string) {
    return !!this.deps.store.get(id);
  }

  /**
   * Its wake is under way now (#569), whoever asked (the manager, a card's send, the resume after
   * a restart, Settings): the manager keeps such a row out of its 잠듦 N fold.
   */
  isWaking(id: string) {
    return this.waking.has(id);
  }

  /**
   * A session of this office conversation is on its way (#535): it is asleep (or being woken), or
   * a wake of it started one less than `withinMs` ago (not seen live yet).
   */
  coming(officeId: string, withinMs: number): boolean {
    if (this.deps.store.list().some((r) => r.officeId === officeId)) return true;
    return this.wokenWithin(officeId, withinMs);
  }

  /**
   * The wake of this office conversation under way now, if any (#536 review 6): sends that come
   * meanwhile wait on it, and its failure is theirs. Apart from the asleep record, which stays
   * until the session started.
   */
  wakingFor(officeId: string): Promise<string | null> | undefined {
    return this.wakes.get(officeId);
  }

  /** A wake of this office conversation started a session less than `withinMs` ago. */
  wokenWithin(officeId: string, withinMs: number): boolean {
    const at = this.woken.get(officeId);
    if (at === undefined) return false;
    if (this.now() - at < withinMs) return true;
    this.woken.delete(officeId);
    return false;
  }

  /**
   * Every live session as the decision sees it, fresh (a handover's plan, #458); none when no
   * daemon runs.
   */
  async look(): Promise<SleepCandidate[]> {
    return (await this.candidates()).map((c) => c.candidate);
  }

  /**
   * Ends a session to resume it in a new daemon (#458): recorded as asleep with `handover`, then
   * ended. Without `force` the same checks as 지금 재우기 (at work or waiting, or activity since
   * it looked, refuse it), and it must have been quiet for `quietMs` as seen now; with `force`
   * (the person agreed to interrupt it) only a session that cannot be resumed is refused.
   */
  async handOver(
    session: string,
    view: NonNullable<SleptSession['handover']>,
    force = false,
    quietMs = 0,
  ): Promise<boolean> {
    const found = (await this.candidates(session))[0];
    if (!found) throw new SleepError('gone');
    if (!resumableConversation(found.candidate)) throw new SleepError('unknown');
    if (!force) {
      const block = sleepBlock(found.candidate, this.now(), 0, true);
      if (block) throw new SleepError(block);
      // Typed into or printed since the plan: as quiet as the plan asked, looked at again now.
      if (this.now() - found.candidate.lastActivity < quietMs) throw new SleepError('active');
    }
    return this.put(found.stats, found.candidate, false, { handover: view }, force);
  }

  /**
   * Lists the daemon's sessions as the decision sees them, fresh (activity recorded on the way).
   * `only`: just these sessions (the look again right before one is put to sleep).
   */
  private async candidates(
    only?: string,
  ): Promise<{ stats: SessionStats; candidate: SleepCandidate }[]> {
    const list = await this.deps.listing();
    if (!list) return [];
    const now = this.now();
    this.tracker.observe(list.sessions, now);
    this.reconcile(list.sessions.filter((s) => !s.exit).map((s) => s.id));
    // Already asleep (its agent still ending): never put to sleep twice.
    const live = list.sessions.filter(
      (s) => !s.exit && !this.deps.store.get(s.id) && (only === undefined || s.id === only),
    );
    if (!live.length) return [];
    const [found, trees] = await Promise.all([
      // The look right before an end (`only`) locates its conversation anew.
      this.deps.conversationsIn(
        live.map((s) => ({ id: s.id, cwd: s.cwd })),
        only !== undefined,
      ),
      this.deps.trees(live.map((s) => s.pid)).catch(() => new Map<number, ProcessTree>()),
    ]);
    const out = live.map((stats): { stats: SessionStats; candidate: SleepCandidate } => ({
      stats,
      candidate: {
        id: stats.id,
        live: true,
        program: path.basename(stats.argv[0] ?? ''),
        command: stats.argv[0] ?? '',
        tree: trees.get(stats.pid) ?? 'unknown',
        attached: stats.attached,
        shown: this.deps.shown(stats.id),
        lastActivity: this.tracker.last(stats.id) ?? now,
        conversations: found.get(stats.id) ?? [],
      },
    }));
    // Its agent's own clock (#535), read only for what could sleep otherwise (a conversation at
    // work is never read: its records change all the time). A failed read is not known.
    const timers = this.deps.timers;
    if (timers)
      await Promise.all(
        out.map(async ({ candidate }) => {
          const one = resumableConversation(candidate);
          if (!one || sleepBlock(candidate, now, 0, true) !== null) return;
          candidate.timers = await timers(one).catch(() => null);
        }),
      );
    return out;
  }

  /**
   * Forgets asleep records whose session still runs in the daemon well after it was put to sleep
   * (the app stopped between writing the record and ending the agent): the session is awake.
   * A record younger than the kill's grace is its agent still ending, never forgotten.
   */
  reconcile(liveSessions: Iterable<string>) {
    const live = new Set(liveSessions);
    const now = this.now();
    for (const r of this.deps.store.list())
      if (live.has(r.id) && now - r.at > SLEEP_GRACE_MS) this.deps.store.remove(r.id);
  }

  /** Puts the idle sessions to sleep (none while the setting is off); answers which. */
  async tick(): Promise<string[]> {
    const prefs = this.deps.prefs();
    if (!prefs.enabled || this.running) return [];
    this.running = true;
    try {
      const all = await this.candidates();
      const ids = new Set(
        sessionsToSleep(
          all.map((c) => c.candidate),
          prefs,
          this.now(),
        ),
      );
      const slept: string[] = [];
      for (const { stats, candidate } of all) {
        if (!ids.has(stats.id)) continue;
        // Looked at again right before: earlier lookups and kills took time, and meanwhile it may
        // have printed, been typed into, opened, or its conversation started working.
        const now = this.deps.prefs();
        if (!now.enabled) break;
        const fresh = (await this.candidates(stats.id).catch(() => []))[0];
        if (!fresh || sleepBlock(fresh.candidate, this.now(), now.minutes * 60_000) !== null)
          continue;
        // Located anew it must be the same conversation the decision was about.
        if (resumableConversation(fresh.candidate)?.id !== resumableConversation(candidate)?.id)
          continue;
        if (await this.put(fresh.stats, fresh.candidate, true).catch(() => false))
          slept.push(stats.id);
      }
      return slept;
    } finally {
      this.running = false;
    }
  }

  /** 지금 재우기: this session, now (a conversation at work or not resumable is refused). */
  async sleep(session: string): Promise<boolean> {
    const found = (await this.candidates(session))[0];
    if (!found) throw new SleepError('gone');
    const block = sleepBlock(found.candidate, this.now(), 0, true);
    if (block) throw new SleepError(block);
    return this.put(found.stats, found.candidate);
  }

  /**
   * Records it, then ends its agent; a failed end forgets the record again. `auto` (the tick):
   * right before, after every other lookup, the daemon is asked once more and the setting read
   * again; anything changed since the decision (its counters, a view attached, a window opened,
   * the option off or its wait now longer than its quiet) leaves it awake. Nothing is awaited
   * between that last look and the end.
   */
  private async put(
    stats: SessionStats,
    candidate: SleepCandidate,
    auto = false,
    extra: Partial<SleptSession> = {},
    force = false,
  ): Promise<boolean> {
    const conversation = resumableConversation(candidate);
    // Being put to sleep already (the tick and a 지금 재우기, or two windows), or asleep: the
    // other one's record is never rolled back by this one.
    if (!conversation || this.putting.has(stats.id) || this.deps.store.get(stats.id)) return false;
    this.putting.add(stats.id);
    try {
      const latest = (await this.deps.listing().catch(() => null))?.sessions.find(
        (s) => s.id === stats.id,
      );
      if (!latest || latest.exit) return false;
      if (auto && !this.unchanged(stats, latest, candidate)) return false;
      // 지금 재우기 skips the wait and the window, never activity since it looked: said so.
      if (!auto && !force && counters(latest) !== counters(stats)) throw new SleepError('active');
      return await this.record(stats, candidate, conversation, extra);
    } finally {
      this.putting.delete(stats.id);
    }
  }

  /** The tick's last look: the same session, untouched, the option still allowing it. */
  private unchanged(before: SessionStats, latest: SessionStats, candidate: SleepCandidate) {
    const prefs = this.deps.prefs();
    return (
      prefs.enabled &&
      prefs.minutes > 0 &&
      // Both quiets against the wait as set now: its terminal's and its conversation's.
      this.now() - candidate.lastActivity >= prefs.minutes * 60_000 &&
      this.now() - (resumableConversation(candidate)?.updatedAt ?? this.now()) >=
        prefs.minutes * 60_000 &&
      counters(latest) === counters(before) &&
      latest.attached === before.attached &&
      latest.attached === 0 &&
      !this.deps.shown(before.id)
    );
  }

  private async record(
    stats: SessionStats,
    candidate: SleepCandidate,
    conversation: SleepConversation,
    extra: Partial<SleptSession> = {},
  ): Promise<boolean> {
    const kept = this.deps.store.add({
      id: stats.id,
      provider: conversation.provider,
      nativeId: conversation.nativeId,
      cwd: stats.cwd,
      program: candidate.program,
      startedAt: stats.createdAt,
      at: this.now(),
      officeId: conversation.id,
      name: conversation.name,
      ...(conversation.alias && { alias: conversation.alias }),
      ...(conversation.title && { title: conversation.title }),
      ...(conversation.project && { project: conversation.project }),
      skipPermissions: agentSkips(conversation.provider, stats.argv),
      ...extra,
    });
    // A handover's record must survive the app (it is what brings the session back): not
    // written, nothing is ended.
    if (extra.handover && !kept) {
      this.deps.store.remove(stats.id);
      throw new SleepError('unknown', 'record not kept');
    }
    let killed = false;
    try {
      killed = await this.deps.kill(stats.id);
    } finally {
      if (!killed) this.deps.store.remove(stats.id);
    }
    return killed;
  }

  /**
   * 깨우기: resumes it in a new session and forgets it once that started (or may have: waking it
   * again would start it twice); answers the new session's id when seen.
   */
  async wake(id: string, options?: WakeOptions): Promise<string | null> {
    const record = this.deps.store.get(id);
    if (!record) throw new SleepError('gone');
    if (this.waking.has(id)) throw new SleepError('waking');
    this.waking.add(id);
    const run = (async () => {
      const session = await this.deps.resume(record, options);
      this.deps.store.remove(id);
      this.woken.set(record.officeId, this.now());
      return session;
    })();
    this.wakes.set(record.officeId, run);
    try {
      return await run;
    } finally {
      this.waking.delete(id);
      if (this.wakes.get(record.officeId) === run) this.wakes.delete(record.officeId);
    }
  }

  /** Forgets an asleep session (its row's 종료: there is no process left to end). */
  forget(id: string) {
    return this.deps.store.remove(id);
  }

  /**
   * Forgets asleep sessions whose conversation runs again in another live built-in session
   * (resumed by other means): their row would only offer to start it twice. Its own session,
   * still ending, never counts.
   */
  prune(running: Iterable<{ session: string; conversation: string }>) {
    const list = [...running];
    for (const r of this.deps.store.list())
      if (list.some((x) => x.conversation === r.officeId && x.session !== r.id))
        this.deps.store.remove(r.id);
  }
}
