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

/**
 * Locating the conversation of a live agent session (`TermRestorerDeps.locate`): at most
 * `LOCATE_MAX` sessions a pass, a pass at most every `LOCATE_PASS_MS`. A session found nothing in
 * is tried again after `LOCATE_EVERY_MS`, then twice as long each time, `LOCATE_MISS_MAX` times
 * at most (a conversation the office has not collected yet shows up later); one found in is
 * looked at again every `LOCATE_RECHECK_MS` (its agent may have switched conversations).
 */
export const LOCATE_MAX = 8;
export const LOCATE_PASS_MS = 60_000;
export const LOCATE_EVERY_MS = 5 * 60_000;
export const LOCATE_RECHECK_MS = 10 * 60_000;
export const LOCATE_MISS_MAX = 5;

/**
 * What the looks found in a session: the last success (its conversations and when, kept through
 * later misses), and the last attempt with the misses in a row since.
 */
export interface LocateState {
  /** The last look, found or not. */
  at: number;
  /** What the last successful look found (null: none ever). */
  found: SleepConversation[] | null;
  /** When that successful look was. */
  foundAt: number;
  /** Looks in a row that found nothing (since the last success). */
  misses: number;
}

/** Whether a session is due to be located (again). */
export function locateDue(state: LocateState | undefined, now: number): boolean {
  if (!state) return true;
  if (state.misses >= LOCATE_MISS_MAX) return false;
  if (state.misses === 0) return now - state.at >= LOCATE_RECHECK_MS;
  return now - state.at >= LOCATE_EVERY_MS * 2 ** (state.misses - 1);
}

/** The state after a look: `found` undefined is a miss (the last success is kept). */
export function locateResult(
  before: LocateState | undefined,
  found: SleepConversation[] | undefined,
  now: number,
): LocateState {
  return found
    ? { at: now, found, foundAt: now, misses: 0 }
    : {
        at: now,
        found: before?.found ?? null,
        foundAt: before?.foundAt ?? 0,
        misses: (before?.misses ?? 0) + 1,
      };
}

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
      ...(conversation.officeProjectScopeId && {
        officeProjectScopeId: conversation.officeProjectScopeId,
      }),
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
  asleep: Pick<SleptSession, 'id' | 'officeId' | 'restored'>[];
  /** Office conversation ids running in live sessions of the new daemon. */
  running: Iterable<string>;
  /** Excluded from the office now (its project, its agent turned off): never restored. */
  excluded?: (entry: RestoreEntry) => boolean | null;
  /**
   * Its wake can succeed here (its agent's duplicate check can prove it is not running on this
   * platform, `livenessProvesAbsence`): a row that could never wake is not made.
   */
  wakeable?: (entry: RestoreEntry) => boolean;
}

/**
 * The asleep records to add once `current` (null: none runs) is not the snapshot's daemon: each
 * of its sessions, unless that session or its conversation is asleep already (a handover's
 * record, a sleep), the conversation runs in a live session of the new daemon, it is excluded
 * from the office now, or its wake could not succeed here. An earlier restored record of the
 * same conversation does not hold it back: this one is newer and replaces it (see
 * `replacedRecords`). One record per conversation. None while the daemon is the same.
 */
export function restoredRecords(
  snapshot: RestoreSnapshot | null,
  current: DaemonMark | null,
  context: RestoreContext,
  now: number,
): SleptSession[] {
  if (!snapshot || sameDaemon(snapshot.daemon, current)) return [];
  const taken = new Set([
    ...context.asleep.filter((r) => !r.restored).map((r) => r.officeId),
    ...context.running,
  ]);
  const ids = new Set(context.asleep.map((r) => r.id));
  const out: SleptSession[] = [];
  for (const entry of snapshot.sessions) {
    if (ids.has(entry.id) || taken.has(entry.officeId)) continue;
    if (context.excluded?.(entry) === true) continue;
    if (context.wakeable && !context.wakeable(entry)) continue;
    taken.add(entry.officeId);
    out.push({ ...entry, at: now, restored: { daemon: snapshot.daemon } });
  }
  return out;
}

/** Earlier restored records these newer ones replace (the same conversation). */
export function replacedRecords(
  asleep: Pick<SleptSession, 'id' | 'officeId' | 'restored'>[],
  records: Pick<SleptSession, 'id' | 'officeId'>[],
): string[] {
  const conversations = new Set(records.map((r) => r.officeId));
  const ids = new Set(records.map((r) => r.id));
  return asleep
    .filter((r) => r.restored && conversations.has(r.officeId) && !ids.has(r.id))
    .map((r) => r.id);
}

