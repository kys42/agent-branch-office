import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { ChevronLeft } from 'lucide-react';
import { api, isDesktop } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { isWindows } from '../lib/platform';
import {
  pageOffered,
  parseRoute,
  routeKey,
  sectionTarget,
  settingItem,
  type SettingsEnv,
  type SettingsRoute,
  type SettingsSection,
} from '../shared/settings';
import type { AnswerSettings, Preferences, Snapshot } from '../shared/types';
import { FederationSettings } from './FederationSettings';
import { MobileSettings } from './MobileSettings';
import { AppPage } from './settings/AppPage';
import { BriefPage, useBriefSwitch } from './settings/BriefPage';
import { CharacterPage } from './settings/CharacterPage';
import { ChatPage } from './settings/ChatPage';
import { PageActive, SettingsContext, useSettings, type SettingsValue } from './settings/context';
import { DataPage } from './settings/DataPage';
import { PAGE_ICONS } from './settings/icons';
import { LookPage } from './settings/LookPage';
import { NotificationsPage } from './settings/NotificationsPage';
import { PrivacyPage } from './settings/PrivacyPage';
import { QuickPage } from './settings/QuickPage';
import { ReplyPage } from './settings/ReplyPage';
import { RulesPage } from './settings/RulesPage';
import { SettingsHome } from './settings/SettingsHome';
import { useSettingsSearch, type PickedSetting } from './settings/SettingsSearch';
import { TerminalPage } from './settings/TerminalPage';
import { useReleaseCheck } from './settings/useReleaseCheck';
import { VIEW_ICONS, ViewPage, ViewsPage } from './settings/ViewsPage';
export type { SettingsSection } from '../shared/settings';

const PAGE_KEY = 'agent-office:settings-page';
const HOME = 'home';
function lastPage(): SettingsRoute | null {
  try {
    return parseRoute(sessionStorage.getItem(PAGE_KEY));
  } catch {
    return null;
  }
}
/** What scrolls the settings: the window's own page, or the big office's content. */
function scrollerOf(el: HTMLElement | null): HTMLElement {
  for (let up = el; up; up = up.parentElement)
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.documentElement;
}
const inSight = (el: HTMLElement | null | undefined): el is HTMLElement =>
  !!el && el.getClientRects().length > 0;
/** How long a found setting stays marked, and how long a page may take to draw it. */
const FOUND_MS = 1800;
const DRAW_MS = 1500;

interface SettingsProps {
  demo?: boolean;
  layout?: 'page' | 'popup';
  snapshot: Snapshot;
  onPrefs: (p: Partial<Preferences>) => Promise<boolean>;
  onRefresh: () => void;
  notify: (s: string) => void;
  /** Desktop only; undefined hides the setting (web preview, demo). */
  terminalSend?: boolean;
  onTerminalSend?: () => void;
  /** Desktop only; undefined hides the answering settings (web preview, demo). */
  answers?: AnswerSettings;
  onAnswers?: (key: keyof AnswerSettings) => void;
  focusSection?: { section: SettingsSection; at: number };
  onSectionFocused?: () => void;
}

/**
 * One settings surface, two frames (#578): the big office's page and the settings window. A home
 * of menus, one page per menu, and a search over all of them. What there is and where it goes is
 * `src/shared/settings.ts`; this gives the pages what they draw from.
 */
export function Settings(props: SettingsProps) {
  const { demo = false, snapshot, onPrefs, onRefresh, notify } = props;
  const { terminalSend, onTerminalSend, answers, onAnswers } = props;
  const prefs = snapshot.preferences;
  const send = terminalSend !== undefined && !!onTerminalSend;
  const asks = !!answers && !!onAnswers;
  const env = useMemo<SettingsEnv>(
    () => ({
      desktop: isDesktop,
      app: isDesktop && !demo,
      live: !demo,
      send,
      answers: asks,
      builtin: send && !isWindows,
      builtinList: send && !isWindows && !!api.builtinTerminals,
      terminalManager: isDesktop && !!api.builtinTerminals?.manager,
      phone: !demo && !!api.mobile,
      federation: !demo && !!api.federation,
      storage: !demo && !!api.storage,
      appHealth: !demo && !!api.appHealth,
    }),
    [demo, send, asks],
  );
  const brief = useBriefSwitch(prefs.sessionBrief, onPrefs);
  const release = useReleaseCheck(prefs.updatePreviewChannel === true);
  const go = useRef<(route: SettingsRoute) => void>(() => {});
  const value: SettingsValue = {
    snapshot,
    prefs,
    env,
    demo,
    onPrefs,
    onRefresh,
    notify,
    terminalSend: send ? terminalSend : undefined,
    onTerminalSend,
    answers,
    onAnswers,
    toggleBrief: brief.toggle,
    release,
    open: (route) => go.current(route),
  };
  return (
    <SettingsContext.Provider value={value}>
      <Shell
        env={env}
        layout={props.layout ?? 'page'}
        focusSection={props.focusSection}
        onSectionFocused={props.onSectionFocused}
        go={go}
      />
      {brief.dialog}
    </SettingsContext.Provider>
  );
}

