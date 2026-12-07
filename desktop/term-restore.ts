import path from 'node:path';
import { agentSkips } from './launch/agents.js';
import type { ListResult, SessionStats } from './term-host/protocol.js';
import {
  resumableConversation,
  type SleepConversation,
  type SleepFile,
  type SleepStore,
  type SleptSession,
} from './term-sleep.js';

/**
 * Sessions open before the terminal daemon went away (#494, TERM-HOST.md): when the daemon
 * (agent-office-term-host) ends with sessions in it (a Mac restart, a crash, a kill), the ones
 * that could be resumed come back listed as asleep (잠듦), marked as open before the restart, so
 * opening one wakes it like any asleep session (`resumeAsleep`: same folder, same queue and
 * duplicate check, its own permission flag). Nothing is started by itself.
 *
 * - While a daemon runs, every list the app reads anyway (`TermBuiltin.seen`: the health
 *   watch's minute, Settings, the manager, the sleeper) refreshes a snapshot of its live sessions
 *   that could be resumed, by the same rule as sleeping (`resumableConversation`), tagged with
 *   the daemon (pid + start time). No lookup of its own: the conversation of a session is what
 *   main already remembers of it (a list found it, a launch started it).
 * - A session that ends while its daemon lives (ended by the person, by sleeping, by a handover,
 *   or by itself) leaves the snapshot: only a daemon that went away takes sessions with it.
 * - When a list comes from another daemon (or none runs), the snapshot's sessions become asleep
 *   records with `restored`, unless that conversation is asleep already (a handover's record,
 *   a sleep) or runs in a live session of the new daemon.
 * - Kept in its own small file of the app's data folder (`term-restore.json`), apart from the
 *   asleep records; the term-host protocol is untouched.
 */

/** A daemon as a list names it. */
export interface DaemonMark {
  pid: number;
  startedAt: number;
}

/** What waking a session needs, kept while it runs (an asleep record but for when it slept). */
export type RestoreEntry = Omit<SleptSession, 'at' | 'handover' | 'restored'>;

/** The live sessions of one daemon that could be resumed. */
export interface RestoreSnapshot {
  daemon: DaemonMark;
  sessions: RestoreEntry[];
}

/** At most this many sessions are kept in the snapshot. */
export const RESTORE_MAX = 100;

export const sameDaemon = (a: DaemonMark | null, b: DaemonMark | null) =>
  !!a && !!b && a.pid === b.pid && a.startedAt === b.startedAt;

const markOf = (list: ListResult | null): DaemonMark | null =>
  list ? { pid: list.daemon.pid, startedAt: list.daemon.startedAt } : null;

/**
 * A live session's entry: its one conversation, when it could be resumed (the session runs that
 * agent itself and its adapter accepts a resume), else null.
 */
export function restoreEntry(
  stats: SessionStats,
  conversations: SleepConversation[],
): RestoreEntry | null {
  if (stats.exit) return null;
  const command = stats.argv[0] ?? '';
  const conversation = resumableConversation({ command, conversations });
  if (!conversation) return null;
  return {
    id: stats.id,
    provider: conversation.provider,
    nativeId: conversation.nativeId,
    cwd: stats.cwd,
    program: path.basename(command),
    startedAt: stats.createdAt,
    officeId: conversation.id,
    name: conversation.name,
    ...(conversation.alias && { alias: conversation.alias }),
    ...(conversation.title && { title: conversation.title }),
    ...(conversation.project && { project: conversation.project }),
    // As it runs now (its own skip flag): a wake starts it the same way.
    skipPermissions: agentSkips(conversation.provider, stats.argv),
  };
}

/**
 * The snapshot after a list of `list`'s daemon. `known`: the entry of each live session whose
 * conversations main knows now (null: known, and not resumable); a live session missing from it
 * keeps its earlier entry of the same daemon (main forgets what it knew when the app restarts,
 * the daemon does not). Ended and gone sessions leave.
 */
export function nextSnapshot(
  previous: RestoreSnapshot | null,
  list: ListResult,
  known: Map<string, RestoreEntry | null>,
): RestoreSnapshot {
  const daemon = markOf(list)!;
  const before = sameDaemon(previous?.daemon ?? null, daemon)
    ? new Map(previous!.sessions.map((e) => [e.id, e]))
    : new Map<string, RestoreEntry>();
  const sessions: RestoreEntry[] = [];
  for (const s of list.sessions) {
    if (s.exit) continue;
    const entry = known.has(s.id) ? known.get(s.id) : before.get(s.id);
    if (entry) sessions.push(entry);
  }
  return { daemon, sessions: sessions.slice(-RESTORE_MAX) };
}

/**
 * The asleep records to add once `current` (null: none runs) is not the snapshot's daemon: each
 * of its sessions, unless that session or its conversation is asleep already (a handover's
 * record, a sleep), or the conversation runs in a live session of the new daemon (`running`:
 * office conversation ids). One record per conversation. None while the daemon is the same.
 */
