import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Ban, Eye, EyeOff, LayoutGrid, Maximize2, Minimize2, Paintbrush, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import {
  excludeStillAsked,
  projectPanelActions,
  type ProjectPanelAction,
  type ProjectPanelFacts,
} from '../shared/project-panel';
import type { DeskZone } from './DeskCustomizer';

/** What the office hands the project panel: the shared facts and the existing actions. */
export interface ProjectPanelTools {
  facts: (key: string, stationIds: string[]) => ProjectPanelFacts;
  onVeil: (ids: string[], on: boolean) => void;
  /** Desk looks of this zone (the desk customizer on its project layer). */
  onDesks?: (zone: DeskZone) => void;
  /** Settings › 구역, for a user-defined zone. */
  onZones?: () => void;
  /** Adds the folders to Settings › 기록에서 제외할 프로젝트 (asked first, here). */
  onExclude?: (projects: string[], name: string) => void;
}

const GAP = 8;
const EDGE = 8;

/**
 * A project's own panel beside its zone sign (#540): zoom, hide everyone or show them again,
 * its desk looks, zone rules and excluding it. A small dialog outside the scaled room, so it
 * keeps its size at any zoom. Opening focuses the first item; arrows move; Esc, a click
 * outside or leaving it with Tab closes it and gives the keys back to the sign.
 */
