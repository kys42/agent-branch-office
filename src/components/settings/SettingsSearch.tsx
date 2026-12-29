import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { LOCALES, messagesFor, type Locale } from '../../shared/i18n';
import { matchRanges, searchExcerpt, searchNorm } from '../../shared/search-match';
import type { SettingId, SettingsEnv, SettingsRoute, SettingsTarget } from '../../shared/settings';
import { searchSettings, type SettingHit, type SettingsHits } from '../../shared/settings-search';
import { Highlight } from '../Highlight';
import { menuText } from '../../shared/settings-text';
import { useSettings } from './context';
import { PAGE_ICONS } from './icons';

const WORDS = (Object.keys(LOCALES) as Locale[]).map((l) => messagesFor(l));
export interface PickedSetting extends SettingsTarget {
  setting?: SettingId;
  /** What was typed is in the text behind the info button: open that too. */
  more?: boolean;
}

/**
 * The search over every menu and setting: a combobox whose list takes the page's place while
 * something is typed. The matching is `searchSettings`; this holds the typed text, the keyboard
 * (never while a Korean syllable is being composed) and the marks.
 */
export function useSettingsSearch({
  onPick,
  onLeave,
  onStart,
}: {
  /** Something is about to be typed: the results take the page's place. */
  onStart: () => void;
  onPick: (target: PickedSetting) => void;
  /** Escape with nothing typed. */
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const menu = t.settingsMenu;
  const { env, prefs } = useSettings();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // State, not a ref: the end of a composition with the text unchanged must search again.
  const [composing, setComposing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = useRef<{ query: string; hits: SettingsHits }>({
    query: '',
    hits: { pages: [], settings: [] },
  });
  const found = useMemo(() => {
    const hits = searchSettings(query, t, WORDS, env, prefs);
    const none = !hits.pages.length && !hits.settings.length;
    // A half-typed syllable (브맆 on the way to 브리핑) keeps the last results instead of
    // flashing "nothing found".
    if (none && composing && searchNorm(query) && shown.current.query) return shown.current;
    shown.current = { query: none ? '' : query, hits };
    return { query, hits };
  }, [query, composing, t, env, prefs]);
  const { hits } = found;
  const targets: { key: string; target: PickedSetting }[] = [
    ...hits.pages.map((page) => ({ key: page as string, target: { route: { page } } })),
    ...hits.settings.map((hit) => ({
      key: `item-${hit.id}`,
      target: hit.target,
    })),
  ];
  const at = Math.min(active, targets.length - 1);
  const typed = !!searchNorm(query);
  useEffect(() => {
    list.current
      ?.querySelector('[role=option][aria-selected=true]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const change = (next: string) => {
    if (!typed && searchNorm(next)) onStart();
    setQuery(next);
    setActive(0);
  };
  const pick = (index: number) => {
    const chosen = targets[index];
    if (!chosen) return;
    change('');
    onPick(chosen.target);
  };
  const optionId = (key: string) => `${id}-${key}`;
  const option = (key: string, children: React.ReactNode) => {
    const index = targets.findIndex((x) => x.key === key);
    return (
      <div
        key={key}
        id={optionId(key)}
        role="option"
        aria-selected={index === at}
        className="settings-result"
        data-result={key}
        // Keeps the typing place while the mouse picks.
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={() => index !== at && setActive(index)}
        onClick={() => pick(index)}
      >
        {children}
      </div>
    );
  };
  const field = (
    <div className="settings-search">
      <Search size={14} aria-hidden="true" />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label={menu.search}
        aria-expanded={typed}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={typed && targets[at] ? optionId(targets[at].key) : undefined}
        placeholder={menu.searchPlaceholder}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={(e) => {
          setComposing(false);
          // The finished word may differ from what the last results answered.
          change(e.currentTarget.value);
        }}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (query) change('');
            else onLeave();
          } else if (typed && targets.length) {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (step) {
              e.preventDefault();
              setActive((at + step + targets.length) % targets.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(at);
            }
          }
        }}
      />
      {query && (
        <button
          type="button"
          className="settings-search-clear"
          aria-label={menu.clear}
          onClick={() => {
            change('');
            input.current?.focus();
          }}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
  const results = (
    <div className="settings-results" hidden={!typed}>
      <p className="sr-only" role="status">
        {typed ? menu.resultCount(targets.length) : ''}
      </p>
      {typed && !targets.length && (
        <div className="settings-none">
          <b>{menu.empty(query.trim())}</b>
          <p>{menu.emptyHint}</p>
        </div>
      )}
      <div role="listbox" id={`${id}-list`} aria-label={menu.results} ref={list}>
        {typed && hits.pages.length > 0 && (
          <div role="group" aria-label={menu.resultMenus} className="settings-group">
            <div className="settings-results-title" aria-hidden="true">
              {menu.resultMenus}
            </div>
            <div className="settings-list" role="presentation">
              {hits.pages.map((page) => {
                const Icon = PAGE_ICONS[page];
                const { label, hint } = menuText(page, menu, env);
                return option(
                  page,
                  <>
                    <span className="settings-icon" aria-hidden="true">
                      <Icon size={17} />
                    </span>
                    <span className="settings-nav-text">
                      <b>
                        <Highlight text={label} query={found.query} />
                      </b>
                      <span>
                        <Highlight text={hint} query={found.query} />
                      </span>
                    </span>
                  </>,
                );
              })}
            </div>
          </div>
        )}
        {typed && hits.settings.length > 0 && (
          <div role="group" aria-label={menu.resultSettings} className="settings-group">
            <div className="settings-results-title" aria-hidden="true">
              {menu.resultSettings}
            </div>
            <div className="settings-list" role="presentation">
              {hits.settings.map((hit) =>
                option(`item-${hit.id}`, <Result hit={hit} query={found.query} />),
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
  return {
    field,
    results,
    typed,
    /** Puts the results away without picking one. */
    clear: () => change(''),
    input: input as RefObject<HTMLInputElement | null>,
  };
}

/** A setting found: its name, the text that matched, and where it is. */
function Result({ hit, query }: { hit: SettingHit; query: string }) {
  const { t } = useI18n();
  const { env } = useSettings();
  const menu = t.settingsMenu;
  const { label, hint, warn, more } = menu.items[hit.id];
  // The line that shows why it was found; its own line when a hidden word did.
  const line =
    [hint, warn].find((x) => x && matchRanges(x, query).length) ??
    (hit.inMore && more ? searchExcerpt(more, query, 90) : (hint ?? warn ?? ''));
  return (
    <span className="settings-nav-text">
      <b>
        <Highlight text={label} query={query} />
      </b>
      <span>
        <Highlight text={line} query={query} />
      </span>
      <small>
        <Highlight text={placeOf(hit.route, t, env)} query={query} />
        {hit.blockedBy && ` · ${menu.blocked(menu.items[hit.blockedBy].label)}`}
      </small>
    </span>
  );
}

type T = ReturnType<typeof useI18n>['t'];
/** '화면별 표시 › 쪼꼬미' */
export const placeOf = (route: SettingsRoute, t: T, env: SettingsEnv) =>
  [
    menuText(route.page, t.settingsMenu, env).label,
    ...(route.view ? [t.settings.views.modes[route.view].title] : []),
  ].join(' › ');