export function restoredRecords(
  snapshot: RestoreSnapshot | null,
  current: DaemonMark | null,
  asleep: Pick<SleptSession, 'id' | 'officeId'>[],
  running: Iterable<string>,
  now: number,
): SleptSession[] {
  if (!snapshot || sameDaemon(snapshot.daemon, current)) return [];
  const taken = new Set([...asleep.map((r) => r.officeId), ...running]);
  const ids = new Set(asleep.map((r) => r.id));
  const out: SleptSession[] = [];
  for (const entry of snapshot.sessions) {
    if (ids.has(entry.id) || taken.has(entry.officeId)) continue;
    taken.add(entry.officeId);
    out.push({ ...entry, at: now, restored: { daemon: snapshot.daemon } });
  }
  return out;
}

const validEntry = (e: unknown): e is RestoreEntry => {
  const x = e as RestoreEntry;
  return (
    !!x &&
    typeof x.id === 'string' &&
    typeof x.provider === 'string' &&
    typeof x.nativeId === 'string' &&
    typeof x.cwd === 'string' &&
    typeof x.program === 'string' &&
    typeof x.officeId === 'string' &&
    typeof x.name === 'string' &&
    Number.isFinite(x.startedAt)
  );
};

/** The snapshot as kept in its file; missing or broken: none. */
export function parseSnapshot(text: string | null): RestoreSnapshot | null {
  if (!text) return null;
  try {
    const x = JSON.parse(text) as RestoreSnapshot;
    if (!x || !Number.isFinite(x.daemon?.pid) || !Number.isFinite(x.daemon?.startedAt)) return null;
    if (!Array.isArray(x.sessions)) return null;
    return {
      daemon: { pid: x.daemon.pid, startedAt: x.daemon.startedAt },
      sessions: x.sessions.filter(validEntry),
    };
  } catch {
    return null;
  }
}

export interface TermRestorerDeps {
  /** Settings › 터미널's option, with the built-in terminal on (`builtinTerminalRestoreAfterRestart`). */
  enabled(): boolean;
  /**
   * The office conversations main knows run in each of these live sessions; a session left out
   * is not known now (its earlier entry is kept).
   */
  conversations(sessions: SessionStats[]): Map<string, SleepConversation[]>;
  /** The asleep records (where restored ones go). */
  store: SleepStore;
  /** Where the snapshot is kept (`sleepFile(dataDir, 'term-restore.json')`). */
  file: SleepFile;
  now?: () => number;
}

/** The snapshot kept up to date from the lists the app reads, and turned into asleep rows. */
export class TermRestorer {
  private snapshot: RestoreSnapshot | null | undefined;
  private written: string | undefined;
  private readonly now: () => number;

  constructor(private readonly deps: TermRestorerDeps) {
    this.now = deps.now ?? Date.now;
  }

  private load(): RestoreSnapshot | null {
    if (this.snapshot === undefined) {
      const text = this.deps.file.read();
      this.snapshot = parseSnapshot(text);
      this.written = this.snapshot ? JSON.stringify(this.snapshot) : '';
    }
    return this.snapshot;
  }

  private save(next: RestoreSnapshot | null) {
    this.snapshot = next;
    // Written only when it changed: a list comes every few seconds while one is shown.
    const text = next && next.sessions.length ? JSON.stringify(next) : '';
    if (text === this.written) return;
    try {
      this.deps.file.write(text || 'null');
      this.written = text;
    } catch {
      /* kept in memory: the next list tries again */
    }
  }

  /** The snapshot now (tests, diagnostics). */
  current(): RestoreSnapshot | null {
    return this.load();
  }

  /**
   * A list read from the daemon (null: none runs; an error: not known, nothing changes).
   * Answers the asleep records it added (sessions of an earlier daemon that went away).
   */
  observe(list: ListResult | null | Error): SleptSession[] {
    if (list instanceof Error) return [];
    if (!this.deps.enabled()) {
      // Off: nothing is kept, so turning it on later never brings back old sessions.
      if (this.load()) this.save(null);
      return [];
    }
    const snapshot = this.load();
    const current = markOf(list);
    const live = list ? list.sessions.filter((s) => !s.exit) : [];
    const found = live.length ? this.deps.conversations(live) : new Map();
    const known = new Map<string, RestoreEntry | null>();
    for (const s of live) {
      const conversations = found.get(s.id);
      if (conversations) known.set(s.id, restoreEntry(s, conversations));
    }
    const running = [...found.values()].flatMap((cs: SleepConversation[]) => cs.map((c) => c.id));
    const added = restoredRecords(snapshot, current, this.deps.store.list(), running, this.now());
    for (const record of added) this.deps.store.add(record);
    this.save(list ? nextSnapshot(snapshot, list, known) : null);
    return added;
  }

  /** The person ended it (or the app did, to sleep or hand it over): never restored. */
  forget(session: string) {
    const snapshot = this.load();
    if (!snapshot?.sessions.some((e) => e.id === session)) return;
    this.save({ ...snapshot, sessions: snapshot.sessions.filter((e) => e.id !== session) });
  }
}