export function ProjectPanel({
  anchor,
  name,
  facts,
  focused,
  tools,
  privacy = false,
  onFocus,
  onClose,
}: {
  anchor: HTMLElement;
  name: string;
  /** Screen sharing: the folders behind the zone stay unnamed too. */
  privacy?: boolean;
  facts: ProjectPanelFacts;
  focused: boolean;
  tools: ProjectPanelTools;
  onFocus: () => void;
  onClose: (refocus?: boolean) => void;
}) {
  const { t } = useI18n();
  const p = t.office.projectPanel;
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  // The folders the question names, kept as asked: "제외" excludes exactly these.
  const [asking, setAsking] = useState<Pick<ProjectPanelFacts, 'projects' | 'reach'> | null>(null);
  const confirming = !!asking;
  const actions = projectPanelActions(facts, {
    desks: !!tools.onDesks,
    zones: !!tools.onZones,
    exclude: !!tools.onExclude,
    privacy,
  });
  // The zone changed under the question (other folders now, or excluding no longer offered:
  // the screen is shared, a custom zone): the question goes, never answered for something else.
  useEffect(() => {
    if (asking && !excludeStillAsked(asking, facts, actions)) setAsking(null);
  });
  // Beside the sign, inside the window: to its right, else to its left; never past the bottom.
  useLayoutEffect(() => {
    const place = () => {
      const sign = anchor.getBoundingClientRect();
      const own = box.current?.getBoundingClientRect();
      const width = own?.width ?? 240;
      const height = own?.height ?? 200;
      const right = sign.right + GAP;
      const left =
        right + width <= window.innerWidth - EDGE ? right : Math.max(EDGE, sign.left - GAP - width);
      const top = Math.max(EDGE, Math.min(sign.top, window.innerHeight - EDGE - height));
      setAt((was) => (was?.left === left && was?.top === top ? was : { left, top }));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, confirming, actions.length]);
  const buttons = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
  // Opening focuses the first item; backing out of the question returns to "exclude".
  const asked = useRef(false);
  const placed = !!at;
  useEffect(() => {
    // Hidden until placed beside the sign, and a hidden button takes no focus.
    if (!placed) return;
    const back = asked.current && !confirming;
    asked.current = confirming;
    (
      (back && box.current?.querySelector<HTMLButtonElement>('[data-action="exclude"]')) ||
      buttons()[0]
    )?.focus({ preventScroll: true });
  }, [confirming, placed]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const target = e.target as Node;
      // The sign toggles it itself.
      if (!box.current?.contains(target) && !anchor.contains(target)) onClose(false);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      // Esc closes this layer only: never also the zoom or an open card.
      e.preventDefault();
      e.stopPropagation();
      if (confirming) setAsking(null);
      else onClose();
    };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key, true);
    };
  }, [anchor, confirming, onClose]);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    // Tab past the last item (Shift+Tab before the first) leaves the panel like a menu: it
    // closes and the keys go back to the zone sign.
    if (e.key === 'Tab' && list.length && (e.shiftKey ? i === 0 : i === list.length - 1)) {
      e.preventDefault();
      onClose();
      return;
    }
    const to =
      e.key === 'ArrowDown'
        ? (i + 1) % list.length
        : e.key === 'ArrowUp'
          ? (i - 1 + list.length) % list.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? list.length - 1
              : -1;
    if (to < 0 || !list.length) return;
    e.preventDefault();
    list[to].focus();
  };
  const run = (action: ProjectPanelAction) => {
    if (action === 'exclude') return setAsking({ projects: facts.projects, reach: facts.reach });
    if (action === 'focus') onFocus();
    if (action === 'veil') tools.onVeil(facts.veilIds, true);
    if (action === 'show') tools.onVeil(facts.showIds, false);
    if (action === 'desks') tools.onDesks?.({ key: facts.key, name });
    if (action === 'zones') tools.onZones?.();
    onClose(action === 'show' || action === 'focus');
  };
  const item = (action: ProjectPanelAction) => {
    const [Icon, label, hint] =
      action === 'focus'
        ? [focused ? Minimize2 : Maximize2, focused ? p.unfocus : p.focus, undefined]
        : action === 'veil'
          ? [EyeOff, p.veil, p.veilHint(facts.waiting)]
          : action === 'show'
            ? [Eye, p.show(facts.hidden), undefined]
            : action === 'desks'
              ? [Paintbrush, p.desks, p.desksHint]
              : action === 'zones'
                ? [LayoutGrid, p.zones, p.zonesHint]
                : [Ban, p.exclude, p.excludeHint];
    return (
      <button
        key={action}
        type="button"
        className={`project-panel-item is-${action}`}
        data-action={action}
        onClick={() => run(action)}
      >
        <Icon size={14} aria-hidden="true" />
        <span>
          <b>{label}</b>
          {hint && <small>{hint}</small>}
        </span>
      </button>
    );
  };
  const folders = privacy ? name : (asking ?? facts).projects.join(', ');
  return createPortal(
    <div
      ref={box}
      className="project-panel"
      role="dialog"
      aria-label={p.label(name)}
      style={at ? { left: at.left, top: at.top } : { visibility: 'hidden' }}
      onKeyDown={move}
      onBlur={(e) => {
        // Tab out of it: it closes, like a menu.
        const next = e.relatedTarget as Node | null;
        if (next && !box.current?.contains(next) && !anchor.contains(next)) onClose(false);
      }}
    >
      <header className="project-panel-head">
        <b title={name}>{name}</b>
        <small>{t.desk.headcount(facts.count, false)}</small>
      </header>
      {asking ? (
        <div className="project-panel-confirm" role="group" aria-label={p.confirmTitle(name)}>
          <b>{p.confirmTitle(name === folders ? name : `${name} (${folders})`)}</b>
          {asking.reach.folders.length > 1 && (
            <p className="project-panel-reach">
              {p.confirmReach(
                asking.projects.join(', '),
                asking.reach.folders.length,
                asking.reach.folders.join(', '),
              )}
            </p>
          )}
          {asking.reach.others.length > 0 && (
            <p className="project-panel-others" role="alert">
              {p.confirmOthers(asking.reach.others.join(', '))}
            </p>
          )}
          <p>{p.confirmBody}</p>
          <div>
            <button
              type="button"
              className="project-panel-danger"
              onClick={() => {
                // Only what was asked, and only while it still stands.
                if (excludeStillAsked(asking, facts, actions))
                  tools.onExclude?.(asking.projects, name);
                onClose();
              }}
            >
              {p.confirm}
            </button>
            <button type="button" onClick={() => setAsking(null)}>
              <X size={12} aria-hidden="true" /> {p.cancel}
            </button>
          </div>
        </div>
      ) : (
        <div className="project-panel-list">{actions.map(item)}</div>
      )}
    </div>,
    document.body,
  );
}
