import type { SessionCost, UsageEntry } from '../src/shared/types.js';
export const RATE_VERSION = '2026-12-07.standard-base.v2';
// USD / million tokens: input, output, cache read, short write, long write.
// Anthropic writes are 5m / 1h; OpenAI writes are 30m / 12h.
// Official sources and the exclusions of this base-rate equivalent are documented.
const rates: Record<string, number[]> = {
  'gpt-6.2-astra': [8, 40, 0.4, 10, 20],
  'gpt-6.2-sol': [2, 10, 0.1, 2.5, 5],
  'gpt-6.1-sol': [2, 10, 0.1, 2.5, 5],
  'gpt-6.1-terra': [1, 5, 0.05, 1.25, 2.5],
  'gpt-6-sol': [2, 10, 0.2, 2.5, 5],
  'gpt-6-astra': [10, 50, 1, 12.5, 25],
  'gpt-6-luna': [0.1, 0.5, 0.01, 0.125, 0.25],
  'gpt-5.3-codex': [1.75, 14, 0.175, 0, 0],
  'gpt-5.6-sol': [5, 30, 0.5, 6.25, 12.5],
  'claude-opus-5-5': [4, 20, 0.2, 5, 8],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5, 4],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125, 0.2],
  'claude-fable-5-2': [8, 40, 0.2, 10, 16],
  'claude-mythos-5-2': [8, 40, 0.2, 10, 16],
  'claude-fable-5-1': [10, 50, 0.25, 12.5, 20],
  'claude-mythos-5-1': [10, 50, 0.25, 12.5, 20],
  'claude-fable-5': [10, 50, 1, 12.5, 20],
  'claude-mythos-5': [10, 50, 1, 12.5, 20],
  'claude-opus-5': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-8': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-7': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-6': [5, 25, 0.5, 6.25, 10],
  'claude-opus-4-5': [5, 25, 0.5, 6.25, 10],
  'claude-sonnet-5': [2, 10, 0.2, 2.5, 4],
  'claude-sonnet-4-6': [3, 15, 0.3, 3.75, 6],
  'claude-sonnet-4-5': [3, 15, 0.3, 3.75, 6],
  'claude-haiku-4-5': [1, 5, 0.1, 1.25, 2],
};
export function entryCost(entry: UsageEntry): number | null {
  const key = (entry.model ?? '').replace(/^.*\//, '').replace(/-\d{8}$/, '');
  if (!Object.hasOwn(rates, key)) return null;
  const promptTokens = entry.input + entry.cached + entry.cacheWrite + entry.cacheWriteHour;
  const rate =
    key === 'claude-haiku-5-5' && promptTokens > 100_000 ? [0.5, 2.5, 0.05, 0.625, 1] : rates[key];
  return (
    [entry.input, entry.output, entry.cached, entry.cacheWrite, entry.cacheWriteHour].reduce(
      (sum, n, i) => sum + n * rate[i],
      0,
    ) / 1e6
  );
}
export const entryTokens = (e: UsageEntry) =>
  e.input + e.output + e.cached + e.cacheWrite + e.cacheWriteHour;

export function summarizeCost(entries: Iterable<UsageEntry>): SessionCost {
  let usd = 0,
    priced = 0,
    unpriced = 0,
    tokens = 0,
    since: number | null = null;
  for (const e of entries) {
    const count = entryTokens(e);
    if (count === 0) continue;
    since = since === null ? e.at : Math.min(since, e.at);
    const amount = entryCost(e);
    if (amount === null) unpriced++;
    else {
      usd += amount;
      priced++;
    }
    tokens += count;
  }
  return {
    usd: priced ? usd : null,
    priced,
    unpriced,
    tokens,
    since,
    rateVersion: RATE_VERSION,
  };
}
