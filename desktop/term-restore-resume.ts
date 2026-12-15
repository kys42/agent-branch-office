import type { Preferences } from '../src/shared/types.js';
import { restoreResumeMode } from '../src/shared/term-list.js';
import { LaunchAttentionError, LaunchWithdrawnError } from './launch/attention.js';
import type { DaemonMark } from './term-restore.js';
import { SleepError, type SleepFile, type SleptSession } from './term-sleep.js';

/**
 * Resuming the sessions open before a restart all at once (#528, TERM-HOST.md). When the
 * restore (#494, desktop/term-restore.ts) lists sessions of a daemon that went away as asleep
 * (`SleptSession.restored`), the person is asked once whether to resume them all (Settings ›
 * 터미널 › 재시작 뒤 이어 열기: ask, always, never). Yes wakes each of them one after another
 * through the usual wake (`TermSleeper.wake` → `resumeAsleep`: same folder, queue and duplicate
 * checks, its own permission flag), unattended (nothing asked, no window, no focus taken); one
 * that fails or needs the person does not stop the others, and the result is said once at the
 * end, with counts only (the rows say why).
 *
 * - A batch is the restored records of one earlier daemon (`batchKey`: pid + start time). A
 *   batch asked about (or settled by the setting: always, never) is never asked about again,
 *   after a relaunch either: its key is kept in a small file of the app's data folder
 *   (`term-restore-asked.json`). The first run with it (no file yet) settles the batches restored
 *   before it started, and a batch restored more than `OFFER_MAX_AGE_MS` ago is never offered.
 * - Nothing is asked or started while the settings are not known yet, the built-in terminal or
 *   its restore is off, or screen content is hidden (privacy): the batch waits, unasked. Before
 *   each wake the settings are looked at again (see `RestoreOffer.check`).
 */

/** A batch's name: the earlier daemon its sessions were open in. */
export const batchKey = (daemon: DaemonMark) => `${daemon.pid}:${daemon.startedAt}`;

/**
 * About this many asked batches are remembered: the oldest go first, except a batch whose
 * records are still listed (it would be asked about again).
 */
export const ASKED_MAX = 20;

/** Between two wakes of a batch (the launch queue is one at a time anyway). */
export const RESUME_GAP_MS = 1_000;

/** A batch larger than this is asked about even when set to always resume. */
export const ALWAYS_ASK_OVER = 8;

/** A batch restored longer ago than this is neither asked about nor resumed by itself. */
export const OFFER_MAX_AGE_MS = 24 * 60 * 60_000;

/** The restored records not asked about yet, and the batches they belong to. */
export interface RestoreBatch {
  keys: string[];
  records: SleptSession[];
}

/** The batch of a restored record (none for a handover's or a sleep's). */
const keyOf = (r: SleptSession) =>
  r.restored && !r.handover ? batchKey(r.restored.daemon) : undefined;

/** The batches with records among these. */
export const batchKeys = (records: readonly SleptSession[]) =>
  new Set(records.flatMap((r) => keyOf(r) ?? []));

/**
 * The restored records whose batch was not asked about yet and was restored within
 * `OFFER_MAX_AGE_MS`, oldest first (one question for all of them, even from two restarts in a
 * row); null: none. A handover's record is never one.
 */
export function pendingBatch(
  records: readonly SleptSession[],
  asked: ReadonlySet<string>,
  now: number,
): RestoreBatch | null {
  const keys: string[] = [];
  const out: SleptSession[] = [];
  for (const r of records) {
    const key = keyOf(r);
    if (!key || asked.has(key) || now - r.at > OFFER_MAX_AGE_MS) continue;
    if (!keys.includes(key)) keys.push(key);
    out.push(r);
  }
  return out.length ? { keys, records: [...out].sort((a, b) => a.at - b.at) } : null;
}

/**
 * What to do about a batch now: `wait` (the settings are not known yet, the feature is off, or
 * screen content is hidden: asked later), `ask`, `resume` (always), or `leave` (never: settled
 * without a question).
 */
export type RestoreStep = 'wait' | 'ask' | 'resume' | 'leave';

export function restoreStep(
  prefs: Partial<
    Pick<
      Preferences,
      | 'builtinTerminal'
      | 'builtinTerminalRestoreAfterRestart'
      | 'builtinTerminalRestoreResume'
      | 'privacy'
    >
  > | null,
): RestoreStep {
  if (!prefs) return 'wait';
  if (prefs.builtinTerminal !== true || prefs.builtinTerminalRestoreAfterRestart === false)
    return 'wait';
  if (prefs.privacy) return 'wait';
  const mode = restoreResumeMode(prefs.builtinTerminalRestoreResume);
  return mode === 'always' ? 'resume' : mode === 'never' ? 'leave' : 'ask';
}

