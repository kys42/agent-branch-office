import { projectHidden } from '../shared/project-visibility';
import { useEffect, useRef, useState } from 'react';
import { Crown, X } from 'lucide-react';
import { RankingEntry } from './RankingEntry';
import { api } from '../lib/api';
import { demoSessionUsage } from '../lib/demo';
import { useI18n } from '../lib/i18n';
import { isPageHidden, onPageVisibility } from '../lib/visibility';
import { intlLocale } from '../shared/i18n';
import { PROVIDERS, type Snapshot } from '../shared/types';
import { USAGE_PERIODS, type SessionUsageById, type UsagePeriod } from '../shared/usage-period';

export function UsageRanking({
  snapshot,
  demo,
  onSelect,
  onClose,
}: {
  snapshot: Snapshot;
  demo: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const u = t.usage.ranking;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 860px)').matches)
      panel.current?.scrollIntoView({ block: 'start' });
  }, []);
  const [period, setPeriod] = useState<UsagePeriod>('today');
  const [provider, setProvider] = useState('all');
  const [metric, setMetric] = useState<'tokens' | 'cost'>('tokens');
  const [expanded, setExpanded] = useState(false);
  const [inspected, inspect] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [reading, setReading] = useState<{
    period: UsagePeriod;
    counts: SessionUsageById | null;
  }>();
  const demoOpened = demo ? snapshot.lastSync : null;
  useEffect(() => {
    let alive = true,
      busy = false;
    const read = async () => {
      if (isPageHidden() || busy) return;
      busy = true;
      try {
        const counts = demo
          ? demoSessionUsage(period, demoOpened ?? Date.now())
          : await api.sessionUsage(period);
        if (alive) setReading({ period, counts });
      } catch {
        if (alive) setReading({ period, counts: null });
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = window.setInterval(read, 60_000);
    const stop = onPageVisibility(read);
    return () => {
      alive = false;
      window.clearInterval(timer);
      stop();
    };
  }, [period, demo, demoOpened, retry]);

  const counts = reading?.period === period ? reading.counts : undefined;
  const prefs = snapshot.preferences;
  const visibleSessions = snapshot.sessions.filter(
    (s) => !s.remote && prefs.enabledProviders.includes(s.provider) && !projectHidden(s, prefs),
  );
  const matching = visibleSessions.flatMap((s) => {
    const usage = counts?.[s.id];
    return usage && usage.total > 0 && (provider === 'all' || provider === s.provider)
      ? [{ s, usage }]
      : [];
  });
  const byCost = metric === 'cost';
  const unpriced = matching.reduce((sum, row) => sum + row.usage.unpriced, 0);
  const rows = matching
    .flatMap((row) => {
      const value = byCost ? row.usage.usd : row.usage.total;
      return value == null ? [] : [{ ...row, value }];
    })
    .sort((a, b) => b.value - a.value || a.s.id.localeCompare(b.s.id));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const currency = new Intl.NumberFormat(intlLocale(), {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  const money = (usd: number) =>
    usd > 0 && usd < 0.0001 ? '<' + currency.format(0.0001) : currency.format(usd);
  const number = new Intl.NumberFormat(intlLocale());
  const compact = new Intl.NumberFormat(intlLocale(), {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  const percent = new Intl.NumberFormat(intlLocale(), {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const entries = (expanded ? rows : rows.slice(0, 5)).map(({ s, usage, value }, i) => (
    <RankingEntry
      key={s.id}
      session={s}
      usage={usage}
      rank={i + 1}
      share={total ? percent.format(value / total) : '—'}
      amount={byCost ? money(value) : u.total(compact.format(value))}
      cost={usage.usd != null ? money(usage.usd) : undefined}
      partial={byCost && usage.unpriced > 0}
      format={number}
      visibleSessions={visibleSessions}
      active={inspected === s.id}
      inspect={inspect}
      onSelect={onSelect}
    />
  ));
  const title = period === 'today' ? u.setting : u.title;
  return (
    <aside
      id="office-ranking-panel"
      className="inspector quota-card usage-ranking"
      ref={panel}
      aria-label={title}
      tabIndex={-1}
    >
      <div className="ranking-heading">
        <h2>
          <Crown size={16} aria-hidden="true" />
          {title}
        </h2>
        <button className="icon-btn" type="button" aria-label={u.close} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="ranking-filters">
        <div className="ranking-metrics" role="group" aria-label={u.metric}>
          {(['tokens', 'cost'] as const).map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={m === metric}
              onClick={() => {
                setMetric(m);
                inspect(null);
                setExpanded(false);
              }}
            >
              {u[m]}
            </button>
          ))}
        </div>
        <select
          aria-label={u.period}
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value as UsagePeriod);
            inspect(null);
            setExpanded(false);
          }}
        >
          {USAGE_PERIODS.map((p) => (
            <option key={p} value={p}>
              {u.periods[p]}
            </option>
          ))}
        </select>
        <select
          aria-label={u.provider}
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            inspect(null);
            setExpanded(false);
          }}
        >
          <option value="all">{u.all}</option>
          {prefs.enabledProviders.map((p) => (
            <option key={p} value={p}>
              {PROVIDERS[p].name}
            </option>
          ))}
        </select>
      </div>
      <p>
        {demo && <strong>{u.demo} · </strong>}
        {byCost ? u.costBasis : u.basis}
      </p>
      {byCost && unpriced > 0 && (
        <p className="ranking-unpriced">{u.unpriced(number.format(unpriced))}</p>
      )}
      {counts === undefined ? (
        <p role="status">{u.loading}</p>
      ) : counts === null ? (
        <p role="alert">
          {u.error} <button onClick={() => setRetry((n) => n + 1)}>{u.retry}</button>
        </p>
      ) : !rows.length ? (
        <p>{byCost && matching.length ? u.noPrice : u.empty}</p>
      ) : (
        <>
          <p className="ranking-total">
            {byCost ? u.costSum : u.sum}{' '}
            <b>{byCost ? money(total) : u.total(number.format(total))}</b>
          </p>
          <ol className="ranking-podium" role="list">
            {entries.slice(0, 3)}
          </ol>
          {entries.length > 3 && (
            <ol className="ranking-field" role="list" start={4}>
              {entries.slice(3)}
            </ol>
          )}
          {rows.length > 5 && (
            <button
              className="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? u.less : u.more(rows.length)}
            </button>
          )}
        </>
      )}
    </aside>
  );
}
