import path from 'node:path';
import { agentSkips, anyAgentCli } from './launch/agents.js';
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
 *   the daemon (pid + start time). The conversation of a session is what main already remembers
 *   of it (a list found it, a launch started it); a live agent session main does not know is
 *   located now and then (`locate`: cached lookups, a few sessions at a time, every few minutes).
 * - A session that ends while its daemon lives (ended by the person, by sleeping, by a handover,
 *   or by itself) leaves the snapshot: only a daemon that went away takes sessions with it. One
 *   asked to end stays out until it is seen gone (`forget`), back in if its end failed (`keep`).
 *   A daemon that says it is stopping (`stopping`) ends them all with itself: nothing changes.
 * - When a list comes from another daemon (or none runs), the snapshot's sessions become asleep
 *   records with `restored`, unless that conversation is asleep already (a handover's record,
 *   a sleep), runs in a live session of the new daemon (as main knows it, located first, or
 *   named in a session's command line), or is excluded from the office now.
 * - Kept in its own small file of the app's data folder (`term-restore.json`), apart from the
 *   asleep records; the term-host protocol is untouched (`stopping` is an optional field).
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

/** A live agent session main does not know is located at most this often, this many at once. */
export const LOCATE_EVERY_MS = 5 * 60_000;
export const LOCATE_MAX = 8;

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
    ...(conversation.officeProject !== undefined && {
      officeProject: conversation.officeProject,
    }),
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

/** What a restore checks its sessions against. */
export interface RestoreContext {
  /** The asleep records now (a handover's, a sleep's, earlier restored ones). */
  asleep: Pick<SleptSession, 'id' | 'officeId'>[];
  /** Office conversation ids running in live sessions of the new daemon. */
  running: Iterable<string>;
  /** The command lines of the new daemon's live sessions (a resume names its conversation). */
  commands?: string[][];
  /** Excluded from the office now (its project, its agent turned off): never restored. */
  excluded?: (entry: RestoreEntry) => boolean | null;
}

/**
 * The asleep records to add once `current` (null: none runs) is not the snapshot's daemon: each
 * of its sessions, unless that session or its conversation is asleep already (a handover's
 * record, a sleep), the conversation runs in a live session of the new daemon, or it is
 * excluded from the office now. One record per conversation. None while the daemon is the same.
 */
export function restoredRecords(
  snapshot: RestoreSnapshot | null,
  current: DaemonMark | null,
  context: RestoreContext,
  now: number,
): SleptSession[] {
  if (!snapshot || sameDaemon(snapshot.daemon, current)) return [];
  const taken = new Set([...context.asleep.map((r) => r.officeId), ...context.running]);
  const ids = new Set(context.asleep.map((r) => r.id));
  const commands = context.commands ?? [];
  const out: SleptSession[] = [];
  for (const entry of snapshot.sessions) {
    if (ids.has(entry.id) || taken.has(entry.officeId)) continue;
    // Resumed already in the new daemon, though main does not know it yet (`--resume <id>`).
    if (commands.some((argv) => argv.includes(entry.nativeId))) continue;
    if (context.excluded?.(entry) === true) continue;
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
  /**
   * Settings › 터미널's option, with the built-in terminal on
   * (`builtinTerminalRestoreAfterRestart`). null: the settings are not read yet (the app just
   * started): nothing is changed then.
   */
  enabled(): boolean | null;
  /**
   * The office conversations main knows run in each of these live sessions; a session left out
   * is not known now (located later, or its earlier entry kept).
   */
  conversations(sessions: SessionStats[]): Map<string, SleepConversation[]>;
  /**
   * Locates the office conversations in these live sessions (cached lookups): only for agent
   * sessions main does not know, a few at a time (`LOCATE_MAX`), at most every
   * `LOCATE_EVERY_MS`, and once before a restore when the new daemon runs sessions not known.
   */
  locate?(sessions: SessionStats[]): Promise<Map<string, SleepConversation[]>>;
  /** Excluded from the office now (null: not known). */
  excluded?(entry: RestoreEntry): boolean | null;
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
  /** Sessions asked to end (their entries, to put back if the end failed), until seen gone. */
  private ending = new Map<string, RestoreEntry | undefined>();
  /** What `locate` found in live sessions main did not know. */
  private located = new Map<string, SleepConversation[]>();
  private locating = false;
  private lastLocate = Number.NEGATIVE_INFINITY;
  /** The earlier daemon whose restore has located the new daemon's unknown sessions first. */
  private restoreLocated: string | null = null;
  private last: ListResult | null = null;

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

  /** The settings changed: turned off, nothing is kept (whether or not a daemon answers). */
  prefsChanged() {
    if (this.deps.enabled() === false && this.load()) this.save(null);
  }

  /**
   * A list read from the daemon (null: none runs; an error: not known, nothing changes).
   * Answers the asleep records it added (sessions of an earlier daemon that went away).
   */
  observe(list: ListResult | null | Error): SleptSession[] {
    if (list instanceof Error) return [];
    const on = this.deps.enabled();
    // The settings not read yet (the app just started): neither kept nor cleared.
    if (on === null) return [];
    if (!on) {
      // Off: nothing is kept, so turning it on later never brings back old sessions.
      if (this.load()) this.save(null);
      return [];
    }
    // Ending all its sessions with itself: they are not ended one by one, nothing changes.
    if (list?.daemon.stopping) return [];
    this.last = list;
    const snapshot = this.load();
    const current = markOf(list);
    const live = list ? list.sessions.filter((s) => !s.exit) : [];
    const liveIds = new Set(live.map((s) => s.id));
    // Asked to end, now seen gone (ended, forgotten, another daemon): no longer held out.
    for (const id of [...this.ending.keys()]) if (!liveIds.has(id)) this.ending.delete(id);
    for (const id of [...this.located.keys()]) if (!liveIds.has(id)) this.located.delete(id);
    const found = live.length ? this.deps.conversations(live) : new Map();
    const conversations = new Map<string, SleepConversation[]>();
    for (const s of live) {
      const c = found.get(s.id) ?? this.located.get(s.id);
      if (c) conversations.set(s.id, c);
    }
    const excluded = (e: RestoreEntry) => this.deps.excluded?.(e) === true;
    const known = new Map<string, RestoreEntry | null>();
    for (const s of live) {
      if (this.ending.has(s.id)) known.set(s.id, null);
      else if (conversations.has(s.id)) {
        const entry = restoreEntry(s, conversations.get(s.id)!);
        known.set(s.id, entry && !excluded(entry) ? entry : null);
      }
    }
    let added: SleptSession[] = [];
    if (snapshot && snapshot.sessions.length && !sameDaemon(snapshot.daemon, current)) {
      // The new daemon runs sessions main does not know: located once first (one of them may
      // be a conversation of the snapshot, resumed already).
      const key = `${snapshot.daemon.pid}:${snapshot.daemon.startedAt}`;
      const unknown = live.filter((s) => !conversations.has(s.id) && anyAgentCli(s.argv[0] ?? ''));
      if (unknown.length && this.deps.locate && this.restoreLocated !== key) {
        // A look of its own is under way: the next list starts this one.
        if (this.locating) return [];
        this.restoreLocated = key;
        this.locate(unknown, true);
        return [];
      }
      if (this.locating && this.restoreLocated === key) return [];
      const records = restoredRecords(
        snapshot,
        current,
        {
          asleep: this.deps.store.list(),
          running: [...conversations.values()].flatMap((cs) => cs.map((c) => c.id)),
          commands: live.map((s) => s.argv),
          excluded,
        },
        this.now(),
      );
      // Kept for good, or not at all: a record not written is taken back and the snapshot
      // stays, so the next list tries again.
      const kept = records.map((r) => this.deps.store.add(r));
      if (kept.some((ok) => !ok)) {
        for (const r of records) this.deps.store.remove(r.id);
        return [];
      }
      added = records;
    }
    if (list) {
      const next = nextSnapshot(snapshot, list, known);
      this.save({ ...next, sessions: next.sessions.filter((e) => !excluded(e)) });
      this.locateUnknown(live, conversations, next);
    } else this.save(null);
    return added;
  }

  /** Now and then, the live agent sessions neither known nor kept are located (bounded). */
  private locateUnknown(
    live: SessionStats[],
    conversations: Map<string, SleepConversation[]>,
    snapshot: RestoreSnapshot,
  ) {
    if (!this.deps.locate || this.locating) return;
    if (this.now() - this.lastLocate < LOCATE_EVERY_MS) return;
    const kept = new Set(snapshot.sessions.map((e) => e.id));
    const unknown = live.filter(
      (s) =>
        !conversations.has(s.id) &&
        !kept.has(s.id) &&
        !this.ending.has(s.id) &&
        anyAgentCli(s.argv[0] ?? ''),
    );
    if (!unknown.length) return;
    this.lastLocate = this.now();
    this.locate(unknown, false);
  }

  private locate(sessions: SessionStats[], forRestore: boolean) {
    const some = sessions.slice(0, LOCATE_MAX);
    this.locating = true;
    void this.deps.locate!(some)
      .then((found) => {
        // Every one asked is known now: what was found, or nothing (a shell, no conversation).
        for (const s of some) this.located.set(s.id, found.get(s.id) ?? []);
      })
      .catch(() => undefined)
      .finally(() => {
        this.locating = false;
        // The restore waited for it: done now, from the latest list.
        if (forRestore) {
          try {
            this.observe(this.last);
          } catch {
            /* the next list tries again */
          }
        }
      });
  }

  /** The person ended it (or the app did, to sleep or hand it over): never restored. */
  forget(session: string) {
    const snapshot = this.load();
    const entry = snapshot?.sessions.find((e) => e.id === session);
    this.ending.set(session, entry);
    if (!snapshot || !entry) return;
    this.save({ ...snapshot, sessions: snapshot.sessions.filter((e) => e.id !== session) });
  }

  /** Its end failed: it runs on, listed in the snapshot as before. */
  keep(session: string) {
    const entry = this.ending.get(session);
    this.ending.delete(session);
    const snapshot = this.load();
    if (!entry || !snapshot || snapshot.sessions.some((e) => e.id === session)) return;
    this.save({ ...snapshot, sessions: [...snapshot.sessions, entry] });
  }
}
