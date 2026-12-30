import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppWindow,
  ChevronRight,
  EyeOff,
  GitBranch,
  Moon,
  MoreHorizontal,
  PanelRightOpen,
  Plus,
  Power,
  RotateCcw,
  Search,
  Settings2,
  SquareTerminal,
  Sunrise,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useI18n, useSharedLocale } from '../lib/i18n';
import { isMac } from '../lib/platform';
import { ago, shortPath } from '../lib/format';
import { OnTopButton, usePopupOnTop } from './WindowPin';
import { TermDaemonStatus } from './TermDaemonStatus';
import { TermAddMenu } from './TermAddMenu';
import { TermProjectMenu } from './TermProjectMenu';
import { Highlight } from './Highlight';
import { PanelResizer } from './PanelResizer';
import { LaunchSheet } from './LaunchSheet';
import { TermHelp } from './TermHelp';
import { TermManagerSettings } from './TermManagerSettings';
import { useTermAdd } from '../lib/useTermAdd';
import { usePageFocus } from '../lib/usePageFocus';
import { useReadOnOpen } from '../lib/useReadOnOpen';
import { useTermFind } from '../lib/useTermFind';
import { usePanelWidths } from '../lib/usePanelWidths';
import { useViewportWidth } from '../lib/useViewportWidth';
import { keepProjectOrder, moveInOrder, readProjectOrder } from '../lib/termOrder';
import { ManagerNumbers } from '../lib/termNumbers';
import { InOrder } from '../shared/in-order';
import { numberOf } from '../shared/term-numbers';
import { TermAsked } from '../shared/term-asked';
import { listPlace, refind, useListFocus } from '../lib/useListFocus';
import { useDoubleClick } from '../lib/useDoubleClick';
import { fitTermList, TERM_LIST } from '../shared/panel-widths';
import { composing } from '../shared/term-keys';
import { findKey, findKeyLabel, rowReveals } from '../shared/term-find';
import {
  projectMenu,
  sleptSummary,
  type EachAction,
  type ProjectMenuItem,
} from '../shared/term-project';
import type { ReceiptAction } from '../lib/useOffice';
import type { NoticeReceipt } from '../shared/types';
import { arrangeGroups, projectsOf } from '../shared/term-order';
import {
  BUILTIN_LIST_REFRESH_MS,
  anySession,
  firstSelection,
  foldGroups,
  formatBytes,
  groupRows,
  managerKey,
  managerRows,
  newsCounts,
  nextCalling,
  outputMoved,
  parseOpenFolds,
  previewTargets,
  rowBranch,
  rowColleague,
  rowNews,
  rowPlace,
  rowPreview,
  rowRunning,
  stepSelection,
  nextSelection,
  TERM_MANAGER_PREVIEW_MS,
  termRowTitle,
  toggleOpenFold,
  twinFolders,
  visibleOrder,
  type BuiltinListing,
  type BuiltinSessionAction,
  type BuiltinSessionRow,
  rowSleepable,
  type TermNews,
  type TermPreview,
} from '../shared/term-list';
import type { TermTarget } from '../shared/term-view';

// xterm.js is loaded only once a session is shown.
const TermPanel = lazy(() => import('./TermPanel'));

const visible = () => document.visibilityState !== 'hidden';

/** Where the keyboard goes once what is over the terminal or the list (the search, a panel) closes. */
interface Landing {
  /** Back to what had it before. */
  el?: HTMLElement;
  again?: (nav: HTMLElement) => HTMLElement | null;
  /** To the terminal shown. */
  terminal?: boolean;
  /** To this session's own row, till its terminal takes it. */
  session?: string;
}
/** What has the keyboard now, to land there again; none when only the page has it. */
const keyboardNow = (): Landing | null => {
  const on = document.activeElement;
  return on instanceof HTMLElement && on !== document.body
    ? { el: on, again: refind(on), terminal: !!on.closest('.term-manager-view') }
    : null;
};

/** The projects whose 잠듦 N line is open (#569), kept on this computer. */
const OPEN_FOLDS_KEY = 'office:term-manager:open-folds';
const readOpenFolds = () => {
  try {
    return parseOpenFolds(localStorage.getItem(OPEN_FOLDS_KEY));
  } catch {
    return new Set<string>();
  }
};

/**
 * The terminal manager (`#terms`, desktop/term-manager.ts): every session of the built-in
 * terminal in one window, cmux/Orca-like. The list and every action come from main (the same
 * list as Settings › 내장 터미널); this page only draws them.
 *
 * Light by design: only the selected session has a live view (TermPanel, keyed by session, so
 * switching detaches one and attaches the next from the daemon's screen). The others show the
 * latest message of the conversation running there, from the list (Settings › 내장 터미널 › 관리 창 미리보기);
 * a plain shell shows a few rows of its visible screen, read every few seconds while the
 * window is seen and never while it is hidden. Ended sessions: only the latest few.
 *
 * The list stands still (#572): projects keep the place they first took, and in one the oldest
 * session is first; a session keeps its ⌘ number whatever happens around it. What waits for the
 * person is told where it is, never moved. The session shown is looked at, so its new result is
 * read here as a work card reads it.
 *
 * The person finds a session by what the list knows of it, sets the list's width, opens a
 * colleague's card, and sleeps, closes or moves a whole project (#573). A search only draws fewer
 * rows: everything else (numbers, the selection, the order, open folds) goes on by the whole list.
 */