function Shell({
  env,
  layout,
  focusSection,
  onSectionFocused,
  go,
}: {
  env: SettingsEnv;
  layout: 'page' | 'popup';
  focusSection: SettingsProps['focusSection'];
  onSectionFocused: SettingsProps['onSectionFocused'];
  go: React.RefObject<(route: SettingsRoute) => void>;
}) {
  const { t } = useI18n();
  const menu = t.settingsMenu;
  const root = useRef<HTMLDivElement>(null);
  /** Null is the home. The page comes back to the one last open in this session. */
  const [route, setRoute] = useState<SettingsRoute | null>(() =>
    focusSection
      ? sectionTarget(focusSection.section).route
      : layout === 'page'
        ? lastPage()
        : null,
  );
  // A page is drawn on its first visit and then kept, hidden: a half-filled pairing form, an open
  // fold and a slider's save on its way all survive going back.
  const [visited, setVisited] = useState<SettingsRoute[]>(route ? [route] : []);
  const key = route ? routeKey(route) : HOME;
  if (route && !visited.some((r) => routeKey(r) === key)) setVisited([...visited, route]);
  /** Where each list (home, the screens) was scrolled to when it was left. */
  const scrolls = useRef(new Map<string, number>());
  /** What to do once the next page is drawn. */
  const arrive = useRef<{ kind: 'open' } | { kind: 'back'; from: string } | PickedAt | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const typing = useRef(false);
  const keepPlace = () => scrolls.current.set(key, scrollerOf(root.current).scrollTop);
  const show = useCallback(
    (next: SettingsRoute | null, then: NonNullable<typeof arrive.current>) => {
      // While the results cover the page, its place was kept when the typing began.
      if (then.kind !== 'back' && !typing.current) keepPlace();
      typing.current = false;
      arrive.current = then;
      setRoute(next);
      setArrivals((n) => n + 1);
    },
    [key],
  );
  const back = useCallback(() => {
    if (!route) return;
    show(route.view ? { page: route.page } : null, { kind: 'back', from: key });
  }, [route, key, show]);
  const pick = (target: PickedSetting) =>
    show(target.route, target.setting ? { kind: 'at', target } : { kind: 'open' });
  go.current = (next) => show(next, { kind: 'open' });
  const search = useSettingsSearch({
    onPick: pick,
    onLeave: back,
    onStart: () => {
      keepPlace();
      typing.current = true;
    },
  });
  // The results gone without a pick: the page is where it was.
  useLayoutEffect(() => {
    if (search.typed || !typing.current) return;
    typing.current = false;
    scrollerOf(root.current).scrollTop = scrolls.current.get(key) ?? 0;
  }, [search.typed]);

  useEffect(() => {
    if (layout !== 'page') return;
    try {
      sessionStorage.setItem(PAGE_KEY, key);
    } catch {
      /* storage blocked: start at the home next time */
    }
  }, [layout, key]);

  // A deep link: its page, then its part of it.
  useEffect(() => {
    if (!focusSection) return;
    const target = sectionTarget(focusSection.section);
    show(target.route, { kind: 'at', target });
    onSectionFocused?.();
  }, [focusSection, onSectionFocused]);

  const pageOf = () =>
    root.current?.querySelector<HTMLElement>(`.settings-pane[data-pane="${CSS.escape(key)}"]`);
  useLayoutEffect(() => {
    const how = arrive.current;
    arrive.current = null;
    const pane = pageOf();
    if (!how || !pane) return;
    const scroller = scrollerOf(root.current);
    if (how.kind === 'back') {
      scroller.scrollTop = scrolls.current.get(key) ?? 0;
      const row = pane.querySelector<HTMLElement>(`[data-settings-page="${CSS.escape(how.from)}"]`);
      row?.focus({ preventScroll: true });
      // A page opened by a link has no place kept on the home: at least its row shows.
      row?.scrollIntoView({ block: 'nearest' });
      return;
    }
    scroller.scrollTop = 0;
    const top = () => pane.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    top();
    if (how.kind === 'at') return reveal(pane, how.target, top);
  }, [arrivals]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || !route) return;
    // A dialog closes itself, and Escape in a field is the field's.
    const el = e.target as HTMLElement;
    if (el.closest('[role=dialog]') || el.matches('input:not([type=checkbox]), textarea, select'))
      return;
    e.preventDefault();
    e.stopPropagation();
    back();
  };
  const parent = route?.view ? menu.pages[route.page].label : menu.title;
  return (
    <div
      className={`settings-page settings-${layout}${layout === 'page' ? ' page' : ''}`}
      data-page={key}
      ref={root}
      onKeyDown={onKeyDown}
    >
      <div className="settings-bar">
        <div>
          {route ? (
            <button
              type="button"
              className="settings-back"
              aria-label={menu.back(parent)}
              onClick={back}
            >
              <ChevronLeft size={16} aria-hidden="true" />
              <span>{parent}</span>
            </button>
          ) : (
            // The settings window's title bar already says it.
            layout === 'page' && (
              <b className="settings-title" aria-hidden="true">
                {menu.title}
              </b>
            )
          )}
          {search.field}
        </div>
      </div>
      <div className="settings-body">
        {search.results}
        <div className="settings-pane" data-pane={HOME} hidden={!!route || search.typed}>
          <h1 className="sr-only" tabIndex={-1}>
            {menu.title}
          </h1>
          <PageActive.Provider value={!route && !search.typed}>
            <SettingsHome />
          </PageActive.Provider>
        </div>
        {visited.map((r) => {
          const k = routeKey(r);
          return (
            <div className="settings-pane" key={k} data-pane={k} hidden={k !== key || search.typed}>
              <PageHead route={r} />
              <PageActive.Provider value={k === key && !search.typed}>
                {pageOffered(r.page, env, r.view) ? (
                  <Page route={r} />
                ) : (
                  <p className="settings-note">{menu.desktopOnly}</p>
                )}
              </PageActive.Provider>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PageHead({ route }: { route: SettingsRoute }) {
  const { t } = useI18n();
  const Icon = route.view ? VIEW_ICONS[route.view] : PAGE_ICONS[route.page];
  const view = route.view && t.settings.views.modes[route.view];
  const page = t.settingsMenu.pages[route.page];
  return (
    <header className="settings-head">
      <span className="settings-icon large" aria-hidden="true">
        <Icon size={23} />
      </span>
      <div>
        <h1 tabIndex={-1}>{view ? view.title : page.label}</h1>
        <p>{view ? view.hint : page.hint}</p>
      </div>
    </header>
  );
}

function Page({ route }: { route: SettingsRoute }) {
  switch (route.page) {
    case 'brief':
      return <BriefPage />;
    case 'terminal':
      return <TerminalPage />;
    case 'reply':
      return <ReplyPage />;
    case 'quick':
      return <QuickPage />;
    case 'phone':
      return <PhonePage />;
    case 'federation':
      return <OfficesPage />;
    case 'notifications':
      return <NotificationsPage />;
    case 'chat':
      return <ChatPage />;
    case 'views':
      return route.view ? <ViewPage view={route.view} /> : <ViewsPage />;
    case 'character':
      return <CharacterPage />;
    case 'look':
      return <LookPage />;
    case 'rules':
      return <RulesPage />;
    case 'data':
      return <DataPage />;
    case 'privacy':
      return <PrivacyPage />;
    case 'app':
      return <AppPage />;
  }
}
function PhonePage() {
  const { prefs } = useSettings();
  return <MobileSettings privacy={prefs.privacy} />;
}
function OfficesPage() {
  const { snapshot } = useSettings();
  return <FederationSettings snapshot={snapshot.federation} />;
}

type PickedAt = { kind: 'at'; target: PickedSetting };

/**
 * Brings one part of a page into sight: opens the folds around it, scrolls there, marks it for a
 * moment and gives it the focus. A part drawn a little later (a panel that asks the app first) is
 * waited for; one that never comes leaves its nearest neighbour, or the page's top.
 */
function reveal(pane: HTMLElement, target: PickedSetting, top: () => void): () => void {
  const { setting, section } = target;
  let mark: ReturnType<typeof setTimeout> | undefined;
  let marked: HTMLElement | undefined;
  const find = (id: string | undefined, attribute: string) => {
    const el = id && pane.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(id)}"]`);
    if (!el) return null;
    for (let up = el.parentElement; up && up !== pane; up = up.parentElement)
      if (up instanceof HTMLDetailsElement) up.open = true;
    return inSight(el) ? el : null;
  };
  const land = (id: string | undefined): boolean => {
    const el = setting ? find(id, 'data-setting') : find(section, 'data-guide-section');
    if (!el) return false;
    if (target.more && id === setting)
      el.querySelector<HTMLDetailsElement>('.setting-more')?.setAttribute('open', '');
    el.scrollIntoView({ block: setting ? 'center' : 'start' });
    el.focus({ preventScroll: true });
    if (setting) {
      el.dataset.found = '';
      marked = el;
      mark = setTimeout(() => delete el.dataset.found, FOUND_MS);
    }
    return true;
  };
  const done = () => {
    clearTimeout(mark);
    if (marked) delete marked.dataset.found;
  };
  if ((!setting && !section) || land(setting)) return done;
  const waiting = document.activeElement;
  const watch = new MutationObserver(() => {
    // Moved on meanwhile: leave the focus where the person put it.
    if (document.activeElement !== waiting || land(setting)) stop();
  });
  const late = setTimeout(() => {
    stop();
    if (document.activeElement !== waiting) return;
    if (!setting || !land(settingItem(setting).within)) top();
  }, DRAW_MS);
  const stop = () => {
    watch.disconnect();
    clearTimeout(late);
  };
  watch.observe(pane, { childList: true, subtree: true });
  return () => {
    stop();
    done();
  };
}
