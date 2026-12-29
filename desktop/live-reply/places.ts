import type { LiveLocation, LivePlace } from '../../src/shared/live-reply.js';
import type { Source } from '../live-replies.js';

/** An answer is asked for again after this long, and forgotten when unused for `UNUSED_MS`. */
const FRESH_MS = 1_400;
const UNUSED_MS = 10_000;
const ASK_MAX = 200;

interface Entry {
  place: LivePlace;
  /** Null until first answered. */
  location: LiveLocation | null;
  askedAt: number;
  usedAt: number;
}

/**
 * Whether a session may tell what it writes: only while every location known for it is resolved
 * and open. Those are the folder it was launched in, where its conversations work by the
 * collector (and the folder of their last record), and the folder it reported itself, until the
 * record of the conversation it is in now goes on after that report. Anything not resolved yet counts as closed, and so
 * does a conversation whose record is in a folder no longer read.
 */
export function mayTell(
  { provider, launch, nativeIds = [], reported, record }: Source,
  locate: (place: LivePlace) => LiveLocation | null,
  open: (project: string) => boolean,
  /** Whether the file of a conversation is in a folder read now. */
  read: (record: string) => boolean = () => true,
): boolean {
  const conversations = nativeIds.map((nativeId) => locate({ provider, nativeId }));
  const now = conversations[0]?.at;
  const outdated = !!reported && !!now && now > reported.at;
  const folders = [
    launch,
    ...(reported && !outdated ? [reported.cwd] : []),
    ...conversations.flatMap((c) => c?.cwd ?? []),
  ].map((cwd) => (cwd ? locate({ provider, cwd }) : null));
  const records = [...(record ? [record] : []), ...conversations.flatMap((c) => c?.records ?? [])];
  if (!records.every(read)) return false;
  return [...conversations, ...folders].every((l) => l !== null && l.projects.every(open));
}

/**
 * The collector's projects of the places replies come from (`OfficeService.locationAt`): asked in
 * the background, answered here at once from what is known.
 */
export class LivePlaces {
  private readonly entries = new Map<string, Entry>();
  private asking = false;
  constructor(
    private readonly ask: (places: LivePlace[]) => Promise<LiveLocation[]>,
    /** An answer came or changed. */
    private readonly changed: () => void,
    private readonly now: () => number = Date.now,
    /**
     * Whether the collector is there. While it is not, nothing is asked (a question would start it
     * again, past its own limit on that) and nothing known before counts.
     */
    private readonly available: () => boolean = () => true,
  ) {}

  /** Null: not known yet. */
  readonly of = ({ provider, cwd, nativeId }: LivePlace): LiveLocation | null => {
    if (!this.available()) {
      this.entries.clear();
      return null;
    }
    const key = JSON.stringify([provider, cwd, nativeId]);
    const now = this.now();
    let entry = this.entries.get(key);
    // Not looked at for a while: what was true then is asked again before it counts.
    if (!entry || now - entry.usedAt > UNUSED_MS) {
      const place = { provider, ...(cwd && { cwd }), ...(nativeId && { nativeId }) };
      entry = { place, location: null, askedAt: -Infinity, usedAt: now };
      this.entries.set(key, entry);
    }
    entry.usedAt = now;
    if (now - entry.askedAt > FRESH_MS) void this.look();
    return entry.location;
  };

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
        if (!due.length || !this.available()) break;
        for (const e of due) {
          done.add(e);
          e.askedAt = now;
        }
        const answers = await this.ask(due.map((e) => e.place));
        let told = false;
        due.forEach((e, i) => {
          e.askedAt = this.now();
          if (JSON.stringify(e.location) === JSON.stringify(answers[i])) return;
          e.location = answers[i];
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
