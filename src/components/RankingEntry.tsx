import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Crown, Folder, GitFork } from 'lucide-react';
import { Sprite } from './Sprite';
import { useI18n } from '../lib/i18n';
import { nativeProjectKey, parentSession } from '../shared/office';
import { projectColor } from '../shared/office-layout';
import { isBackground, isHelper, isTeammate, sessionScopeLabel } from '../shared/residents';
import { PROVIDERS, type Session } from '../shared/types';
import type { SessionTokenUsage } from '../shared/usage-period';

function name(s: Session) {
  return s.alias || s.title || s.nativeId;
}

function project(s: Session) {
  return s.workspace?.zoneName || s.workspace?.name || s.project;
}

export function RankingEntry({
  session,
  usage,
  rank,
  share,
  amount,
  cost,
  partial,
  format,
  visibleSessions,
  active,
  inspect,
  onSelect,
}: {
  session: Session;
  usage: SessionTokenUsage;
  rank: number;
  share: string;
  amount: string;
  cost?: string;
  partial: boolean;
  format: Intl.NumberFormat;
  visibleSessions: Session[];
  active: boolean;
  inspect: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const u = t.usage.ranking;
  const s = session;
  const medal = rank <= 3;
  const helper = isHelper(s) || (!s.relation && !!s.parentId);
  const parent = active ? parentSession(s, visibleSessions) : undefined;
  const scope = helper
    ? u.subagent
    : s.relation?.kind === 'fork'
      ? t.inspector.fork
      : s.relation?.kind === 'root' && !isTeammate(s) && !isBackground(s)
        ? u.main
        : sessionScopeLabel(s);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const leave = useRef<number | undefined>(undefined);
  const touchPreview = useRef(false);
  const [touch, setTouch] = useState(false);
  function cancelLeave() {
    window.clearTimeout(leave.current);
  }
  function show() {
    cancelLeave();
    inspect(s.id);
  }
  useLayoutEffect(() => {
    if (!active) return;
    const panel = tip.current!;
    const anchor = trigger.current!;
    panel.showPopover();
    function position() {
      const box = anchor.getBoundingClientRect();
      const { width, height } = panel.getBoundingClientRect();
      const pad = 6;
      const below = window.innerHeight - box.bottom;
      const y = below >= height + pad || below >= box.top ? box.bottom : box.top - height;
      const x = box.left + (box.width - width) / 2;
      panel.style.left = Math.max(pad, Math.min(x, window.innerWidth - width - pad)) + 'px';
      panel.style.top = Math.max(pad, Math.min(y, window.innerHeight - height - pad)) + 'px';
    }
    position();
    const resize = new ResizeObserver(position);
    resize.observe(panel);
    resize.observe(anchor);
    document.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      cancelLeave();
      resize.disconnect();
      document.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      panel.hidePopover();
    };
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const outside = (e: PointerEvent) => {
      if (!trigger.current?.contains(e.target as Node) && !tip.current?.contains(e.target as Node))
        inspect(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      inspect(null);
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [active, inspect]);

  return (
    <li
      data-rank={rank}
      className={medal ? 'ranking-medalist' : 'ranking-runner'}
      style={{ '--project-color': projectColor(nativeProjectKey(s)) } as CSSProperties}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') {
          setTouch(false);
          show();
        }
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'touch' || !active) return;
        cancelLeave();
        leave.current = window.setTimeout(() => inspect(null), 150);
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="ranking-entry"
        data-inspected={active || undefined}
        aria-label={[
          u.rank(rank),
          name(s),
          project(s),
          scope,
          share,
          amount,
          partial ? u.partial : undefined,
          u.total(format.format(usage.total)),
        ]
          .filter(Boolean)
          .join(' · ')}
        aria-describedby={active ? id : undefined}
        onFocus={show}
        onBlur={() => {
          if (active) inspect(null);
        }}
        onPointerDown={(e) => {
          touchPreview.current = e.pointerType === 'touch' && !active;
          setTouch(e.pointerType === 'touch');
        }}
        onClick={() => {
          if (touchPreview.current) {
            touchPreview.current = false;
            show();
          } else onSelect(s.id);
        }}
      >
        {medal ? (
          <span className="ranking-stage" aria-hidden="true">
            {rank === 1 && <Crown className="ranking-crown" size={17} />}
            <span className="ranking-pet">
              <Sprite
                provider={s.provider}
                session={s}
                mood={rank === 1 ? 'done' : 'idle'}
                size={52}
              />
            </span>
            <span className="ranking-step">
              <b>{rank}</b>
            </span>
          </span>
        ) : (
          <span className="ranking-place">
            <b>{rank}</b>
            <Sprite provider={s.provider} session={s} size={32} />
          </span>
        )}
        <span className="ranking-identity">
          <strong>
            {helper && (
              <span className="ranking-helper">
                <GitFork size={10} />
                {u.subShort}
              </span>
            )}
            {name(s)}
          </strong>
          <span className="ranking-project">
            <Folder size={11} aria-hidden="true" />
            <span>{project(s)}</span>
          </span>
        </span>
        <span className="ranking-value">
          <b className="ranking-share">{share}</b>
          <span className="ranking-amount">
            {amount}
            {partial && ' · ' + u.partial}
          </span>
        </span>
      </button>
      {active && (
        <div
          ref={tip}
          id={id}
          role="tooltip"
          popover="manual"
          className="ranking-detail"
          data-solid
          onPointerEnter={cancelLeave}
        >
          <div className="ranking-detail-head">
            <span>
              {u.rank(rank)} · {PROVIDERS[s.provider].name}
            </span>
            <b>{u.total(format.format(usage.total))}</b>
          </div>
          {cost && (
            <div className="ranking-detail-cost">
              {u.costSum} · {cost}
              {usage.unpriced > 0 && ' · ' + u.partial}
            </div>
          )}
          <strong className="ranking-detail-name">{name(s)}</strong>
          {s.alias && s.title && s.title !== s.alias && (
            <div className="ranking-task">{s.title}</div>
          )}
          <div className="ranking-context">
            <span>
              <Folder size={12} aria-label={t.inspector.overview.project} />
              {project(s)}
            </span>
            <span>
              {helper && <GitFork size={12} />}
              {scope}
              {s.relation?.role && ' · ' + s.relation.role}
            </span>
          </div>
          {parent && (
            <div className="ranking-parent">
              {t.inspector.parentTask} · {name(parent)}
            </div>
          )}
          <dl className="ranking-tokens">
            {(['input', 'output', 'cacheRead', 'cacheWrite'] as const).map((key) => (
              <div key={key}>
                <dt>{u[key]}</dt>
                <dd>{format.format(usage[key])}</dd>
              </div>
            ))}
          </dl>
          {touch && <small>{u.touchOpen}</small>}
        </div>
      )}
    </li>
  );
}
