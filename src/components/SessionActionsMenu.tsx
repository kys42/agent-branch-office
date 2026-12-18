import { useRef, useState, type KeyboardEvent } from 'react';
import {
  AppWindow,
  Archive,
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  GitFork,
  Info,
  LayoutGrid,
  MapPin,
  Maximize2,
  MessageSquare,
  PackageOpen,
  PawPrint,
  Pencil,
  Pin,
  Power,
  RotateCcw,
  Search,
  Sparkles,
  SquareTerminal,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { menuItems } from './CardMenu';
import {
  cardMenuActions,
  filterSessionActions,
  firstRunnable,
  menuSearches,
  shownGroups,
  type SessionAction,
  type SessionActionId,
} from '../shared/session-actions';

const ICONS: Partial<Record<SessionActionId, LucideIcon>> = {
  resume: Terminal,
  wake: RotateCcw,
  shell: SquareTerminal,
  jump: Terminal,
  continue: Terminal,
  fork: GitFork,
  expand: Maximize2,
  brief: Sparkles,
  'tab-history': MessageSquare,
  'tab-overview': Info,
  'tab-notes': Pencil,
  'tab-outputs': FolderOpen,
  reveal: FolderOpen,
  'veil-project': EyeOff,
  pin: Pin,
  return: ArrowRight,
  archive: Archive,
  zone: LayoutGrid,
  rename: Pencil,
  retitle: Pencil,
  pet: PawPrint,
  desk: PawPrint,
  handoff: PackageOpen,
  'copy-resume': Copy,
  'copy-path': Copy,
  'card-position': MapPin,
  'card-pin': Pin,
  'card-window': AppWindow,
  end: Power,
};

/**
 * The card menu's body (#card-session-actions): the session's actions (`sessionActions`) the card
 * does not already show by itself (`cardMenuActions`), grouped, under a search when they are many
 * (`menuSearches`). Typing filters; ↓ goes into the list, ↑ from its first item back to the
 * search; Enter in the search runs the first match that can run. An action that is off says why
 * under its name.
 */
export function SessionActionsMenu({
  actions,
  onRun,
  close,
}: {
  actions: SessionAction[];
  onRun: (id: SessionActionId) => void;
  close: () => void;
}) {
  const { t } = useI18n();
  const a = t.sessionActions;
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listed = cardMenuActions(actions);
  const searches = menuSearches(listed);
  const shown = searches ? filterSessionActions(t, listed, query) : listed;
  const run = (action: SessionAction) => {
    if (action.off) return;
    close();
    onRun(action.id);
  };
  const fromSearch = (e: KeyboardEvent<HTMLInputElement>) => {
    // Keys that pick an input method's candidate stay with the search box.
    if (e.nativeEvent.isComposing) return e.stopPropagation();
    const items = menuItems(list.current);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      (e.key === 'ArrowDown' ? items[0] : items.at(-1))?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const first = firstRunnable(shown);
      if (first) run(first);
    } else if (e.key === 'Home' || e.key === 'End') {
      // The caret's, not the list's.
      e.stopPropagation();
    }
  };
  const inList = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = menuItems(list.current);
    if (!search.current) {
      // No search: the office's own shortcuts (j/k, /) still never take the menu's keys.
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
      return;
    }
    if (e.key === 'ArrowUp' && document.activeElement === items[0]) {
      e.preventDefault();
      e.stopPropagation();
      search.current?.focus();
      return;
    }
    // Typing on an item searches: the keys go on to the search box, never to the office's own
    // shortcuts (j/k, /) the item's keydown would otherwise reach.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== ' ') {
      e.stopPropagation();
      search.current?.focus();
    }
  };
  return (
    <>
      {searches && (
        <label className="card-menu-search">
          <Search size={13} aria-hidden />
          <input
            ref={search}
            data-menu-start
            type="search"
            value={query}
            placeholder={a.search}
            aria-label={a.searchLabel}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={fromSearch}
          />
        </label>
      )}
      <div className="card-menu-scroll" ref={list} onKeyDown={inList}>
        {shownGroups(shown).map((group) => {
          const items = shown.filter((x) => x.group === group);
          if (!items.length) return null;
          return (
            <div
              key={group}
              role="group"
              aria-label={a.groups[group]}
              className={`card-menu-group group-${group}`}
            >
              <div className="card-menu-heading" aria-hidden>
                {a.groups[group]}
              </div>
              {items.map((action) => {
                const Icon =
                  action.id === 'veil' ? (action.on ? Eye : EyeOff) : (ICONS[action.id] ?? Check);
                const note =
                  action.off ?? action.note ?? (action.id === 'end' ? a.endHint : undefined);
                return (
                  <button
                    key={action.id}
                    role="menuitem"
                    data-action={action.id}
                    disabled={!!action.off}
                    className={[
                      note ? 'has-note' : '',
                      action.danger ? 'is-danger' : '',
                      action.on ? 'is-on' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => run(action)}
                  >
                    <Icon size={13} aria-hidden className="card-menu-icon" />
                    <span className="card-menu-text">
                      <span className="card-menu-label">{action.label}</span>
                      {note && <small className="card-menu-note">{note}</small>}
                    </span>
                    {action.on && <Check size={12} aria-hidden className="card-menu-check" />}
                  </button>
                );
              })}
            </div>
          );
        })}
        {!shown.length && (
          <p className="card-menu-empty" role="status">
            {a.empty}
          </p>
        )}
      </div>
    </>
  );
}