/**
 * Whether the wakes of a batch go on with the settings as they are now: one the person said yes
 * to, unless set to leave them asleep (or waiting); one started without a question (always),
 * only while still set to always.
 */
export const goesOn = (asked: boolean, now: RestoreStep) =>
  asked ? now === 'ask' || now === 'resume' : now === 'resume';

/** The asked batches as kept in their file; missing or broken: none. */
export function parseAsked(text: string | null): string[] {
  if (!text) return [];
  try {
    const x = JSON.parse(text) as unknown;
    return Array.isArray(x) ? x.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The asked batches with these added: past `ASKED_MAX` the oldest go, but never one in `keep`
 * (its records are still listed) nor one just added.
 */
export function withAsked(
  asked: readonly string[],
  keys: readonly string[],
  keep: ReadonlySet<string> = new Set(),
): string[] {
  const all = [...asked.filter((k) => !keys.includes(k)), ...keys];
  let drop = all.length - ASKED_MAX;
  return all.filter((k) => {
    if (drop <= 0 || keep.has(k) || keys.includes(k)) return true;
    drop--;
    return false;
  });
}

/**
 * How a wake that threw counts: someone else woke or closed it (skipped), no longer wanted once
 * its turn came (withdrawn: nothing started), the person's to look at, or failed.
 */
export function wakeOutcome(error: unknown): 'skipped' | 'withdrawn' | 'attention' | 'failed' {
  if (error instanceof SleepError && (error.code === 'waking' || error.code === 'gone'))
    return 'skipped';
  if (error instanceof LaunchWithdrawnError) return 'withdrawn';
  if (error instanceof LaunchAttentionError) return 'attention';
  return 'failed';
}

/** How a batch's wakes went (counts only: no names, folders or reasons). */
export interface ResumeResult {
  /** Started, with their new sessions. */
  woke: string[];
  /** May have started, not seen (`resumeAsleep` answered null): its row is gone. */
  uncertain: number;
  /** Refused or failed: left asleep (its row says why when woken). */
  failed: number;
  /** Would have needed the person (a dialog, a conversation open elsewhere): left asleep. */
  attention: number;
  /** Woken or closed by the person meanwhile: not counted. */
  skipped: number;
  /** Stopped before the end (settings changed, the app quitting). */
  stopped: boolean;
  /** Left asleep by the stop. */
  left: number;
}

export interface ResumeDeps {
  /** Still asleep now (the person may have woken or closed it meanwhile). */
  still(id: string): boolean;
  /** Still allowed now (settings checked again before each wake). */
  allowed(): boolean;
  /**
   * The usual wake: answers the new session, or null when it may have started unseen.
   * `stillWanted` is looked at again right before its session starts (it waits in the launch
   * queue meanwhile); false: nothing starts (`LaunchWithdrawnError`).
   */
  wake(id: string, stillWanted: () => boolean): Promise<string | null>;
  pause(ms: number): Promise<void>;
  gapMs?: number;
}

/** Wakes these records one after another; a failure does not stop the rest. */
export async function resumeBatch(ids: readonly string[], deps: ResumeDeps): Promise<ResumeResult> {
  const result: ResumeResult = {
    woke: [],
    uncertain: 0,
    failed: 0,
    attention: 0,
    skipped: 0,
    stopped: false,
    left: 0,
  };
  let first = true;
  const stop = (from: number) => {
    result.stopped = true;
    result.left = ids.slice(from).filter((x) => deps.still(x)).length;
  };
  for (const [i, id] of ids.entries()) {
    if (!deps.still(id)) {
      result.skipped++;
      continue;
    }
    if (!first) await deps.pause(deps.gapMs ?? RESUME_GAP_MS);
    first = false;
    if (!deps.allowed()) {
      stop(i);
      break;
    }
    // Checked again after the pause: woken or closed by the person meanwhile.
    if (!deps.still(id)) {
      result.skipped++;
      continue;
    }
    try {
      const next = await deps.wake(id, () => deps.allowed() && deps.still(id));
      if (next === null) result.uncertain++;
      else result.woke.push(next);
    } catch (error) {
      const outcome = wakeOutcome(error);
      // Refused while it waited (withdrawn, or refused before starting: the built-in terminal
      // turned off makes its destination unavailable): looked at again now. Its row closed or
      // hidden meanwhile is skipped; settings changed stop the rest too.
      if (outcome === 'skipped' || !deps.still(id)) {
        result.skipped++;
        continue;
      }
      if (outcome === 'withdrawn' || !deps.allowed()) {
        stop(i);
        break;
      }
      result[outcome]++;
    }
  }
  return result;
}

export interface RestoreOfferDeps {
  /** The asleep records now (all of them). */
  records(): SleptSession[];
  /** Not listed now (a restored one excluded from the office): never offered while so. */
  hidden?(record: SleptSession): boolean;
  /** The settings now (`restoreStep` of the latest preferences). */
  step(): RestoreStep;
  /**
   * Asks the person whether to resume this batch: true (모두 이어서 열기), false (나중에), or
   * null when it could not be asked now (asked again later).
   */
  ask(batch: RestoreBatch): Promise<boolean | null>;
  /**
   * The usual wake of one asleep record, unattended, with `stillWanted` checked right before its
   * session starts (its errors as thrown: `wakeOutcome`).
   */
  wake(id: string, stillWanted: () => boolean): Promise<string | null>;
  /** Says how the wakes went (once per batch resumed, not when the app quits). */
  report(result: ResumeResult, batch: RestoreBatch): void;
  /** Where the asked batches are kept (`sleepFile(dataDir, 'term-restore-asked.json')`). */
  file: SleepFile;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
  gapMs?: number;
}

/** The one question per restart, and the wakes after it. */
export class RestoreOffer {
  private asked: string[] | undefined;
  private busy = false;
  private aborted = false;
  private readonly now: () => number;
  /** When this run started: batches restored before it are an earlier version's (see `load`). */
  private readonly since: number;

  constructor(private readonly deps: RestoreOfferDeps) {
    this.now = deps.now ?? Date.now;
    this.since = this.now();
  }

  /**
   * The asked batches. The first run with this (no file yet) settles every batch restored before
   * it started: an update never asks about sessions restored long before.
   */
  private load(all: readonly SleptSession[]): string[] {
    if (this.asked) return this.asked;
    const text = this.deps.file.read();
    if (text !== null) return (this.asked = parseAsked(text));
    const earlier = batchKeys(all.filter((r) => r.at < this.since));
    this.asked = [];
    this.mark([...earlier], all);
    return this.asked;
  }

  /** Settled for good (kept in memory even if the write fails: never asked twice in a run). */
  private mark(keys: string[], all: readonly SleptSession[]) {
    this.asked = withAsked(this.asked ?? [], keys, batchKeys(all));
    try {
      this.deps.file.write(JSON.stringify(this.asked));
    } catch {
      /* asked again only after a relaunch */
    }
  }

  /** The asked batches (tests, diagnostics). */
  current(): string[] {
    return [...this.load(this.deps.records())];
  }

  /** The app quits: the wakes under way stop before the next one (no daemon started then). */
  abort() {
    this.aborted = true;
  }

  /**
   * Looks for a batch not asked about yet and settles it (asks, resumes, or leaves it). Cheap
   * when there is none: call it whenever the asleep records or the settings may have changed.
   * Always resuming still asks about a batch larger than `ALWAYS_ASK_OVER`. Before each wake the
   * settings are looked at again (`goesOn`): a batch the person said yes to stops once set to
   * leave them asleep, one resumed without a question once no longer set to always.
   * Answers how the wakes went, or null when nothing was woken.
   */
  async check(): Promise<ResumeResult | null> {
    if (this.busy || this.aborted) return null;
    const all = this.deps.records();
    // The first run's boundary is set whether or not anything can be asked now: a batch restored
    // while waiting (screen content hidden) stays this run's, not an earlier version's.
    const asked = new Set(this.load(all));
    const step = this.deps.step();
    if (step === 'wait') return null;
    const shown = all.filter((r) => !this.deps.hidden?.(r));
    const batch = pendingBatch(shown, asked, this.now());
    if (!batch) return null;
    this.busy = true;
    try {
      if (step === 'leave') {
        this.mark(batch.keys, all);
        return null;
      }
      const asking = step === 'ask' || batch.records.length > ALWAYS_ASK_OVER;
      if (asking) {
        const yes = await this.deps.ask(batch);
        if (yes === null) return null;
        this.mark(batch.keys, this.deps.records());
        if (!yes) return null;
      } else this.mark(batch.keys, all);
      const result = await resumeBatch(
        batch.records.map((r) => r.id),
        {
          // Still listed: not woken or closed meanwhile, nor hidden since (its project excluded,
          // its agent turned off while it waited).
          still: (id) => this.deps.records().some((r) => r.id === id && !this.deps.hidden?.(r)),
          allowed: () => !this.aborted && goesOn(asking, this.deps.step()),
          wake: (id, wanted) => this.deps.wake(id, wanted),
          pause: this.deps.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
          ...(this.deps.gapMs !== undefined && { gapMs: this.deps.gapMs }),
        },
      );
      if (this.aborted) return result;
      if (
        result.woke.length ||
        result.uncertain ||
        result.failed ||
        result.attention ||
        result.stopped
      )
        this.deps.report(result, batch);
      return result;
    } finally {
      this.busy = false;
    }
  }
}
