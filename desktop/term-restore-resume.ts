import type { Preferences } from '../src/shared/types.js';
import { restoreResumeMode } from '../src/shared/term-list.js';
import type { DaemonMark } from './term-restore.js';
import type { SleepFile, SleptSession } from './term-sleep.js';

/**
 * Resuming the sessions open before a restart all at once (#528, TERM-HOST.md). When the
 * restore (#494, desktop/term-restore.ts) lists sessions of a daemon that went away as asleep
 * (`SleptSession.restored`), the person is asked once whether to resume them all (Settings ›
 * 터미널 › 재시작 뒤 이어 열기: ask, always, never). Yes wakes each of them one after another
 * through the usual wake (`TermSleeper.wake` → `resumeAsleep`: same folder, queue and duplicate
 * checks, its own permission flag), without a window for each; one that fails does not stop the
 * others, and the result is said once at the end.
 *
 * - A batch is the restored records of one earlier daemon (`batchKey`: pid + start time). A
 *   batch asked about (or settled by the setting: always, never) is never asked about again,
 *   after a relaunch either: its key is kept in a small file of the app's data folder
 *   (`term-restore-asked.json`), the last `ASKED_MAX` of them.
 * - Nothing is asked or started while the settings are not known yet, the built-in terminal or
 *   its restore is off, or screen content is hidden (privacy): the batch waits, unasked.
 */

/** A batch's name: the earlier daemon its sessions were open in. */
export const batchKey = (daemon: DaemonMark) => `${daemon.pid}:${daemon.startedAt}`;

/** At most this many asked batches are remembered (the oldest go first). */
export const ASKED_MAX = 20;

/** Between two wakes of a batch (the launch queue is one at a time anyway). */
export const RESUME_GAP_MS = 1_000;

/** The restored records not asked about yet, and the batches they belong to. */
export interface RestoreBatch {
  keys: string[];
  records: SleptSession[];
}

/**
 * The restored records whose batch was not asked about yet, oldest first (one question for all
 * of them, even from two restarts in a row); null: none. A handover's record is never one.
 */
export function pendingBatch(
  records: readonly SleptSession[],
  asked: ReadonlySet<string>,
): RestoreBatch | null {
  const keys: string[] = [];
  const out: SleptSession[] = [];
  for (const r of records) {
    if (!r.restored || r.handover) continue;
    const key = batchKey(r.restored.daemon);
    if (asked.has(key)) continue;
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

/** The asked batches with these added, the last `ASKED_MAX`. */
export function withAsked(asked: readonly string[], keys: readonly string[]): string[] {
  return [...asked.filter((k) => !keys.includes(k)), ...keys].slice(-ASKED_MAX);
}

/** How a batch's wakes went. */
export interface ResumeResult {
  /** Started, with their new sessions. */
  woke: string[];
  /** May have started, not seen (`resumeAsleep` answered null): its row is gone. */
  uncertain: number;
  /** Refused or failed: left asleep, with why. */
  failed: number;
  errors: string[];
  /** Gone meanwhile (woken or closed by the person): not counted. */
  skipped: number;
  /** Stopped before the end (the feature turned off, or screen content hidden). */
  stopped: boolean;
}

export interface ResumeDeps {
  /** Still asleep now (the person may have woken or closed it meanwhile). */
  still(id: string): boolean;
  /** Still allowed now (settings checked again before each wake). */
  allowed(): boolean;
  /** The usual wake: answers the new session, or null when it may have started unseen. */
  wake(id: string): Promise<string | null>;
  pause(ms: number): Promise<void>;
  gapMs?: number;
}

/** Wakes these records one after another; a failure does not stop the rest. */
export async function resumeBatch(ids: readonly string[], deps: ResumeDeps): Promise<ResumeResult> {
  const result: ResumeResult = {
    woke: [],
    uncertain: 0,
    failed: 0,
    errors: [],
    skipped: 0,
    stopped: false,
  };
  let first = true;
  for (const id of ids) {
    if (!deps.still(id)) {
      result.skipped++;
      continue;
    }
    if (!first) await deps.pause(deps.gapMs ?? RESUME_GAP_MS);
    first = false;
    if (!deps.allowed()) {
      result.stopped = true;
      break;
    }
    // Checked again after the pause: woken or closed by the person meanwhile.
    if (!deps.still(id)) {
      result.skipped++;
      continue;
    }
    try {
      const next = await deps.wake(id);
      if (next === null) result.uncertain++;
      else result.woke.push(next);
    } catch (error) {
      result.failed++;
      result.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return result;
}

export interface RestoreOfferDeps {
  /** The asleep records as the lists show them (restored ones excluded from the office left out). */
  records(): SleptSession[];
  /** The settings now (`restoreStep` of the latest preferences). */
  step(): RestoreStep;
  /**
   * Asks the person whether to resume this batch: true (모두 이어서 열기), false (나중에), or
   * null when it could not be asked now (asked again later).
   */
  ask(batch: RestoreBatch): Promise<boolean | null>;
  /** The usual wake of one asleep record. */
  wake(id: string): Promise<string | null>;
  /** Says how the wakes went (once per batch resumed). */
  report(result: ResumeResult, batch: RestoreBatch): void;
  /** Where the asked batches are kept (`sleepFile(dataDir, 'term-restore-asked.json')`). */
  file: SleepFile;
  pause?: (ms: number) => Promise<void>;
  gapMs?: number;
}

/** The one question per restart, and the wakes after it. */
export class RestoreOffer {
  private asked: string[] | undefined;
  private busy = false;

  constructor(private readonly deps: RestoreOfferDeps) {}

  private load(): string[] {
    this.asked ??= parseAsked(this.deps.file.read());
    return this.asked;
  }

  /** Settled for good (kept in memory even if the write fails: never asked twice in a run). */
  private mark(keys: string[]) {
    this.asked = withAsked(this.load(), keys);
    try {
      this.deps.file.write(JSON.stringify(this.asked));
    } catch {
      /* asked again only after a relaunch */
    }
  }

  /** The asked batches (tests, diagnostics). */
  current(): string[] {
    return [...this.load()];
  }

  /**
   * Looks for a batch not asked about yet and settles it (asks, resumes, or leaves it). Cheap
   * when there is none: call it whenever the asleep records or the settings may have changed.
   * Answers how the wakes went, or null when nothing was woken.
   */
  async check(): Promise<ResumeResult | null> {
    if (this.busy) return null;
    const step = this.deps.step();
    if (step === 'wait') return null;
    const batch = pendingBatch(this.deps.records(), new Set(this.load()));
    if (!batch) return null;
    this.busy = true;
    try {
      if (step === 'leave') {
        this.mark(batch.keys);
        return null;
      }
      if (step === 'ask') {
        const yes = await this.deps.ask(batch);
        if (yes === null) return null;
        this.mark(batch.keys);
        if (!yes) return null;
      } else this.mark(batch.keys);
      const result = await resumeBatch(
        batch.records.map((r) => r.id),
        {
          still: (id) => this.deps.records().some((r) => r.id === id),
          allowed: () => this.deps.step() !== 'wait',
          wake: (id) => this.deps.wake(id),
          pause: this.deps.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
          ...(this.deps.gapMs !== undefined && { gapMs: this.deps.gapMs }),
        },
      );
      if (result.woke.length || result.uncertain || result.failed) this.deps.report(result, batch);
      return result;
    } finally {
      this.busy = false;
    }
  }
}