export function TermManagerWindow() {
  const { t } = useI18n();
  useSharedLocale();
  const s = t.shell.manager;
  const service = api.termManager;
  const term = api.term;
  const [listing, setListing] = useState<BuiltinListing | null>(null);
  const [target, setTarget] = useState<TermTarget | null>(null);
  // The latest read of each session (kept while it is selected: its title stays the same).
  const [previews, setPreviews] = useState<Record<string, TermPreview>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [acting, setActing] = useState('');
  const [note, setNote] = useState('');
  /** The header's ⚙ panel (#535): the built-in terminal's options, changed here. */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /** The project whose "⋯" menu is open (#573), and that button. */
  const [projectAt, setProjectAt] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  const onTop = usePopupOnTop(term?.window);
  /**
   * The session chosen last (a slower answer for an earlier one is dropped), and whether the one
   * shown takes the keyboard.
   */
  const [asked] = useState(() => new TermAsked());
  const previous = useRef(new Map<string, BuiltinSessionRow>());
  /** The projects' fixed order (#572), kept on this computer. */
  const [order, setOrder] = useState(readProjectOrder);
  /** The selected session as some list has had it (only then can it be said to have left). */
  const seenSelected = useRef<string | null>(null);
  const hidden = !!listing?.hidden;
  const previewMode = listing?.preview ?? 'message';
  const sleepOn = !!listing?.sleep;
  const wakeOff = !!listing?.wakeOff;
  const foldOn = !!listing?.foldAsleep;
  const detailed = listing?.rowLine === 'detail';
  /** Projects whose 잠듦 N line is open (#569): remembered per project, closed by default. */
  const [openFolds, setOpenFolds] = useState(readOpenFolds);
  /** Lines the list head's 응답 필요 N opened to show a session: open now, not remembered. */
  const [peeked, setPeeked] = useState<ReadonlySet<string>>(new Set());
  const toggleFold = (key: string) => {
    if (peeked.has(key))
      return setPeeked((open) => new Set([...open].filter((other) => other !== key)));
    setOpenFolds((open) => {
      const next = toggleOpenFold(open, key);
      try {
        localStorage.setItem(OPEN_FOLDS_KEY, JSON.stringify([...next]));
      } catch {
        /* kept for this window only */
      }
      return next;
    });
  };
  /** The asleep session being woken: kept out of the fold while it wakes. */
  const waking = acting.endsWith(':wake') ? acting.slice(0, -':wake'.length) : null;
  // Under project headings in their fixed order (#572), each one's asleep rows folded into
  // 잠듦 N (#569); stepping follows the rows drawn.
  const arranged = useMemo(
    () => arrangeGroups(groupRows(managerRows(listing, target?.session)), order),
    [listing, target?.session, order],
  );
  const groups = useMemo(
    () =>
      foldGroups(arranged, {
        fold: foldOn,
        keep: [target?.session, waking],
        open: new Set([...openFolds, ...peeked]),
      }),
    [arranged, target?.session, foldOn, waking, openFolds, peeked],
  );
  // The search (#573) looks at every row, those in a closed 잠듦 N fold too, and what it finds is
  // drawn unfolded; which folds are open stays as it was.
  const everyRow = useMemo(
    () =>
      arranged
        .flatMap((g) => g.rows)
        .map((row) => ({
          row,
          title: termRowTitle(row, previews[row.id], hidden, shortPath).text,
        })),
    [arranged, previews, hidden],
  );
  const find = useTermFind(everyRow, hidden);
  const drawn = useMemo(
    () =>
      find.searching
        ? foldGroups(
            arranged
              .map((g) => ({ ...g, rows: g.rows.filter((r) => find.ids.includes(r.id)) }))
              .filter((g) => g.rows.length),
            { fold: false },
          )
        : groups,
    [find.searching, find.ids, arranged, groups],
  );
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const rows = useMemo(() => visibleOrder(groups), [groups]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const selected = target?.session ?? null;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  /** ⌘1…9: each session's own number (#572), whatever row it is drawn on. */
  const [book] = useState(() => new ManagerNumbers());
  const [numbers, setNumbers] = useState(book.numbers);
  const numbersRef = useRef(numbers);
  numbersRef.current = numbers;

  /** Its lists can be answered out of order: an older one never takes a newer one's place. */
  const [lists] = useState(() => new InOrder());

  const refresh = useCallback(async () => {
    if (!service) return;
    const newest = lists.ask();
    try {
      const next = await service.list();
      if (!newest()) return;
      const moved: Record<string, boolean> = {};
      for (const row of next.sessions)
        moved[row.id] = outputMoved(previous.current.get(row.id), row);
      const placed = keepProjectOrder(next, projectsOf([...previous.current.values()]));
      setOrder(placed);
      const inOrder = arrangeGroups(groupRows(managerRows(next, selectedRef.current)), placed);
      setNumbers(
        book.follow(
          next,
          inOrder.flatMap((g) => g.rows),
        ),
      );
      previous.current = new Map(next.sessions.map((r) => [r.id, r]));
      setBusy(moved);
      setListing(next);
    } catch (e) {
      setNote((e as Error).message);
    }
  }, [service, book, lists]);

  // Said once (#535): sleeping is on by default now, and where to turn it off (⚙). Its own line,
  // kept until the person closes it: the passing notes (a selection, a refusal) never clear it.
  const [notice, setNotice] = useState('');
  useEffect(() => {
    void service
      ?.notice?.()
      .then((said) => said && setNotice(said))
      .catch(() => undefined);
  }, [service]);

  const choose = useCallback(
    // `byItself`: nobody chose it just now (the one shown is gone, or the window just opened).
    // What was just said (how many slept) stays. `mine`: whether the person asked for it.
    async (session: string, byItself = false, mine = !byItself) => {
      if (!service || session === asked.wanted) return;
      asked.choose(session, mine);
      if (!byItself) setNote('');
      try {
        const shown = await service.select(session);
        if (asked.wanted !== session) return;
        setTarget(shown);
        // Main tells the replies to read of the session it shows only: this one's now.
        void refresh();
      } catch (e) {
        if (asked.wanted === session) {
          asked.back(selectedRef.current);
          setNote((e as Error).message);
        }
      }
    },
    [service, refresh, asked],
  );

  const sidebar = useRef<HTMLElement>(null);
  const aside = useCallback(() => sidebar.current, []);
  /** Gives the keyboard to the terminal shown, if there is one. */
  const focusTerminal = useCallback(() => {
    const keys = sidebar.current?.parentElement?.querySelector<HTMLElement>(
      '.term-manager-view .xterm-helper-textarea',
    );
    keys?.focus();
    return !!keys;
  }, []);
  /** A control may have the keyboard back; a terminal only if its session takes it now. */
  const takes = useCallback(
    (el: HTMLElement) =>
      !el.closest('.term-manager-view') || !selectedRef.current || asked.takes(selectedRef.current),
    [asked],
  );
  // The sidebar's "+" (#496): a new agent session (the launch sheet) or an empty terminal; the
  // new session is chosen here.
  const add = useTermAdd({
    hidden,
    groups,
    notify: setNote,
    created: (id) => {
      book.add(id);
      void refresh();
      void choose(id);
    },
    ask: useCallback(() => asked.ask(), [asked]),
    aside,
    takes,
    arrive: useCallback(
      (session?: string) => {
        const shown = !!session && selectedRef.current === session && asked.takes(session);
        if (shown && focusTerminal()) return;
        sidebar.current?.focus({ preventScroll: true });
      },
      [asked, focusTerminal],
    ),
    blocked: helpOpen,
  });
  /**
   * A menu, the launch sheet, ⚙ or the shortcut help is up: the window's own keys wait (they act
   * behind it).
   */
  const overlay = add.overlay || settingsOpen || helpOpen || !!projectAt;
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const typingRef = useRef(find.typing);
  typingRef.current = find.typing;
  /**
   * The person asks for this session: they go to it themselves, or main chose it for them. When it
   * is shown already, only by itself so far, the keyboard that waited in the list goes to it.
   */
  const claim = useCallback(
    (session: string, how: 'go' | 'arrive') => {
      const waited = !asked.takes(session);
      asked[how](session);
      if (!waited || !asked.takes(session) || session !== selectedRef.current) return;
      if (overlayRef.current || typingRef.current()) return;
      if (rowsRef.current.some((r) => r.id === session && rowRunning(r))) focusTerminal();
    },
    [asked, focusTerminal],
  );

  // The session shown is being looked at (#572): its unread results are read as a work card reads
  // them (the same hook, delay and receipt), only while it runs and the end of its screen is in
  // sight, with nothing of this window over it, and the window is seen and has the keyboard; the
  // delay starts anew when that is so again. Never its calls, and nothing of an ended one (its
  // conversation may go on elsewhere) or while screen content is hidden (no row names any).
  const focused = usePageFocus();
  /** The session whose running screen the view shows the end of now (TermPanel `onFollowing`). */
  const [followed, setFollowed] = useState<string | null>(null);
  const follow = (session: string, on: boolean) =>
    setFollowed((now) => (on ? session : now === session ? null : now));
  const shownRow = useMemo(
    () =>
      hidden ? undefined : listing?.sessions.find((r) => r.id === target?.session && rowRunning(r)),
    [hidden, listing, target?.session],
  );
  const looking = useMemo(
    () => ({
      members: shownRow?.agents.map((a) => a.id) ?? [],
      replies: shownRow?.agents.flatMap((a) => a.replies ?? []) ?? [],
    }),
    [shownRow],
  );
  const markRead = useCallback(
    async (receipts: NoticeReceipt[], action: ReceiptAction) => {
      try {
        // Main answers null when it recorded nothing (its list or settings are newer than ours):
        // asked again by a later list.
        if ((await api.notices(receipts, action)) === null) return false;
      } catch (e) {
        setNote((e as Error).message);
        return false;
      }
      // Its mark goes now, not with the next look at the list.
      void refresh();
      return true;
    },
    [refresh],
  );
  useReadOnOpen(
    selected ?? '',
    looking.replies,
    looking.members,
    markRead,
    focused && !overlay && !!shownRow && followed === selected && !!listing?.reading?.enabled,
    listing?.reading?.dwellMs,
  );

  // The list, now and every few seconds while the window is seen.
  useEffect(() => {
    if (!service) return;
    void refresh();
    const timer = setInterval(() => {
      if (visible()) void refresh();
    }, BUILTIN_LIST_REFRESH_MS);
    const shown = () => visible() && void refresh();
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [service, refresh]);

  // What main chose for it (a jump opened it there), now and whenever it chooses again.
  useEffect(() => {
    if (!service) return;
    let alive = true;
    void service
      .selected()
      .then((id) => {
        if (alive && id) void choose(id);
      })
      .catch(() => {});
    // Main chooses one after the person opened, woke or reopened it: it gets a number too. With
    // `previous` nobody asked: the conversation shown moved there, and its number with it.
    const off = service.onSelect((id, previous) => {
      if (previous) {
        book.replace(id, previous);
        return void choose(id, false, asked.has(previous));
      }
      book.add(id);
      claim(id, 'arrive');
      void choose(id);
    });
    // The others that moved.
    const offReplaced = service.onReplaced?.((id, previous) => {
      book.replace(id, previous);
      void refresh();
    });
    return () => {
      alive = false;
      off();
      offReplaced?.();
    };
  }, [service, choose, claim, refresh, book, asked]);

  // The session shown left the list (the daemon dropped it, or it was closed): the next one.
  useEffect(() => {
    // Only a list the daemon answered says a session left (a failed one omits them all).
    if (!listing || listing.error) return;
    const current = selectedRef.current;
    // Left only once a list had it: one chosen just now may not be in a list from before.
    if (current && listing.sessions.some((r) => r.id === current)) seenSelected.current = current;
    if (current && seenSelected.current !== current) return;
    const next = nextSelection(rows, current, listing.sessions);
    if (next === undefined) return;
    // Its terminal goes with it: the keyboard waits in the list, not on the page itself.
    if (document.activeElement?.closest('.term-manager-view'))
      sidebar.current?.focus({ preventScroll: true });
    asked.back(null);
    setTarget(null);
    if (next) void choose(next, true);
  }, [rows, listing, choose, asked]);

  // Nothing chosen yet: the newest session. The person asked for it by opening the window, if the
  // first list that shows any has it; one that comes later came by itself.
  const opening = useRef(true);
  useEffect(() => {
    if (!listing || listing.error || hidden) return;
    const first = firstSelection(rows);
    if (!asked.wanted && first) void choose(first.id, true, opening.current);
    opening.current = false;
  }, [rows, listing, hidden, choose, asked]);

  // Screens of the others that need one (no message to show): a few rows each, only while the
  // window is seen.
  const previewKey = previewTargets(rows, selected, hidden, previewMode).join(',');
  useEffect(() => {
    if (!service) return;
    const ids = previewKey ? previewKey.split(',') : [];
    if (hidden) {
      setPreviews({});
      return;
    }
    if (!ids.length) return;
    let alive = true;
    const read = async () => {
      if (!visible()) return;
      try {
        const next = await service.preview(ids);
        if (!alive) return;
        const known = new Set(rowsRef.current.map((r) => r.id));
        setPreviews((before) => {
          const kept = Object.entries(before).filter(([id]) => known.has(id) && !(id in next));
          return { ...Object.fromEntries(kept), ...next };
        });
      } catch {
        /* the next read tries again */
      }
    };
    void read();
    const timer = setInterval(() => void read(), TERM_MANAGER_PREVIEW_MS);
    const shown = () => visible() && void read();
    document.addEventListener('visibilitychange', shown);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [service, previewKey, hidden]);

  // The selected session is not previewed: read its name once when chosen (its title and last
  // prompt, for a row with no conversation), then follow its live view's title changes.
  useEffect(() => {
    if (!service || !selected || hidden) return;
    if (!rowsRef.current.some((r) => r.id === selected && !r.exit)) return;
    let alive = true;
    void service
      .preview([selected])
      .then((next) => {
        if (alive && next[selected]) setPreviews((before) => ({ ...before, ...next }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [service, selected, hidden]);
  const titleChanged = useCallback(
    (session: string, title: string) =>
      setPreviews((before) => ({
        ...before,
        [session]: { lines: before[session]?.lines ?? [], title: title.trim() },
      })),
    [],
  );

  /** The person goes to this session themselves, whatever they had asked for before. */
  const goTo = useCallback(
    (session: string | null) => {
      if (!session) return;
      claim(session, 'go');
      void choose(session);
    },
    [claim, choose],
  );

  // The window's own keys, before the terminal sees them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ⌘P, or Ctrl+Shift+P: the search (#573). Never the page's own print dialog, nor a key for
      // the program in the terminal.
      if (findKey(e, isMac)) {
        e.preventDefault();
        e.stopPropagation();
        if (!overlayRef.current) openFindRef.current();
        return;
      }
      const key = managerKey(e);
      if (!key) return;
      if (overlayRef.current) {
        // ⌘W / ⌘R are also the macOS app menu's Close Window / Reload: a key the page handled
        // (preventDefault) never reaches the menu, so they do nothing behind the "+" overlay.
        if ('close' in key || 'reopen' in key) e.preventDefault();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if ('close' in key) void term?.window('close').catch(() => window.close());
      else if ('reopen' in key) reopenRef.current();
      else if ('number' in key) pickNumberRef.current(key.number);
      // Stepping passes over asleep rows: only an explicit choice wakes one.
      else
        goTo(
          stepSelection(
            visibleOrder(drawnRef.current).filter((r) => !r.asleep || !!r.exit),
            selectedRef.current,
            key.step,
          ),
        );
    };
    // Enter on an ended session (nothing takes keys there any more): 이어서 다시 열기.
    const onEnter = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing)
        return;
      if (overlayRef.current) return;
      // Only from the terminal's own key field, or the page itself when nothing has the keyboard.
      // Everything else takes its own Enter (a row, a button, a field, the list's edge), or does
      // nothing with it (where the keyboard only waits in the list, useListFocus).
      const at = e.target;
      if (at !== document.body && !(at instanceof Element && at.closest('.xterm'))) return;
      const row = rowsRef.current.find((r) => r.id === selectedRef.current);
      if (!row?.exit || !asked.takes(row.id)) return;
      e.preventDefault();
      e.stopPropagation();
      reopenRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keydown', onEnter, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keydown', onEnter, true);
    };
  }, [goTo, term, asked]);

  // The page of a frameless dark window, like a terminal window's.
  useEffect(() => {
    const body = document.body.classList;
    body.add('shell-mode');
    body.toggle('is-mac', isMac);
    const press = (e: Event) => {
      if (!(e.target instanceof Element)) return;
      // The person went to the terminal shown themselves (a press on it, attached or not yet, or
      // Tab): the keys are for it.
      if (
        selectedRef.current &&
        e.target.closest('.term-manager-view .mini-shell-body') &&
        !e.target.closest('button, a')
      )
        asked.go(selectedRef.current);
      if (e.type === 'pointerdown' && e.target.closest('.xterm'))
        void term?.window('focus').catch(() => {});
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('focusin', press, true);
    return () => {
      body.remove('shell-mode');
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('focusin', press, true);
    };
  }, [term, asked]);

  useEffect(() => {
    document.title = s.title;
  }, [s.title]);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(''), 6000);
    return () => clearTimeout(timer);
  }, [note]);

  /** One thing at a time: what is asked meanwhile is not done, and that is said. */
  const busyWith = (what: string) => {
    if (acting !== what) setNote(s.oneAtATime);
  };
  const act = async (row: BuiltinSessionRow, action: BuiltinSessionAction) => {
    if (!service) return;
    if (acting) return busyWith(`${row.id}:${action}`);
    setActing(`${row.id}:${action}`);
    setNote('');
    // Its conversation goes on in a new session, which main chooses here before it answers.
    const answered = action === 'wake' || action === 'reopen' ? asked.ask() : undefined;
    try {
      const said = await service.act(row.id, action);
      // A note from main (a wake whose start was not seen yet).
      if (typeof said === 'string' && said) setNote(said);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      answered?.();
      // Cleared once the next list is in (refresh never throws), so a woken row does not drop back
      // into its fold for a moment before the list says what became of it.
      try {
        await refresh();
      } finally {
        setActing('');
      }
    }
  };

  /**
   * A project's idle sessions put to sleep, or its ended ones closed (#573): main asks each one's
   * own rule, one after another; then how many slept, and how many stayed and why.
   */
  const actEach = async (sessions: string[], action: EachAction) => {
    if (!service?.each || acting || !sessions.length) return;
    setActing(`project:${action}`);
    setNote('');
    let said = '';
    try {
      const { slept, stayed, why } = sleptSummary(await service.each(sessions, action));
      const reasons = why
        .map(({ reason, count }) =>
          why.length > 1 ? s.stayedWhy(reason || s.stayedUnsure, count) : reason || s.stayedUnsure,
        )
        .join(' ');
      if (action === 'sleep')
        said = [slept ? s.slept(slept) : s.sleptNone, stayed ? s.stayed(stayed, reasons) : '']
          .filter(Boolean)
          .join(' ');
      else if (stayed) said = reasons;
    } catch (e) {
      said = (e as Error).message;
    } finally {
      try {
        await refresh();
      } finally {
        setActing('');
        setNote(said);
      }
    }
  };

  /** Where the keyboard goes once the search is closed. */
  const landing = useRef<Landing | null>(null);
  /** What had the keyboard before the search. */
  const cameFrom = useRef<Landing | null>(null);
  /** The search opened, or gone back to (⌘P, the magnifier): what is typed there is chosen. */
  const openFind = () => {
    if (hidden) return setNote(s.hidden);
    if (!find.typing()) cameFrom.current = keyboardNow() ?? {};
    find.show();
    find.input.current?.focus();
    find.input.current?.select();
  };
  const openFindRef = useRef(openFind);
  openFindRef.current = openFind;
  /** Escape, or its X: the whole list again, and the keyboard back to what had it. */
  const leaveFind = () => {
    landing.current = cameFrom.current ?? {};
    find.close();
  };

  /**
   * A row chosen on purpose (clicked, Enter): a running or ended one is shown; an asleep one is
   * woken (main resumes its conversation in a new session and selects that one here),
   * unless waking is off, which is said instead. The search it was found with is done then: the
   * keyboard waits on its row, which is brought into sight, until its terminal takes it.
   */
  const pick = (row: BuiltinSessionRow) => {
    const asleep = !!row.asleep && !row.exit;
    if (asleep && wakeOff) return setNote(t.shell.term.wakeOff);
    if (asleep && acting) return busyWith(`${row.id}:wake`);
    if (!asleep) goTo(row.id);
    if (find.open) {
      landing.current = {
        session: row.id,
        terminal: row.id === selected && rowRunning(row) && asked.takes(row.id),
      };
      find.close();
      setReveal({ id: row.id, focus: false });
    }
    if (asleep) void act(row, 'wake');
  };
  /** ⌘1…9: the session with that number; a free number is said, never another session's. */
  const pickNumber = (n: number) => {
    const row = rows.find((r) => numberOf(numbersRef.current, r) === n);
    if (row) pick(row);
    else setNote(s.numberFree(n));
  };
  const pickNumberRef = useRef(pickNumber);
  pickNumberRef.current = pickNumber;
  /** ⌘R / Enter on the selected ended session: its conversation resumed (이어서 다시 열기). */
  const reopenSelected = () => {
    const row = rowsRef.current.find((r) => r.id === selectedRef.current);
    if (row?.exit && row.reopen && !hidden) void act(row, 'reopen');
  };
  const reopenRef = useRef(reopenSelected);
  reopenRef.current = reopenSelected;

  // The marked row comes into sight as the arrows move it.
  useEffect(() => {
    if (find.active)
      sidebar.current
        ?.querySelector(`li[data-term-session="${find.active}"]`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [find.active]);

  /** What waits for the person, over every session listed (folded ones too). */
  const counts = useMemo(() => newsCounts(groups.flatMap((g) => g.rows)), [groups]);
  /** Whether the keyboard may go to the session shown (its row, then its terminal). */
  const shownTakes = () => !!selectedRef.current && asked.takes(selectedRef.current);
  const foldOf = (session: string) =>
    drawn.find((g) => !g.open && g.folded.some((r) => r.id === session))?.key;
  useLayoutEffect(() => {
    if (find.open) find.input.current?.focus();
  }, [find.open, find.input]);
  /** Gives the keyboard to where it was, or as near to it as it may go now. */
  const land = (to: Landing) => {
    const nav = sidebar.current;
    if (!nav) return;
    const back = to.el?.isConnected ? to.el : to.again?.(nav);
    if (back && takes(back) && !back.matches(':disabled')) return back.focus();
    // The terminal it was in may show another session by now: the one selected, or none yet.
    if (to.terminal && selected && asked.takes(selected) && focusTerminal()) return;
    const place = to.terminal
      ? nav
      : listPlace(nav, { session: to.session, row: true }, foldOf, shownTakes());
    place.focus({ preventScroll: true });
  };
  const landRef = useRef(land);
  landRef.current = land;
  // Before useListFocus, which would find the search field gone and choose a place itself.
  useLayoutEffect(() => {
    const to = landing.current;
    if (!to || find.open) return;
    landing.current = null;
    land(to);
  });
  // ⚙ or the shortcut help over the window: once closed, however it was, the keyboard lands where
  // it was before, or in the terminal shown when that is gone or was only where it waited.
  const panel = settingsOpen || helpOpen;
  /** A terminal attached behind the panel, and would have taken the keyboard. */
  const kept = useRef(false);
  useLayoutEffect(() => {
    if (!panel) return;
    kept.current = false;
    const from = keyboardNow();
    // The help's dialog would give it back by itself, to a terminal that may not have it now: it
    // finds that nothing had it.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    return () => {
      // A frame later: after the press that closed it, and only if nothing else has it by then.
      requestAnimationFrame(() => {
        const on = document.activeElement;
        if (on && on !== document.body) return;
        landRef.current({ ...(!kept.current && from), terminal: true });
      });
    };
  }, [panel]);
  useListFocus(sidebar, overlay, foldOf, shownTakes);
  useDoubleClick(sidebar);
  // Its project left the list, or its name is hidden: the menu goes, and the keyboard with it.
  const menuGroup = projectAt && groups.find((g) => g.key === projectAt.key && g.name);
  const menuLeft = !!projectAt && !menuGroup;
  useEffect(() => {
    if (!menuLeft) return;
    setProjectAt(null);
    if (sidebar.current) listPlace(sidebar.current, {}, () => undefined, shownTakes()).focus();
  }, [menuLeft]);
  const projectRef = useRef(projectAt);
  projectRef.current = projectAt;
  const closeProject = useCallback((refocus: boolean) => {
    if (refocus) projectRef.current?.anchor.focus();
    setProjectAt(null);
  }, []);
  const canProject =
    menuGroup &&
    projectMenu(menuGroup, {
      listed: listing?.sessions ?? [],
      order: groups.map((g) => g.key),
      sleepOn: sleepOn && !hidden,
    });
  const chooseProject = (item: ProjectMenuItem) => {
    if (!projectAt || !canProject) return;
    const { key, anchor } = projectAt;
    closeProject(true);
    if (item === 'sleep' || item === 'dismiss') return void actEach(canProject[item], item);
    const next = moveInOrder(
      key,
      item === 'up' ? -1 : 1,
      groups.map((g) => g.key),
    );
    if (!next) return;
    setOrder(next);
    // It stays in sight where it went.
    requestAnimationFrame(() => anchor.scrollIntoView({ block: 'nearest' }));
  };
  const [widths, setWidths] = usePanelWidths('terms', listing?.widthsResetAt);
  const listWidth = fitTermList(widths.terms, useViewportWidth());
  /** The list's edge is being dragged: the terminal is fitted once it rests. */
  const [resizing, setResizing] = useState(false);
  /** Opens the work card of the colleague in a row (main says whose); none in a plain terminal. */
  const cardOf = (row: BuiltinSessionRow | undefined) => {
    const who = !hidden && service?.card && row && rowColleague(row);
    if (!who) return undefined;
    return {
      label: t.desk.row.openCard(who.alias || who.title || who.name),
      open: () => void service?.card?.(row.id).catch((e: Error) => setNote(e.message)),
    };
  };
  /** The row the list head's 응답 필요 N went to last, and what was selected then. */
  const lastCall = useRef<{ id: string; selected: string | null } | null>(null);
  /** A row to bring into sight once drawn (`focus`: and give the keyboard, to act on it). */
  const [reveal, setReveal] = useState<{ id: string; focus: boolean } | null>(null);
  useEffect(() => {
    if (!reveal) return;
    const row = sidebar.current?.querySelector(`li[data-term-session="${reveal.id}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    if (reveal.focus) row?.querySelector<HTMLElement>('.term-manager-row')?.focus();
    setReveal(null);
  }, [reveal]);
  /**
   * The next session waiting for the person (응답 필요 N pressed). An asleep one is only shown,
   * its fold opened for now: waking, and what stays open, are the person's choice.
   */
  const toCalling = () => {
    const from = lastCall.current?.selected === selected ? lastCall.current.id : selected;
    const row = nextCalling(groups, from);
    if (!row) return;
    if (find.open) find.close();
    const asleep = !!row.asleep && !row.exit;
    lastCall.current = { id: row.id, selected: asleep ? selected : row.id };
    if (asleep) {
      const group = groups.find((g) => g.folded.includes(row));
      if (group && !group.open) setPeeked((open) => new Set([...open, group.key]));
    } else goTo(row.id);
    setReveal({ id: row.id, focus: asleep });
  };
  /** 응답 필요 / 새 결과 in words, so it is never told by the dot's colour alone. */
  const newsBadge = (news: TermNews, text: string) => (
    <span className="term-manager-news" data-news={news}>
      {text}
    </span>
  );

  /** Text of a row or a heading, with what the search matched marked. */
  const found = (text: string) =>
    find.searching ? <Highlight text={text} query={find.query} /> : text;

  /**
   * One session of the list. `folded`: an asleep row shown under its open 잠듦 N line, drawn on
   * one line (name and when it fell asleep); the same button either way, so a row moving out of
   * the fold keeps its focus. `twin`: its folder, when another row's line would read the same.
   */
  const drawRow = (row: BuiltinSessionRow, folded: boolean, twin?: string, project = '') => {
    const number = numberOf(numbers, row);
    const title = termRowTitle(row, previews[row.id], hidden, shortPath);
    const program = hidden ? '' : row.program;
    const cwd = hidden ? '' : row.cwd;
    const ended = !!row.exit;
    const asleep = !ended && !!row.asleep;
    const state = ended ? 'ended' : asleep ? 'asleep' : row.windowOpen ? 'open' : 'background';
    const preview =
      folded || hidden || row.id === selected
        ? null
        : rowPreview(row, previews[row.id], previewMode);
    const isBusy = !ended && !asleep && !!busy[row.id];
    const news = hidden ? null : rowNews(row);
    const badge = news && newsBadge(news, news === 'calling' ? s.calling : s.result);
    const place = detailed || hidden ? null : rowPlace(row, title.source);
    const branch = hidden ? '' : rowBranch(row);
    const path = detailed && cwd && title.source !== 'path' ? shortPath(cwd) : '';
    const card = cardOf(row);
    // Found by something its lines do not show (its path, its last message): that, too.
    const reveals = find.searching
      ? rowReveals(
          { row, title: title.text },
          find.query,
          [
            title.text,
            project,
            place?.text ?? '',
            twin ?? '',
            program,
            path,
            detailed ? branch : '',
          ],
          shortPath,
        )
      : [];
    // All of it in the tooltip, whatever the line says.
    const tip = [
      asleep && (row.asleep?.restored ? t.shell.term.restoredTitle : t.shell.term.asleepTitle),
      !hidden && row.asleep && t.settings.builtinList.asleepAt(ago(row.asleep.at)),
      cwd,
      branch && s.branchTip(branch),
      !hidden && !asleep && row.rss !== undefined && s.memoryTip(formatBytes(row.rss)),
    ].filter(Boolean);
    return (
      <li
        key={row.id}
        data-term-session={row.id}
        data-state={state}
        data-folded={folded ? 'true' : undefined}
        data-news={news ?? undefined}
        data-found={find.active === row.id ? 'true' : undefined}
        aria-current={row.id === selected ? 'true' : undefined}
        // Where the keyboard stays when a button of the row is gone (useListFocus).
        tabIndex={-1}
      >
        <button
          type="button"
          className="term-manager-row"
          onClick={() => pick(row)}
          // Not `disabled`: a row being woken keeps its focus as it leaves the fold (#569); a
          // press meanwhile does nothing (one action at a time).
          aria-disabled={(asleep && !!acting) || undefined}
          aria-busy={waking === row.id || !!row.asleep?.waking || undefined}
          title={tip.join('\n') || undefined}
        >
          <span className="term-manager-name">
            <span
              className="term-manager-dot"
              data-busy={isBusy ? 'true' : 'false'}
              aria-label={ended ? s.ended : asleep ? s.asleep : isBusy ? s.busy : s.idle}
            />
            <b data-title-source={title.source}>{found(title.text)}</b>
            {/* On the name's line where the one below is full, or there is none. */}
            {(folded || detailed) && badge}
            {/* Its news takes this place (the name needs the rest); the tooltip has it. */}
            {folded && !badge && row.asleep && (
              <span className="term-manager-when">{ago(row.asleep.at)}</span>
            )}
            {isMac && number && <kbd className="term-manager-key">⌘{number}</kbd>}
          </span>
          {!folded && (
            <span className="term-manager-meta">
              {!detailed && badge}
              {program && <span className="term-manager-program">{found(program)}</span>}
              {place && (
                <span className="term-manager-place" data-place={place.kind}>
                  {place.kind === 'branch' && <GitBranch size={9} aria-hidden />}
                  <span>{found(place.text)}</span>
                </span>
              )}
              {place && twin && (
                <span className="term-manager-place" data-place="folder">
                  <span>{found(twin)}</span>
                </span>
              )}
              {path && <span className="term-manager-path">{found(path)}</span>}
              {asleep ? (
                <span
                  className="term-manager-state term-asleep-badge"
                  data-restored={row.asleep?.restored ? 'true' : undefined}
                >
                  <Moon size={9} aria-hidden />
                  {row.asleep?.restored ? `${s.asleep} · ${s.restored}` : s.asleep}
                </span>
              ) : (
                // Running in the background is the usual: the simple line says only an open window.
                (ended || row.windowOpen || detailed) && (
                  <span className="term-manager-state">
                    {ended ? s.ended : row.windowOpen ? s.windowOpen : s.background}
                  </span>
                )
              )}
              {ended && row.failed && (
                <span className="term-failed-badge" data-failed={row.failed}>
                  {t.termDaemon.failure.badge}
                </span>
              )}
              {ended && row.restart && !row.failed && (
                <span className="term-restart-badge">{t.termDaemon.ended.restart}</span>
              )}
              {detailed && !asleep && row.rss !== undefined && <span>{formatBytes(row.rss)}</span>}
            </span>
          )}
          {/* Everything the simple line says and more: the branch on a line of its own. */}
          {!folded && detailed && branch && (
            <span className="term-manager-meta">
              <span className="term-manager-place" data-place="branch">
                <GitBranch size={9} aria-hidden />
                <span>{found(branch)}</span>
              </span>
            </span>
          )}
          {reveals.length > 0 && (
            <span className="term-manager-found">{found(reveals.join(' · '))}</span>
          )}
          {preview && !reveals.length && (
            <span className="term-manager-preview" data-preview={preview.kind} aria-hidden>
              {preview.kind === 'message' ? preview.text : preview.lines.join('\n')}
            </span>
          )}
        </button>
        {/* Keyed by state: a button never turns into another action under the keyboard. */}
        <span className="term-manager-actions">
          {card && (
            <button
              type="button"
              className="mini-shell-btn icon"
              data-term-card
              aria-label={card.label}
              title={card.label}
              onClick={card.open}
            >
              <PanelRightOpen size={12} aria-hidden />
            </button>
          )}
          {asleep ? (
            <Fragment key="asleep">
              <button
                type="button"
                className="mini-shell-btn icon"
                aria-label={s.wake}
                title={wakeOff ? t.shell.term.wakeOff : t.shell.term.wakeTitle}
                disabled={!!acting || wakeOff}
                onClick={() => void act(row, 'wake')}
              >
                <Sunrise size={12} />
              </button>
              <button
                type="button"
                className="mini-shell-btn icon"
                aria-label={s.forget}
                title={t.shell.term.forget}
                disabled={!!acting}
                onClick={() => void act(row, 'kill')}
              >
                <Trash2 size={12} />
              </button>
            </Fragment>
          ) : ended ? (
            <Fragment key="ended">
              <button
                type="button"
                className="mini-shell-btn icon"
                aria-label={t.termDaemon.ended.reopen}
                title={row.reopen ? t.termDaemon.ended.reopenTitle : t.termDaemon.ended.reopenOff}
                disabled={!row.reopen || hidden || !!acting}
                onClick={() => void act(row, 'reopen')}
              >
                <RotateCcw size={12} />
              </button>
              <button
                type="button"
                className="mini-shell-btn icon"
                aria-label={t.termDaemon.ended.dismiss}
                title={t.termDaemon.ended.dismissTitle}
                disabled={!!acting}
                onClick={() => void act(row, 'dismiss')}
              >
                <X size={12} />
              </button>
            </Fragment>
          ) : (
            <Fragment key="running">
              <button
                type="button"
                className="mini-shell-btn icon"
                aria-label={s.openWindow}
                title={s.openWindowTitle}
                disabled={ended || hidden || !!acting}
                onClick={() => void act(row, 'open')}
              >
                <AppWindow size={12} />
              </button>
              <button
                type="button"
                className="mini-shell-btn icon"
                aria-label={s.hide}
                title={s.hideTitle}
                disabled={!row.windowOpen || !!acting}
                onClick={() => void act(row, 'hide')}
              >
                <EyeOff size={12} />
              </button>
              <button
                type="button"
                className="mini-shell-btn icon danger"
                aria-label={s.kill}
                title={t.shell.term.killTitle}
                disabled={ended || !!acting}
                onClick={() => void act(row, 'kill')}
              >
                <Power size={12} />
              </button>
              {sleepOn && !hidden && rowSleepable(row) && (
                <button
                  type="button"
                  className="mini-shell-btn icon"
                  aria-label={s.sleepNow}
                  title={t.shell.term.sleepNowTitle}
                  disabled={!!acting}
                  onClick={() => void act(row, 'sleep')}
                >
                  <Moon size={12} />
                </button>
              )}
            </Fragment>
          )}
        </span>
      </li>
    );
  };

  if (!service || !term)
    return (
      <div className="shell-window">
        <p className="shell-window-error" role="alert">
          {t.launch.builtinUnsupported}
        </p>
      </div>
    );

  const empty = listing?.error
    ? s.error(listing.error)
    : listing && !listing.daemon && !anySession(groups)
      ? s.off
      : listing && !anySession(groups)
        ? s.empty
        : '';
  return (
    <div className="shell-window term-manager">
      <header className="mini-shell-bar term-manager-bar">
        <span className="mini-shell-icon">
          <SquareTerminal size={13} aria-hidden />
        </span>
        <b>{s.title}</b>
        <span className="mini-shell-path">
          {s.keys} · {s.findKey(findKeyLabel(isMac))}
        </span>
        <button
          type="button"
          className="mini-shell-btn icon"
          data-term-settings-toggle
          aria-label={s.settings}
          title={s.settingsTitle}
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          // The keyboard stays where it is: closing gives it back there.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <Settings2 size={13} />
        </button>
        <TermHelp
          open={helpOpen}
          onOpen={(open) => {
            setHelpOpen(open);
            // One at a time: ⚙ left open behind it would take Esc first.
            if (open) setSettingsOpen(false);
          }}
          blocked={add.overlay || !!projectAt}
          notify={setNote}
        />
        <OnTopButton
          className="mini-shell-btn icon"
          size={13}
          on={onTop.on}
          busy={onTop.busy}
          onToggle={() => void onTop.toggle().catch((e: Error) => setNote(e.message))}
        />
        <button
          type="button"
          className="mini-shell-btn icon"
          aria-label={s.close}
          title={s.close}
          onClick={() => void term.window('close').catch(() => window.close())}
        >
          <X size={13} />
        </button>
      </header>
      <TermDaemonStatus health={listing?.health} variant="banner" onDone={() => void refresh()} />
      <div className="term-manager-body">
        <nav
          className="term-manager-list"
          id="term-manager-list"
          aria-label={s.list}
          ref={sidebar}
          tabIndex={-1}
          style={{ flexBasis: listWidth.width }}
        >
          <div className="term-manager-list-head">
            <span>{t.shell.managerAdd.sessions}</span>
            {counts.calling > 0 && (
              <button
                type="button"
                className="term-manager-calls"
                aria-label={`${s.callingCount(counts.calling)}: ${s.callingNext}`}
                title={s.callingNext}
                onClick={toCalling}
              >
                {s.callingCount(counts.calling)}
              </button>
            )}
            <button
              type="button"
              className="mini-shell-btn icon term-manager-find-open"
              aria-label={s.find}
              title={hidden ? s.hidden : s.findTitle(findKeyLabel(isMac))}
              aria-expanded={find.open}
              disabled={hidden}
              // A press leaves the keyboard where it is, so closing the search gives it back there.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (find.open ? leaveFind() : openFind())}
            >
              <Search size={12} aria-hidden />
            </button>
            <button
              type="button"
              ref={add.headerButton}
              className="mini-shell-btn icon term-manager-add"
              aria-label={t.shell.managerAdd.add}
              title={t.shell.managerAdd.addTitle}
              aria-haspopup="menu"
              aria-expanded={add.menu?.scope.at === 'header' || undefined}
              disabled={add.busy}
              onClick={(e) => add.toggle({ at: 'header' }, e.currentTarget)}
            >
              <Plus size={12} />
            </button>
          </div>
          {find.open && (
            <>
              <div className="term-manager-find" role="search">
                <Search size={12} aria-hidden />
                <input
                  ref={find.input}
                  type="text"
                  value={find.query}
                  placeholder={s.findPlaceholder}
                  aria-label={s.find}
                  aria-controls="term-manager-list"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => find.setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    // A key an input method still composes with is its own.
                    if (composing(e.nativeEvent)) return;
                    if (e.key === 'Escape') leaveFind();
                    else if (e.key === 'ArrowDown') find.step(1);
                    else if (e.key === 'ArrowUp') find.step(-1);
                    else if (e.key === 'Enter') {
                      const row = everyRow.find((r) => r.row.id === find.active)?.row;
                      if (row) pick(row);
                    } else return;
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                />
                <button
                  type="button"
                  className="mini-shell-btn icon"
                  aria-label={s.findClose}
                  title={s.findClose}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={leaveFind}
                >
                  <X size={12} aria-hidden />
                </button>
              </div>
              {/* There before anything is typed, so what changes in it is said. */}
              <span className="sr-only" role="status" data-term-found>
                {find.searching &&
                  (find.ids.length
                    ? [
                        s.found(find.ids.length),
                        everyRow.find((r) => r.row.id === find.active)?.title,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : s.notFound)}
              </span>
            </>
          )}
          {find.searching && !find.ids.length && (
            <p className="term-manager-hint" aria-hidden>
              {s.notFound}
            </p>
          )}
          {hidden && <p className="term-manager-hint">{s.hidden}</p>}
          {empty && <p className="term-manager-hint">{empty}</p>}
          <ul>
            {drawn.map((group) => {
              const calls = newsCounts(group.rows).calling;
              const inside = newsCounts(group.folded);
              const twins = twinFolders(group.shown);
              const foldName = hidden ? '' : group.name;
              const foldLabel = [
                group.open
                  ? s.foldClose(group.folded.length, foldName)
                  : s.foldOpen(group.folded.length, foldName),
                inside.calling > 0 && s.callingCount(inside.calling),
                inside.result > 0 && s.resultCount(inside.result),
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li
                  key={group.key || '-'}
                  className="term-manager-group"
                  data-term-project={group.key}
                >
                  {group.name && (
                    <div
                      className="term-manager-group-head"
                      data-term-heading={group.key}
                      title={group.key}
                      aria-label={s.group(group.name, group.rows.length)}
                    >
                      <span>{found(group.name)}</span>
                      <span className="term-manager-group-count">{group.rows.length}</span>
                      {calls > 0 && (
                        <span
                          className="term-manager-group-calls"
                          role="img"
                          aria-label={s.callingCount(calls)}
                          title={s.callingCount(calls)}
                        >
                          {calls}
                        </span>
                      )}
                      {/* Not while searching: it acts on all the project's sessions, and only some
                          of them are in sight then. */}
                      {!find.searching && (
                        <button
                          type="button"
                          className="mini-shell-btn icon term-manager-more"
                          aria-label={s.projectMenu(group.name)}
                          title={s.projectMenu(group.name)}
                          aria-haspopup="menu"
                          aria-expanded={projectAt?.key === group.key || undefined}
                          onClick={(e) => {
                            const anchor = e.currentTarget;
                            if (projectAt?.key === group.key) closeProject(true);
                            else setProjectAt({ key: group.key, anchor });
                          }}
                        >
                          <MoreHorizontal size={12} aria-hidden />
                        </button>
                      )}
                      <button
                        type="button"
                        className="mini-shell-btn icon term-manager-add"
                        aria-label={t.shell.managerAdd.addIn(group.name)}
                        title={t.shell.managerAdd.addIn(group.name)}
                        aria-haspopup="menu"
                        aria-expanded={
                          (add.menu?.scope.at === 'group' && add.menu.scope.key === group.key) ||
                          undefined
                        }
                        disabled={add.busy}
                        onClick={(e) =>
                          add.toggle(
                            // All its folders, whatever the search left of its rows.
                            add.groupScope(arranged.find((g) => g.key === group.key) ?? group),
                            e.currentTarget,
                          )
                        }
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  )}
                  <ul>
                    {/* One keyed list (rows, line, folded rows): a row moving out of the fold is
                        moved, not drawn anew, so it keeps its focus. */}
                    {[
                      ...group.shown.map((row) =>
                        drawRow(row, false, twins.get(row.id), group.name),
                      ),
                      group.folded.length > 0 && (
                        <li key="fold" className="term-manager-fold" data-term-fold={group.key}>
                          <button
                            type="button"
                            className="term-manager-fold-line"
                            aria-expanded={group.open}
                            // Names its project (none while screen content is hidden: no name).
                            aria-label={foldLabel}
                            title={foldLabel}
                            onClick={() => toggleFold(group.key)}
                          >
                            <ChevronRight
                              size={11}
                              className="term-manager-fold-chevron"
                              aria-hidden
                            />
                            <Moon size={10} aria-hidden />
                            <span>{s.folded(group.folded.length)}</span>
                            {/* Folding never hides news (#572). */}
                            <span className="term-manager-fold-news">
                              {inside.calling > 0 &&
                                newsBadge('calling', s.callingCount(inside.calling))}
                              {inside.result > 0 &&
                                newsBadge('result', s.resultCount(inside.result))}
                            </span>
                          </button>
                        </li>
                      ),
                      ...(group.open ? group.folded.map((row) => drawRow(row, true)) : []),
                    ]}
                  </ul>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="term-manager-edge" style={{ left: listWidth.width }}>
          <PanelResizer
            edge="left"
            width={listWidth.width}
            min={TERM_LIST.min}
            max={listWidth.max}
            label={s.resizeList}
            hint={t.app.resizeHint}
            controls="term-manager-list"
            onWidth={(terms) => setWidths({ terms })}
            onReset={() => setWidths({ terms: undefined })}
            onDragging={setResizing}
          />
        </div>
        <main className="term-manager-view">
          {target && !hidden ? (
            <Suspense fallback={null}>
              <TermPanel
                key={target.session}
                target={target}
                embedded
                heading={(() => {
                  const row = rows.find((r) => r.id === target.session);
                  return row
                    ? termRowTitle(row, previews[row.id], hidden, shortPath)?.text
                    : undefined;
                })()}
                onTitle={(title) => titleChanged(target.session, title)}
                holdFocus={() => {
                  if (find.typing() || !asked.takes(target.session)) return true;
                  if (panel && !find.open) kept.current = true;
                  return overlay;
                }}
                resizing={resizing}
                card={cardOf(rows.find((r) => r.id === target.session))}
                onFollowing={(on) => follow(target.session, on)}
                ended={(() => {
                  const row = rows.find((r) => r.id === target.session);
                  return row?.exit
                    ? {
                        reopen: !!row.reopen,
                        restart: !!row.restart,
                        onReopen: () => void act(row, 'reopen'),
                        onDismiss: () => void act(row, 'dismiss'),
                      }
                    : undefined;
                })()}
              />
            </Suspense>
          ) : (
            <p className="term-manager-hint center">{hidden ? s.hidden : s.pick}</p>
          )}
        </main>
      </div>
      {add.menu && (
        <TermAddMenu
          key={add.menu.scope.at === 'group' ? `g:${add.menu.scope.key}` : 'header'}
          scope={add.menu.scope}
          anchor={add.menu.anchor}
          items={add.items}
          options={add.options}
          onAgent={add.agent}
          onShell={add.shell}
          onClose={add.close}
        />
      )}
      {menuGroup && canProject && (
        <TermProjectMenu
          key={menuGroup.key}
          name={menuGroup.name}
          anchor={projectAt.anchor}
          can={canProject}
          sleepOn={sleepOn}
          acting={!!acting}
          onChoose={chooseProject}
          onClose={closeProject}
        />
      )}
      {add.sheet && (
        <LaunchSheet
          entry={add.sheet}
          privacy={hidden}
          notify={setNote}
          onClose={add.closeSheet}
          onStarting={add.starting}
          onReturn={add.onReturn}
        />
      )}
      {settingsOpen && (
        <TermManagerSettings onClose={() => setSettingsOpen(false)} notify={setNote} />
      )}
      {notice && (
        <footer className="mini-shell-note term-manager-notice" role="note">
          <span>{notice}</span>
          <button
            type="button"
            className="term-manager-notice-close"
            aria-label={t.app.close}
            title={t.app.close}
            onClick={() => setNotice('')}
          >
            <X size={12} />
          </button>
        </footer>
      )}
      {/* What still runs is said until it is done, under whatever is said meanwhile. */}
      {(note || acting === 'project:sleep') && (
        <footer className="mini-shell-note" role="status">
          {note || s.sleepingAll}
        </footer>
      )}
    </div>
  );
}