/**
 * The asleep records a list shows: a restored one whose conversation is excluded from the office
 * now is left out (its wake would be refused); unknown exclusion shows it.
 */
export function shownAsleep<T extends Pick<SleptSession, 'restored'>>(
  records: T[],
  excluded: (r: T) => boolean | null,
): T[] {
  return records.filter((r) => !(r.restored && excluded(r) === true));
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

/** What main knows of a session's conversations, and when it saw that. */
export interface KnownConversations {
  conversations: SleepConversation[];
  /**
   * When it was seen (a list found it, a launch started it; epoch ms). Its agent may have
   * switched conversations since (`/resume`, `/new`): a newer look (`locate`) replaces it, and
   * one older than `LOCATE_RECHECK_MS` is looked at again.
   */
  at: number;
}

export interface TermRestorerDeps {
  /**
   * Settings › 터미널's option, with the built-in terminal on
   * (`builtinTerminalRestoreAfterRestart`). null: the settings are not read yet (the app just
   * started): nothing is changed then.
   */
  enabled(): boolean | null;
  /**
   * The office conversations main knows run in each of these live sessions (a list found them,
   * a launch started them), with when; a session left out is not known now.
   */
  conversations(sessions: SessionStats[]): Map<string, KnownConversations>;
  /**
   * Locates the office conversations in these live sessions (cached lookups); a session left
   * out of the answer had none found. Bounded: see `LOCATE_MAX` and the intervals above.
   */
  locate?(sessions: SessionStats[]): Promise<Map<string, SleepConversation[]>>;
  /** Excluded from the office now (null: not known). */
  excluded?(entry: RestoreEntry): boolean | null;
  /** Its wake can succeed on this platform (see `RestoreContext.wakeable`). */
  wakeable?(entry: RestoreEntry): boolean;
  /** The asleep records (where restored ones go). */
  store: SleepStore;
  /** Where the snapshot is kept (`sleepFile(dataDir, 'term-restore.json')`). */
  file: SleepFile;
  now?: () => number;
}

/** The snapshot kept up to date from the lists the app reads, and turned into asleep rows. */
export class TermRestorer {
  private snapshot: RestoreSnapshot | null | undefined;
  /** The text last written for sure ('' : nothing kept), so a failed write is tried again. */
  private written: string | undefined;
  private readonly now: () => number;
  /** Sessions asked to end (their entries, to put back if the end failed), until seen gone. */
  private ending = new Map<string, RestoreEntry | undefined>();
  /** What the looks (`locate`) found in live sessions. */
  private located = new Map<string, LocateState>();
  private locating = false;
  private lastPass = Number.NEGATIVE_INFINITY;
  /** The earlier daemon whose restore has located the new daemon's unknown sessions first. */
  /** The latest list observed (undefined: none yet). */
  private last: ListResult | null | undefined = undefined;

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
    this.load();
    this.snapshot = next;
    // Written only when it differs from what was last written for sure (a failed write, a clear
    // included, is tried again by the next save).
    const text = next && next.sessions.length ? JSON.stringify(next) : '';
    if (text === this.written) return;
    try {
      this.deps.file.write(text || 'null');
      this.written = text;
    } catch {
      /* kept in memory: the next save tries again */
    }
  }

  /** The snapshot now (tests, diagnostics). */
  current(): RestoreSnapshot | null {
    return this.load();
  }

  /**
   * Main learned more about the latest list's sessions (a list it built found their
   * conversations): looked at again with it. A newer list, if any, is the one used.
   */
  refresh() {
    if (this.last === undefined) return;
    try {
      this.observe(this.last);
    } catch {
      /* the next list tries again */
    }
  }

  /** The settings changed: turned off, nothing is kept (whether or not a daemon answers). */
  prefsChanged() {
    if (this.deps.enabled() === false) this.save(null);
  }

  /** What is known of each live session: main's own knowledge, or a newer look. */
  private known(live: SessionStats[]) {
    const main = live.length
      ? this.deps.conversations(live)
      : new Map<string, KnownConversations>();
    const out = new Map<string, SleepConversation[]>();
    /** Seen recently by main itself: no look of the restore's own needed. */
    const fresh = new Set<string>();
    const now = this.now();
    for (const s of live) {
      const own = main.get(s.id);
      const looked = this.located.get(s.id);
      // The newer evidence wins: what main saw, or what a look found since.
      if (looked?.found && (!own || looked.foundAt > own.at)) out.set(s.id, looked.found);
      else if (own) out.set(s.id, own.conversations);
      if (own && now - own.at < LOCATE_RECHECK_MS) fresh.add(s.id);
    }
    return { conversations: out, fresh };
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
      this.save(null);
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
    const { conversations, fresh } = this.known(live);
    const excluded = (e: RestoreEntry) => this.deps.excluded?.(e) === true;
    const known = new Map<string, RestoreEntry | null>();
    for (const s of live) {
      if (this.ending.has(s.id)) known.set(s.id, null);
      else if (conversations.has(s.id)) {
        const entry = restoreEntry(s, conversations.get(s.id)!);
        known.set(s.id, entry && !excluded(entry) ? entry : null);
      }
    }
    const agents = live.filter((s) => anyAgentCli(s.argv[0] ?? '') && !this.ending.has(s.id));
    const running = new Set([...conversations.values()].flatMap((cs) => cs.map((c) => c.id)));
    // A restored conversation seen running again in a live session: its older record (another
    // folder, another permission flag maybe) is retired, never woken over it.
    for (const r of this.deps.store.list())
      if (r.restored && running.has(r.officeId) && !liveIds.has(r.id)) this.deps.store.remove(r.id);
    let added: SleptSession[] = [];
    if (snapshot && snapshot.sessions.length && !sameDaemon(snapshot.daemon, current)) {
      // Every agent session of the new daemon main does not know is located first, a batch at a
      // time, and any that appears meanwhile too (one may run a conversation of the snapshot,
      // resumed already). Each is looked at once (`located` keeps misses too).
      const unknown = agents.filter((s) => !conversations.has(s.id) && !this.located.has(s.id));
      if (this.locating) return [];
      if (unknown.length && this.deps.locate) {
        this.locate(unknown.slice(0, RESTORE_MAX));
        return [];
      }
      const asleep = this.deps.store.list();
      const records = restoredRecords(
        snapshot,
        current,
        {
          asleep,
          running,
          excluded,
          ...(this.deps.wakeable && { wakeable: this.deps.wakeable }),
        },
        this.now(),
      );
      // Kept for good (one write), or not at all: the snapshot then stays for the next list.
      if (records.length && !this.deps.store.addAll(records, replacedRecords(asleep, records)))
        return [];
      added = records;
    }
    if (list) {
      const next = nextSnapshot(snapshot, list, known);
      this.save({ ...next, sessions: next.sessions.filter((e) => !excluded(e)) });
      this.locateDue(agents.filter((s) => !fresh.has(s.id)));
    } else this.save(null);
    return added;
  }

  /** A pass now and then: the agent sessions due to be located (again), the oldest first. */
  private locateDue(candidates: SessionStats[]) {
    if (!this.deps.locate || this.locating) return;
    if (this.now() - this.lastPass < LOCATE_PASS_MS) return;
    const now = this.now();
    const due = candidates
      .filter((s) => locateDue(this.located.get(s.id), now))
      .sort(
        (a, b) =>
          (this.located.get(a.id)?.at ?? Number.NEGATIVE_INFINITY) -
          (this.located.get(b.id)?.at ?? Number.NEGATIVE_INFINITY),
      );
    if (!due.length) return;
    this.lastPass = now;
    this.locate(due.slice(0, LOCATE_MAX));
  }

  /**
   * Locates these sessions, `LOCATE_MAX` at a time, one batch after another; then looks at the
   * latest list again, so what was found reaches the snapshot (or the restore waiting for it).
   */
  private locate(sessions: SessionStats[]) {
    this.locating = true;
    void (async () => {
      for (let i = 0; i < sessions.length; i += LOCATE_MAX) {
        const batch = sessions.slice(i, i + LOCATE_MAX);
        // A failed look is a miss for each (tried again later, never in a loop).
        const found = await this.deps.locate!(batch).catch(() => new Map());
        const now = this.now();
        for (const s of batch)
          this.located.set(s.id, locateResult(this.located.get(s.id), found.get(s.id), now));
      }
    })().finally(() => {
      this.locating = false;
      // Only sessions the latest list still has count (`observe` forgets the others).
      this.refresh();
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
