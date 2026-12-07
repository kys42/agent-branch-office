export const USAGE_PERIODS = ['today', '5h', '7d'] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];

/** Disjoint ledger buckets. Input excludes cache reads and writes. */
export interface SessionTokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  /** Estimated USD for priced requests in this period; null when none have a known rate. */
  usd: number | null;
  unpriced: number;
}
export type SessionUsageById = Record<string, SessionTokenUsage>;

/** The local calendar day follows the office computer, including daylight-saving changes. */
export function usageSince(period: UsagePeriod, now: number): number {
  if (period === 'today') return new Date(now).setHours(0, 0, 0, 0);
  return now - (period === '5h' ? 5 : 7 * 24) * 3600_000;
}
