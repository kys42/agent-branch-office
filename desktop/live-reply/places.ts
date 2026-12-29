import type { Provider } from '../../src/shared/types.js';

/** Where something is written: a folder, and its conversation when known. */
export interface Place {
  provider: Provider;
  cwd: string;
  nativeId?: string;
}

/** Not answered for this long: treated as not to be read (still asked again). */
export const PENDING_MS = 5_000;
/** An answer is asked for again after this long, and forgotten when unused for `UNUSED_MS`. */
const FRESH_MS = 1_400;
const UNUSED_MS = 10_000;
const ASK_MAX = 200;

interface Entry {
  place: Place;
  /** Null until first answered. */
  projects: string[] | null;
  since: number;
  askedAt: number;
  usedAt: number;
}

/**
 * The collector's projects of the places replies come from (`OfficeService.projectsAt`): asked in
 * the background, answered here at once from what is known.
 */
export class LivePlaces {
  private readonly entries = new Map<string, Entry>();
  private asking = false;
  constructor(
    private readonly ask: (places: Place[]) => Promise<string[][]>,
    /** An answer came or changed. */
    private readonly changed: () => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Null: not known yet; false: it could not be told in time. */
  of({ provider, cwd, nativeId }: Place): string[] | null | false {
    const key = JSON.stringify([provider, cwd, nativeId]);
    const now = this.now();
    let entry = this.entries.get(key);
    // Not looked at for a while: what was true then is asked again before it counts.
    if (!entry || now - entry.usedAt > UNUSED_MS) {
      const place = { provider, cwd, ...(nativeId && { nativeId }) };
      entry = { place, projects: null, since: now, askedAt: -Infinity, usedAt: now };
      this.entries.set(key, entry);
    }
    entry.usedAt = now;
    if (now - entry.askedAt > FRESH_MS) void this.look();
    return entry.projects ?? (now - entry.since > PENDING_MS ? false : null);
  }

  private async look() {
    if (this.asking) return;
    this.asking = true;
    // Each at most once a round: slow answers never keep it going.
    const done = new Set<Entry>();
    try {
      // Every place asked about in this turn goes in one question.
      await Promise.resolve();
      for (;;) {
        const now = this.now();
        for (const [key, e] of this.entries)
          if (now - e.usedAt > UNUSED_MS) this.entries.delete(key);
        const due = [...this.entries.values()]
          .filter((e) => !done.has(e) && now - e.askedAt > FRESH_MS)
          .slice(0, ASK_MAX);
        if (!due.length) break;
        for (const e of due) {
          done.add(e);
          e.askedAt = now;
        }
        const answers = await this.ask(due.map((e) => e.place));
        let told = false;
        due.forEach((e, i) => {
          e.askedAt = this.now();
          if (JSON.stringify(e.projects) === JSON.stringify(answers[i])) return;
          e.projects = answers[i];
          told = true;
        });
        if (told) this.changed();
      }
    } catch {
      // The collector is away: what is known stays, the rest is asked again.
    } finally {
      this.asking = false;
    }
  }
}
