import type { SessionDetail } from '../shared/types';
import { LatestTask } from '../lib/latest-task';
import { cardComposerBox } from '../lib/useComposeFocus';
import { RemoteWake } from './RemoteWake';
import { CardShellButton } from './MiniShell';
import { LaunchSheet } from './LaunchSheet';
import { useLaunchSupport } from '../lib/useLaunchSupport';
import { resumeBlock } from '../shared/summon-existing';
import { sleepingRevealed } from '../shared/launch-sheet';
import { focusName } from '../shared/terminal-target';
import {
  checkSessionTitle,
  renameBlock,
  sessionRenameFor,
  SESSION_TITLE_MAX,
  titleProblemMessage,
} from '../shared/session-rename';
import { branchInfo } from '../shared/branch';
import {
  useMemo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import {
  X,
  Pin,
  Folder,
  GitBranch,
  GitFork,
  Clock,
  Copy,
  ChevronLeft,
  PackageOpen,
  Check,
  ArrowRight,
  Download,
  Terminal,
  LayoutGrid,
  Maximize2,
  ListFilter,
  MapPin,
  AppWindow,
  Search,
} from 'lucide-react';
import { CardPinIcon } from './WindowPin';
import { cardOwnWindow, cardWindowToggle, nextCardPin, type CardPin } from '../shared/card-windows';
import type { CardTab } from '../shared/card-handoff';
import { leaveCard, pickUpCard } from '../lib/cardHandoff';
import type {
  Session,
  SessionPatch,
  Bookmark,
  Handoff,
  OfficeNotice,
  ZoneRule,
  Preferences,
} from '../shared/types';
import { PetCustomizer } from './PetCustomizer';
import { DeskCustomizer } from './DeskCustomizer';
import { MOODS } from '../shared/types';
import { sessionScopeLabel } from '../shared/residents';
import { Sprite } from './Sprite';
import { BriefToggle, briefShown } from './SessionBrief';
import type { SessionBriefSettings } from '../shared/brief';
import { Modal } from './Modal';
import { ago, compact, shortPath, time, date } from '../lib/format';
import { api, isDesktop } from '../lib/api';
import { sendFollowUp } from '../lib/useTerminalSend';
import { dismissSend, rememberSend, settlePending, usePendingSends } from '../lib/pendingSends';
import { copyText, jumpOrCopy } from '../lib/resume';
import { Bookmarks } from './Bookmarks';
import { Conversation } from './Conversation';
import { BubbleShareBar } from './BubbleShareBar';
import {
  handTargets,
  takesReplies,
  type BubbleRange,
  type SharedBubble,
} from '../shared/bubble-share';
import { replyDraftKey } from '../lib/useComposerDraft';
import type { BookmarkFocus } from '../shared/bookmarks';
import {
  freshConversation,
  mergeLive,
  mergeNewest,
  prependPage,
} from '../shared/conversation-pages';
import { ArtifactCards } from './ArtifactCards';
import { SessionOutputs } from './Outputs';
import { useOutputs } from '../lib/useOutputs';
import { useLiveReplies } from '../lib/useLiveReplies';
import { useFindBack } from '../lib/useFindBack';
import { isFindKey } from '../shared/conversation-find';
import { isMac } from '../lib/platform';
import { OUTPUT_PAGE_MAX } from '../shared/outputs';
import { sessionName, parentSession } from '../shared/office';
import { nowState } from '../shared/now-state';
import { CardMenu } from './CardMenu';
import { SessionActionsMenu } from './SessionActionsMenu';
import {
  cardAction,
  cardMenuActions,
  foldHead,
  cardTabs,
  remoteWakes,
  resumeKind,
  resumeLabel as resumeWords,
  sessionActions,
  type SessionActionFacts,
  type SessionActionId,
} from '../shared/session-actions';
import { useBriefPanel } from '../lib/useBriefPanel';
import { canOpenMiniShell, openMiniShell } from '../lib/miniShell';
import { canOpenShell } from '../shared/mini-shell';
import { briefSettings } from '../shared/brief';
import { presentSession, PHASE_LABELS } from '../shared/presentation';
import { zoneLabel } from '../shared/zones';
import { ZoneEditor } from './ZoneEditor';
import { TerminalSend } from './TerminalSend';
import { RequestCard } from './RequestCard';
import { openRequest } from '../shared/requests';
import { useSendTargets } from '../lib/useSendTargets';
import { useI18n } from '../lib/i18n';
import { useReadOnOpen } from '../lib/useReadOnOpen';
import { unsaved } from '../lib/unfinished';
import type { ReceiptHandler } from '../lib/useOffice';
export function Inspector({
  session,
  sessions,
  colleagues = [],
  notices,
  memberIds,
  resident,
  onReceipt,
  onSelect,
  onHandTo,
  showConversation,
  readOnOpen = true,
  reading,
  onClose,
  onPatch,
  onPin,
  onReturn,
  notify,
  demo,
  privacy,
  zoneRules,
  onZoneRules,
  terminalSend = false,
  onExpand,
  onBack,
  onPrefs,
  bookmarked,
  onBookmark,
  bookmarkStamp = '',
  bookmarkMarks,
  onOpenBookmark,
  onUnbookmark,
  focus,
  onFocused,
  movable = false,
  cardPin = 'off',
  onCardPin,
  positionRemembered = false,
  onPositionRemember,
  windowBusy = false,
  outputStamp = '',
  outputVisibility = '',
  showOutputs = true,
  showChatOutputs = true,
  openLatest = true,
  showLiveReply = true,
  onOutputs,
  sessionBrief,
  veil,
  onVeil,
}: {
  session: Session;
  sessions: Session[];
  /** The office's colleagues (its residents): who picked bubbles can be handed to (#377). */
  colleagues?: Session[];
  notices: OfficeNotice[];
  /** All runs of the colleague in the room, so its state (asking, a result) matches the roster. */
  memberIds?: string[];
  /**
   * The office colleague this run belongs to (a persona speaks for all of its runs), so the
   * pin shows and changes what the desk shows. Absent for sessions outside the office.
   */
  resident?: Session;
  onReceipt: ReceiptHandler;
  onSelect: (id: string) => void;
  /**
   * Shows the colleague picked bubbles were just handed to (#377); `onSelect` where absent. The
   * card window keeps a pinned card on its own conversation and opens that colleague beside it.
   */
  onHandTo?: (id: string) => void;
  /** Changes each time a bubble opens this card: it shows the conversation again. */
  showConversation?: number;
  /**
   * False while a card restored on startup waits for the person to touch the office, or a card
   * window is left behind (`CardWindowState.away`).
   */
  readOnOpen?: boolean;
  /** The person's reading preferences (cardReadSettings): off, or after how long. */
  reading?: { enabled: boolean; dwellMs: number };
  onClose: () => void;
  onReturn: (id: string) => void;
  onPatch: (id: string, p: SessionPatch) => Promise<void>;
  /** Pin or unpin a colleague, the same way its desk pin does. */
  onPin: (s: Session) => void;
  notify: (s: string) => void;
  demo: boolean;
  privacy: boolean;
  zoneRules?: ZoneRule[];
  onZoneRules?: (rules: ZoneRule[]) => Promise<void>;
  terminalSend?: boolean;
  /** Shown in the dock card: open this colleague in the big office. */
  onExpand?: () => void;
  /** The big office's column: back to the list the card took the place of. */
  onBack?: () => void;
  onPrefs: (patch: Partial<Preferences>) => Promise<boolean>;
  /** This colleague's bookmarked messages; `onBookmark` (absent in the demo) toggles one. */
  bookmarked?: string[];
  onBookmark?: (sessionId: string, eventId: string, on: boolean) => Promise<void>;
  bookmarkStamp?: string;
  bookmarkMarks?: Record<string, string[]>;
  onOpenBookmark?: (bookmark: Bookmark) => void;
  onUnbookmark?: (id: string) => Promise<void>;
  /** A bookmarked message to open the conversation at (`key` tells two openings apart). */
  focus?: BookmarkFocus | null;
  /** The bookmarked message was brought into view: `focus` is used up. */
  onFocused?: () => void;
  /**
   * The colleague's card reads like a chat — one header line with a menu, the details in a tab,
   * the conversation, and a chat box at the bottom — the same in the dock's pop-up card and in
   * the big office's right column. `movable`: it is the card window, moved by its header.
   */
  movable?: boolean;
  /** Session brief beta (#462): its settings (the header's panel button). */
  sessionBrief?: SessionBriefSettings;
  /**
   * Independent native window, separate from keeping a colleague in the office: the preview,
   * pinned, or pinned on top. One button cycles them (`nextCardPin`) and asks for the next. A
   * second button takes the card out into an app window of its own and back in as a pinned card
   * (`cardWindowToggle`); there the pin and position buttons are not shown.
   */
  cardPin?: CardPin;
  onCardPin?: (next: CardPin) => void;
  positionRemembered?: boolean;
  onPositionRemember?: (on: boolean) => void;
  windowBusy?: boolean;
  /** Changes whenever an output is recorded (#350): the card's outputs read again. */
  outputStamp?: string;
  /** The settings that decide which outputs are shown: a change starts the list over. */
  outputVisibility?: string;
  /** Settings: the card has an Outputs tab listing this teammate's outputs (`cardOutputs`, default on). */
  showOutputs?: boolean;
  /** Settings: the chat shows outputs as chips under the message that made them (`chatOutputs`, #358). */
  showChatOutputs?: boolean;
  /** Settings: the chat opens its newest message (`latestOpen`). */
  openLatest?: boolean;
  /** Settings: the chat shows a reply while it is being written (`liveReply`). */
  showLiveReply?: boolean;
  /** Open the Outputs page (the big office only). */
  onOutputs?: () => void;
  /** What hiding offers for this session (`veilFacts`); the menu hides with `onVeil`. */
  veil?: Pick<SessionActionFacts, 'veil' | 'needsPerson' | 'projectVeil' | 'projectWaiting'>;
  onVeil?: (ids: string[], on: boolean) => void;
}) {
  const { t } = useI18n();
  // The pages of the conversation read so far, with the office's live view of the colleague.
  const [view, setView] = useState(() => freshConversation(session));
  const s = view.session;
  const panelRef = useRef<HTMLElement>(null);
  // The card is being moved by its header (see the card's header handlers).
  const moving = useRef(false);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = panelRef.current!;
    // Not over this card's chat box when it already has the caret: a card window opened to write
    // puts it there as soon as the box is there, which can be before this runs (#466). Only the
    // card window, whose card is made anew for each colleague; in the big office the card stays
    // across colleagues and the box may still be the last colleague's. Anything else of the card
    // gives way to the card as before.
    const composing =
      movable &&
      s.id === session.id &&
      !!previous &&
      el.contains(previous) &&
      previous === cardComposerBox(el);
    if (!composing) el.focus({ preventScroll: true });
    // On phones the card follows the room in the page flow; bring it into view.
    if (window.matchMedia('(max-width: 860px)').matches)
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [session.id]);
  // A card that moved here from another window (into or out of its own window) picks up the tab
  // and the memo notes not saved that it left (`changeCardPin`), once.
  const [moved] = useState(() => (movable ? pickUpCard(session.id) : null));
  const [tab, setTab] = useState<CardTab>(moved?.tab ?? 'history');
  useEffect(() => {
    if (tab !== 'history') {
      const scroller = panelRef.current?.querySelector('.inspector-scroll');
      if (scroller) scroller.scrollTop = 0;
    }
  }, [tab, session.id]);
  const headRef = useRef<HTMLDivElement>(null);
  const [headWidth, setHeadWidth] = useState(0);
  useLayoutEffect(() => {
    const el = headRef.current;
    if (!el) return;
    const measure = () => {
      const css = getComputedStyle(el);
      setHeadWidth(
        Math.floor(el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)),
      );
    };
    measure();
    // Its content box: the room left for macOS's window buttons coming or going counts too.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [alias, setAlias] = useState(session.alias);
  const [editing, setEditing] = useState(false);
  // The request card beside the chat box answers the open request (its buttons are there).
  const [answersHere, setAnswersHere] = useState(false);
  // The agent's own session title (#384), typed into its terminal: apart from the office nickname.
  const [retitling, setRetitling] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [retitleBusy, setRetitleBusy] = useState(false);
  const [zoneOpen, setZoneOpen] = useState(false);
  const [petOpen, setPetOpen] = useState(false);
  const [deskOpen, setDeskOpen] = useState(false);
  const [notes, setNotes] = useState(moved?.notes ?? session.notes);
  const [notesDirty, setNotesDirty] = useState(moved?.notes !== undefined);
  const [packet, setPacket] = useState<Handoff | null>(null);
  /** The hand-over as it was made, before the person's changes to it. */
  const written = useRef('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The card's chat shows progress notes unless the person switched them off (remembered).
  const [showProgress, setShowProgress] = useState(() => {
    try {
      return localStorage.getItem('office:card-progress') !== 'off';
    } catch {
      return true;
    }
  });
  // The office's view of this colleague (status, zone, return, the latest events) follows every
  // snapshot; the newest page of the conversation is read again only when it changed. Pages
  // read further back stay while they still join it; another colleague starts over.
  useEffect(() => {
    setView((previous) => mergeLive(previous, session));
  }, [session]);
  // The few latest events the office carries, by content: a fresh snapshot with the same events
  // (a new array each time) must not read the conversation again.
  const latestEvents = useMemo(() => JSON.stringify(session.events), [session.events]);
  const detailRequests = useRef(new LatestTask<SessionDetail>());
  const detailGeneration = useRef(0);
  const [latestRequest, setLatestRequest] = useState(0);
  useEffect(() => {
    let valid = true;
    const generation = ++detailGeneration.current;
    setLoadError('');
    const task = !demo ? detailRequests.current.request(() => api.detail(session.id)) : null;
    task?.promise
      .then((page) => {
        if (valid && page && generation === detailGeneration.current)
          setView((previous) => mergeNewest(previous, page));
      })
      .catch((e) => {
        if (valid) setLoadError(e.message);
      });
    return () => {
      valid = false;
      task?.cancel();
    };
  }, [
    latestRequest,
    session.id,
    session.revision,
    latestEvents,
    session.alias,
    session.notes,
    session.pinned,
    session.archived,
    session.completed,
    session.area?.ruleId,
    session.area?.name,
    demo,
  ]);
  // Another colleague in the same card (the big office's column) starts over; the first one is
  // already as it should be (`moved` included).
  const startedOn = useRef(session.id);
  useEffect(() => {
    if (startedOn.current === session.id) return;
    startedOn.current = session.id;
    setAlias(session.alias);
    setNotes(session.notes);
    setNotesDirty(false);
    setEditing(false);
    setRetitling(false);
    setZoneOpen(false);
    setPetOpen(false);
    setDeskOpen(false);
    setTab('history');
    setPacket(null);
  }, [session.id]);
  useEffect(() => {
    if (showConversation) setTab('history');
  }, [showConversation]);
  useEffect(() => {
    if (!notesDirty) setNotes(session.notes);
  }, [session.notes, notesDirty]);
  useEffect(() => {
    if (!editing) setAlias(session.alias);
  }, [session.alias, editing]);
  // The form shows the session's title: hiding the screen closes it.
  useEffect(() => {
    if (privacy) setRetitling(false);
  }, [privacy]);
  // Where a follow-up can go (live Orca/tmux terminal or Codex CLI queue), shared with the
  // office bubbles. Keyed by session, so a switch never shows the previous colleague's target.
  const locatable = takesReplies(session, demo);
  const { targets, markSent, refreshTargets } = useSendTargets(locatable ? [session.id] : [], {
    enabled: locatable,
    stamp: session.updatedAt,
  });
  const live = targets[session.id] ?? null;
  // Renaming the session itself: the desktop app only, never the demo; the menu says why it is off.
  const retitleShown = !!api.renameSession && !demo;
  const retitleBlock = retitleShown
    ? renameBlock({
        command: sessionRenameFor(session.provider),
        target: live,
        sendOn: terminalSend,
        privacy,
      })
    : null;
  // What it is writing now, until its record has it: for the eye only, never while hidden.
  const writing = useLiveReplies(s.id, showLiveReply && !privacy && !demo && !s.remote);
  const closePacket = useCallback(() => setPacket(null), []);
  // What was just sent, until the record shows it (a busy Claude reads queued input later).
  // Kept per session outside this panel, so reopening the card or switching back still shows it.
  const sentAll = usePendingSends();
  const remember = rememberSend;
  const sent = sentAll.filter((p) => p.sessionId === s.id);
  // Opening a bookmark: the conversation, read back far enough to hold its message.
  const [reached, setReached] = useState<number | null>(null);
  const focusHere = focus && focus.sessionId === session.id && !demo ? focus : null;
  useEffect(() => {
    if (!focusHere) return;
    let valid = true;
    setTab('history');
    setReached(null);
    api
      .detail(session.id, { reach: focusHere.eventId, reachAt: focusHere.at })
      .then((page) => {
        if (!valid) return;
        setView(mergeNewest(freshConversation(session), page));
        setReached(focusHere.key);
      })
      .catch((e) => {
        if (!valid) return;
        notify((e as Error).message);
        onFocused?.();
      });
    return () => {
      valid = false;
    };
  }, [focusHere?.key, session.id]);
  const mark =
    (s.remote ? undefined : onBookmark) &&
    ((eventId: string, on: boolean) =>
      void onBookmark!(s.id, eventId, on)
        .then(() => notify(on ? t.conversation.bookmarked : t.conversation.unbookmarked))
        .catch((e) => notify((e as Error).message)));
  // Picking bubbles to copy or hand on (#377): the bar takes the chat box's place meanwhile.
  // Another colleague, another tab or hiding the screen stops it.
  const [range, setRange] = useState<BubbleRange | null>(null);
  const [picked, setPicked] = useState<SharedBubble[]>([]);
  useEffect(() => setRange(null), [session.id, tab, privacy]);
  const selection = useMemo(() => ({ range, onRange: setRange, onPicked: setPicked }), [range]);
  const stopPicking = useCallback(() => setRange(null), []);
  const [loadingOlder, setLoadingOlder] = useState(false);
  /** The page before the oldest loaded event (the card keeps it until it closes or switches). */
  const loadOlder = async () => {
    const first = view.session.events[0];
    if (demo || !view.older || !first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api.detail(view.session.id, { before: first.id, beforeAt: first.at });
      setView((v) => (v.session.events[0]?.id === first.id ? prependPage(v, page) : v));
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  };
  // Finding words in the conversation (#576): the row belongs to one colleague's conversation, so
  // another colleague, another tab or hiding the screen closes it.
  const [find, setFind] = useState<{ id: string; asked: number } | null>(null);
  useEffect(() => setFind(null), [session.id, privacy]);
  useEffect(() => {
    if (tab !== 'history') setFind(null);
  }, [tab]);
  const findBackwards = useFindBack(view, setView);
  /** Where the keys were before the row took them. */
  const findFrom = useRef<HTMLElement | null>(null);
  const openFind = () => {
    if (privacy) return;
    const at = document.activeElement;
    if (at instanceof HTMLElement && !at.closest('.conversation-find')) findFrom.current = at;
    setTab('history');
    setFind((f) => ({ id: s.id, asked: (f?.asked ?? 0) + 1 }));
  };
  const closeFind = () => {
    setFind(null);
    const from = findFrom.current;
    findFrom.current = null;
    const to = from?.isConnected && from !== document.body ? from : panelRef.current;
    to?.focus({ preventScroll: true });
  };
  const onFindKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || privacy || !isFindKey(e, isMac)) return;
    if (document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    openFind();
  });
  useEffect(() => {
    window.addEventListener('keydown', onFindKey);
    return () => window.removeEventListener('keydown', onFindKey);
  }, []);
  const patch = async (p: SessionPatch) => {
    try {
      await onPatch(s.id, p);
      if (p.notes !== undefined) setNotesDirty(false);
      notify(t.inspector.saved);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const openRetitle = () => {
    setEditing(false);
    setTitleDraft(s.title ?? '');
    setRetitling(true);
  };
  const sendTitle = async () => {
    const checked = checkSessionTitle(titleDraft);
    if (!checked.ok) return notify(titleProblemMessage(checked.problem));
    setRetitleBusy(true);
    try {
      const result = await api.renameSession!(s.id, checked.title);
      // A draft in the agent's box is refused in main, never replaced; said the same way here.
      if (result.status !== 'sent') return notify(t.desktop.terminal.draft);
      setRetitling(false);
      // The agent records the title; the office shows it once that record is read. A nickname
      // (or a persona's name) keeps standing in front of it on the card.
      notify(
        s.resident?.name || s.alias
          ? t.inspector.sessionTitle.sentNicknamed
          : t.inspector.sessionTitle.sent,
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setRetitleBusy(false);
    }
  };
  const handoff = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = demo
        ? {
            markdown: t.inspector.demoHandoff(s.title, s.notes),
            revision: s.revision,
            createdAt: Date.now(),
          }
        : await api.handoff(s.id, s.revision);
      written.current = result.markdown;
      setPacket(result);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string) => copyText(text, notify);
  const parent = parentSession(s, sessions);
  const children = sessions.filter((x) => parentSession(x, sessions)?.id === s.id);
  const personaRuns = s.actor
    ? sessions.filter((x) => x.actor?.id === s.actor!.id).sort((a, b) => b.updatedAt - a.updatedAt)
    : [];
  const news = notices.filter((n) => n.sessionId === s.id);
  // Excerpts in the conversation: the carried notices (freshest) and those read with its pages.
  const carried = new Set(news.map((n) => n.id));
  const conversationNotices = [...news, ...view.notices.filter((n) => !carried.has(n.id))];
  useEffect(() => {
    // The transcript may arrive before the send's IPC reply, and a retained request can be
    // visible even after it left the source window. Both settle the temporary receipt.
    settlePending(
      view.session.id,
      [
        ...view.session.events,
        ...conversationNotices
          .filter((n) => n.kind === 'request')
          .map((n) => ({
            id: n.eventId,
            kind: 'user',
            text: n.text,
            at: n.at,
            excerpt: true,
          })),
      ],
      view.session.provider,
    );
  }, [view.session.events, view.session.id, notices, view.notices, sentAll]);
  const members = new Set(memberIds ?? [s.id]);
  const colleagueNews = notices.filter((n) => members.has(n.sessionId) || n.sessionId === s.id);
  // The Outputs tab (#350): read with the card so its tab carries the count. A remote office's
  // outputs stay there (this office never names its files); the setting can leave the tab out.
  const outputsOn = !!showOutputs && !s.remote && !demo && !!api.outputs;
  const outputs = useOutputs({
    sessionIds: [...members],
    stamp: outputStamp,
    visibility: outputVisibility,
    demo,
    enabled: outputsOn,
  });
  useEffect(() => {
    if (!outputsOn && tab === 'outputs') setTab('history');
  }, [outputsOn, tab]);
  // The chat's chips (#358): this run's outputs, as many as one read gives, placed by the
  // conversation under the message that made them. Like the tab, never a remote office's.
  const chatOutputsOn = !!showChatOutputs && !s.remote && !demo && !!api.outputs;
  const chatOutputs = useOutputs({
    sessionIds: [s.id],
    stamp: outputStamp,
    visibility: outputVisibility,
    demo,
    limit: OUTPUT_PAGE_MAX,
    enabled: chatOutputsOn,
  });
  // Opening the card reads the colleague's final replies (not while privacy hides them).
  // A restored card waits for the person to touch the office first (`readOnOpen`).
  useReadOnOpen(
    session.id,
    notices,
    memberIds ?? [session.id],
    onReceipt,
    !privacy && readOnOpen && (reading?.enabled ?? true),
    reading?.dwellMs,
  );
  const state = nowState(s, colleagueNews);
  const codexApp = s.provider === 'codex' && isDesktop;
  // The launch sheet (#319) continues this conversation where it can start on this computer.
  // Not where no destination can ever work on this platform (main decides, e.g. Windows).
  const launchSupport = useLaunchSupport();
  const canLaunch =
    !!launchSupport?.supported && !!api.launch && !demo && !s.remote && !resumeBlock(s);
  // Which sheet is open from this card: continuing the conversation, or a fork of it.
  const [launching, setLaunching] = useState<'resume' | 'fork' | null>(null);
  // Nothing to go to: the main action opens the sheet instead of copying (copying stays there).
  const sheetFallback = canLaunch && !codexApp && !live?.canFocus;
  // Its tab rests, or may rest, in a sleeping Orca workspace (#342): no terminal to jump to,
  // and starting it again could run it twice. The main action brings Orca forward, where
  // opening that workspace brings the tab back (main's duplicate check decides, asked once per
  // card; `sure`: its tab was matched there, else its folder only lies in that workspace).
  const [sleeping, setSleeping] = useState<{
    id: string;
    workspace: string;
    sure: boolean;
  } | null>(null);
  const asksSleeping = sheetFallback && !!api.orcaSleeping && !!api.orcaReveal;
  useEffect(() => {
    if (!asksSleeping) return;
    let current = true;
    api.orcaSleeping!(s.id).then(
      (found) => {
        if (current)
          setSleeping(
            found ? { id: s.id, workspace: found.workspace, sure: found.sure === true } : null,
          );
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [s.id, asksSleeping]);
  const inOrca = asksSleeping && sleeping?.id === s.id ? sleeping : null;
  // How the main button continues the conversation, per agent and place (shared with the menu).
  const howResume = resumeKind({ codexApp, target: live, inOrca: !!inOrca, sheetFallback });
  const resumeLabel = resumeWords(t, howResume, live);
  const resume = async () => {
    try {
      if (codexApp) {
        notify(await api.resume(s.id));
        return;
      }
      if (inOrca) {
        // main wakes that workspace and shows its tab when it can (#380).
        const how = await api.orcaReveal!(s.id);
        notify(sleepingRevealed(inOrca.sure, privacy ? undefined : inOrca.workspace, how));
        return;
      }
      if (sheetFallback) {
        if (!privacy) setLaunching('resume');
        return;
      }
      if (api.jump) {
        await jumpOrCopy(s.id, notify);
        return;
      }
      const value = await api.resume(s.id);
      if (s.provider !== 'codex' || !isDesktop) await copy(value);
      else notify(value);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const presentation = presentSession(s);
  // The details: grouped rows, like the system settings.
  const cardOverview = (
    <div className="card-info">
      <section className="info-group">
        <h3>{t.inspector.card.statusTitle}</h3>
        <div className="info-row">
          <span>{t.inspector.overview.currentStatus}</span>
          <b>{s.statusReason || MOODS[s.status].label}</b>
        </div>
        <div className="info-row">
          <span>{t.inspector.overview.lastRun}</span>
          <b>
            {PHASE_LABELS[presentation.runtime.phase]} · {ago(presentation.runtime.at)}
            {presentation.stale ? t.inspector.overview.staleRun : ''}
          </b>
        </div>
        {s.alias && s.alias !== s.title && (
          <div className="info-row">
            <span>{t.inspector.originalName}</span>
            <b title={s.title}>{s.title}</b>
          </div>
        )}
        {s.relation?.role && (
          <div className="info-row">
            <span>{t.inspector.overview.role}</span>
            <b>{s.relation.role}</b>
          </div>
        )}
        {parent && (
          <button className="info-row info-link" onClick={() => onSelect(parent.id)}>
            <span>
              {s.relation?.kind === 'fork' ? t.inspector.forkSource : t.inspector.parentTask}
            </span>
            <b>{sessionName(parent)}</b>
            <ArrowRight size={13} />
          </button>
        )}
      </section>
      <section className="info-group">
        <h3>{t.inspector.overview.whereTitle}</h3>
        <div className="info-row">
          <span>
            <Folder size={13} />
            {t.inspector.overview.project}
          </span>
          <b>{s.project}</b>
        </div>
        <div className="info-row">
          <span>
            <LayoutGrid size={13} />
            {t.inspector.overview.zone}
          </span>
          <b>
            {s.area
              ? t.inspector.overview.zoneCustom(zoneLabel(s))
              : t.inspector.overview.zoneByProject(s.project)}
          </b>
        </div>
        <div className="info-row">
          <span>
            <GitBranch size={13} />
            {t.inspector.overview.branch}
          </span>
          <b title={branchInfo(s).detail}>{branchInfo(s).label}</b>
        </div>
        <div className="info-row">
          <span>
            <Clock size={13} />
            {t.inspector.overview.lastActive}
          </span>
          <b>
            {date(s.updatedAt)} {time(s.updatedAt)}
          </b>
        </div>
        <button
          className="info-row info-link"
          onClick={() => copy(s.cwd ?? '')}
          disabled={!s.cwd}
          title={s.cwd ?? ''}
        >
          <span>{t.inspector.card.startPath}</span>
          <code>{shortPath(s.cwd)}</code>
          <Copy size={12} />
        </button>
        {s.workingLocation && (
          <div className="info-row">
            <span>{t.inspector.overview.workingTitle}</span>
            <code title={s.workingLocation.path}>{shortPath(s.workingLocation.path)}</code>
          </div>
        )}
      </section>
      {children.length > 0 && (
        <section className="info-group">
          <h3>{t.inspector.linkedRuns(children.length)}</h3>
          {children.map((child) => (
            <button
              key={child.id}
              className="info-row info-link"
              onClick={() => onSelect(child.id)}
            >
              <span>
                {child.relation?.kind === 'fork' ? t.inspector.fork : sessionScopeLabel(child)}
              </span>
              <b>{sessionName(child)}</b>
              <ArrowRight size={13} />
            </button>
          ))}
        </section>
      )}
      <section className="info-group">
        <h3>{t.inspector.usage.title}</h3>
        <div className="info-row">
          <span>{t.inspector.card.model}</span>
          <b>{s.model || t.inspector.usage.modelMissing}</b>
        </div>
        <div className="info-row">
          <span>{t.inspector.usage.costLabel}</span>
          <b>
            {s.cost?.usd != null
              ? `$${s.cost.usd.toLocaleString('en-US', { minimumFractionDigits: s.cost.usd < 0.01 ? 4 : 2, maximumFractionDigits: s.cost.usd < 0.01 ? 4 : 2 })}`
              : t.inspector.usage.costUnknown}
          </b>
        </div>
        <div className="info-tokens">
          <div>
            <span>{t.inspector.usage.inputTokens}</span>
            <b>{compact(s.usage.input)}</b>
          </div>
          <div>
            <span>{t.inspector.usage.outputTokens}</span>
            <b>{compact(s.usage.output)}</b>
          </div>
          <div>
            <span>{t.inspector.usage.totalTokens}</span>
            <b>{compact(s.usage.total)}</b>
          </div>
        </div>
        {s.usage.contextUsed !== null &&
          s.usage.contextWindow !== null &&
          s.usage.contextWindow > 0 && (
            <div className="info-context">
              <div>
                <span>{t.inspector.usage.contextTitle}</span>
                <b>
                  {Math.min(100, Math.round((s.usage.contextUsed / s.usage.contextWindow) * 100))}%
                </b>
              </div>
              <progress value={s.usage.contextUsed} max={s.usage.contextWindow} />
            </div>
          )}
        <p className="info-note">{t.inspector.usage.costBasis}</p>
      </section>
      <p className="info-note">
        {s.sourceKind === 'sqlite'
          ? t.inspector.source.sqlite
          : s.sourceKind === 'demo'
            ? t.inspector.source.demo
            : t.inspector.source.log}{' '}
        · {s.partial ? t.inspector.source.partial : t.inspector.source.full}
      </p>
    </div>
  );
  // Pinning belongs to the colleague: a persona is pinned when any of its runs is.
  const colleague = resident ?? s;
  const petEditor = (
    <>
      {petOpen && (
        <PetCustomizer
          key={session.id}
          provider={session.provider}
          session={session}
          onPrefs={onPrefs}
          onClose={() => setPetOpen(false)}
        />
      )}
      {deskOpen && (
        <DeskCustomizer
          key={session.id}
          session={session}
          privacy={privacy}
          onPrefs={onPrefs}
          onClose={() => setDeskOpen(false)}
        />
      )}
    </>
  );
  const zoneEditor = (
    <>
      {zoneOpen && !s.remote && !privacy && onZoneRules && (
        <ZoneEditor
          key={s.id}
          session={s}
          sessions={sessions.filter((session) => !session.remote)}
          rules={zoneRules ?? []}
          onRules={onZoneRules}
          onClose={() => setZoneOpen(false)}
        />
      )}
    </>
  );
  const personaPicker = (
    <>
      {personaRuns.length > 0 && (
        <label className="persona-run-picker">
          <span>
            {privacy ? t.inspector.persona : s.actor?.name} ·{' '}
            {t.inspector.personaRuns(personaRuns.length)}
          </span>
          <select
            aria-label={t.inspector.personaRunsLabel}
            value={s.id}
            onChange={(e) => onSelect(e.target.value)}
          >
            {personaRuns.map((run) => (
              <option value={run.id} key={run.id}>
                {sessionScopeLabel(run)} · {privacy ? t.inspector.hiddenRecord : sessionName(run)} ·{' '}
                {ago(run.updatedAt)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
  const tabBar = (
    <>
      <div className="inspector-tabs" role="tablist" aria-label={t.inspector.tabsLabel}>
        {cardTabs(s, outputsOn).map((key) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'active' : ''}
            onClick={() => setTab(key)}
          >
            {t.inspector.tabs[key]}
            {key === 'notes' &&
              (s.notes || [...members].some((id) => bookmarkMarks?.[id]?.length)) && <i />}
            {key === 'outputs' && outputs.total > 0 && (
              <span className="tab-count">{outputs.total}</span>
            )}
          </button>
        ))}
      </div>
    </>
  );
  const scrollArea = (
    <>
      <div className="inspector-scroll">
        {loadError && <div className="inline-error">{loadError}</div>}

        {privacy ? (
          <div className="privacy-placeholder">
            <Folder size={28} />
            <h3>{t.inspector.privacy.title}</h3>
            <p>{t.inspector.privacy.body}</p>
          </div>
        ) : tab === 'overview' ? (
          cardOverview
        ) : tab === 'outputs' && outputsOn ? (
          <SessionOutputs
            outputs={outputs}
            demo={demo}
            privacy={privacy}
            notify={notify}
            onAll={onOutputs}
          />
        ) : tab === 'history' || tab === 'outputs' ? (
          <Conversation
            key={s.id}
            session={s}
            notices={conversationNotices}
            older={view.older}
            loadingOlder={loadingOlder}
            onOlder={loadOlder}
            newer={view.newer}
            onLatest={() => {
              // Invalidate a response already in flight before React runs effect cleanup.
              ++detailGeneration.current;
              setView(freshConversation(session));
              setLatestRequest((n) => n + 1);
            }}
            notify={notify}
            compact
            hideProgress={!showProgress}
            openLatest={openLatest}
            writing={writing}
            onShowProgress={() => setShowProgress(true)}
            name={privacy ? undefined : sessionName(s)}
            filtersOpen={filtersOpen}
            sent={sent}
            onDismissSent={dismissSend}
            bookmarked={bookmarked}
            onBookmark={demo ? undefined : mark}
            focus={focusHere && { ...focusHere, ready: reached === focusHere.key }}
            onFocused={onFocused}
            outputs={chatOutputsOn ? chatOutputs.list : undefined}
            privacy={privacy}
            demo={demo}
            selection={selection}
            find={
              find?.id === s.id
                ? { asked: find.asked, older: demo ? undefined : findBackwards, onClose: closeFind }
                : undefined
            }
          />
        ) : (
          <div className="inspector-memory">
            <section className="notes-editor">
              <span className="eyebrow">{t.inspector.notes.eyebrow}</span>
              <h3>{t.inspector.notes.manualTitle}</h3>
              <p>{t.inspector.notes.body}</p>
              <label className="sr-only" htmlFor="notes">
                {t.inspector.notes.label}
              </label>
              <textarea
                id="notes"
                readOnly={!!s.remote}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  setNotesDirty(true);
                }}
                maxLength={12000}
                placeholder={t.inspector.notes.placeholder}
              />
              <button
                className="button primary"
                disabled={!!s.remote}
                onClick={() => patch({ notes })}
              >
                <Check size={16} />
                {t.inspector.notes.save}
              </button>
            </section>
            {onOpenBookmark && onUnbookmark && (
              <section
                className="inspector-bookmarks"
                aria-label={t.inspector.notes.bookmarksTitle}
              >
                <h3>{t.inspector.notes.bookmarksTitle}</h3>
                <p>{t.inspector.notes.bookmarksBody}</p>
                <Bookmarks
                  key={JSON.stringify([...members].sort())}
                  query=""
                  sessions={sessions}
                  sessionIds={[...members]}
                  privacy={privacy}
                  demo={demo}
                  stamp={bookmarkStamp}
                  onOpen={onOpenBookmark}
                  onRemove={onUnbookmark}
                  notify={notify}
                />
              </section>
            )}
            <button
              className={`completion-button ${s.completed ? 'checked' : ''}`}
              disabled={!!s.remote}
              onClick={() => patch({ completed: !s.completed })}
            >
              <span>{s.completed && <Check size={14} />}</span>
              <div>
                <b>{t.inspector.notes.completedTitle}</b>
                <small>{t.inspector.notes.completedBody}</small>
              </div>
            </button>
          </div>
        )}
      </div>
    </>
  );
  const handoffModal = (
    <>
      {packet && (
        <Modal title={t.inspector.handoff.title} onClose={closePacket} wide>
          <div className="handoff-intro">
            <PackageOpen size={24} />
            <div>
              <b>{t.inspector.handoff.introTitle}</b>
              <p>{t.inspector.handoff.introBody}</p>
            </div>
          </div>
          <textarea
            className="handoff-text"
            {...unsaved(packet.markdown !== written.current)}
            aria-label={t.inspector.handoff.textLabel}
            value={packet.markdown}
            onChange={(e) => setPacket({ ...packet, markdown: e.target.value })}
          />
          <div className="modal-footer">
            <span>{t.inspector.handoff.notSent}</span>
            <button
              className="button subtle"
              onClick={async () => {
                try {
                  if (await api.exportFile('agent-office-handoff.md', packet.markdown))
                    notify(t.inspector.handoff.savedFile);
                } catch (e) {
                  notify((e as Error).message);
                }
              }}
            >
              <Download size={15} />
              {t.inspector.handoff.saveFile}
            </button>
            <button className="button primary" onClick={() => copy(packet.markdown)}>
              <Copy size={15} />
              {t.inspector.handoff.copy}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
  // Moving to a new window (into or out of its own window), the card leaves its tab and unsaved
  // notes for that window: this one goes once it shows.
  const changeCardPin = (next: CardPin) => {
    if (cardOwnWindow(next) !== cardOwnWindow(cardPin))
      leaveCard({ id: session.id, tab, ...(notesDirty ? { notes } : {}) });
    onCardPin?.(next);
  };
  const endMove = () => {
    if (!moving.current) return;
    moving.current = false;
    void api.card?.('drag-end');
  };
  // Everything this session can do, from the shared list (the menu draws it, searchable).
  const briefOn = briefShown(sessionBrief, s, privacy);
  const briefPanel = useBriefPanel(
    movable ? 'drawer' : 'beside',
    !movable && !briefSettings(sessionBrief).startCollapsed,
    false,
  );
  const ownVeil = onVeil ? veil : undefined;
  // A remote Codex chat that cannot be reached is woken on the office that exported it.
  const wakes = remoteWakes(s, {
    locatable,
    sendOn: terminalSend,
    privacy,
    remoteLaunch: !!api.remoteLaunch,
    target: live,
  });
  const listed = sessionActions(t, {
    session: s,
    privacy,
    demo,
    desktop: isDesktop,
    pinned: colleague.pinned,
    ...ownVeil,
    target: locatable ? live : undefined,
    resume: howResume,
    tab,
    // The big office's card has handing over and the pin in its header; the card window not.
    surface: { head: !movable },
    offers: {
      jump: !!api.jump,
      launch: canLaunch,
      retitle: retitleShown ? retitleBlock : false,
      expand: !!onExpand,
      brief: briefOn && { open: briefPanel.open },
      outputs: outputsOn,
      zones: !!onZoneRules,
      card: onCardPin
        ? {
            pin: cardPin,
            position: !!onPositionRemember,
            positionRemembered,
            busy: windowBusy,
          }
        : undefined,
      end: !!api.builtinTerminals && !demo,
      wake: wakes,
      shell: canOpenMiniShell() && !demo && canOpenShell(s),
      handoffBusy: busy,
    },
  });
  // A narrow card keeps its name readable: header buttons fold into the menu.
  const actions = foldHead(listed, headWidth, !!onBack);
  const resumeOff = actions.find((x) => x.id === 'resume')?.off;
  /** What the card draws by itself, as the shared list has it (its menu lists the rest). */
  const drawn = (id: SessionActionId) => cardAction(actions, id);
  const handoffDrawn = drawn('handoff');
  const continueDrawn = drawn('continue');
  const forkDrawn = drawn('fork');
  const positionDrawn = drawn('card-position');
  const pinDrawn = drawn('card-pin');
  const windowDrawn = drawn('card-window');
  const shellDrawn = drawn('shell');
  const jumpDrawn = drawn('jump');
  /** The built-in terminal's session this run's agent is in, ended after main asks. */
  const endTerminal = async () => {
    const terminals = api.builtinTerminals;
    if (!terminals) return;
    try {
      const listing = await terminals.list();
      const row = listing.sessions.find(
        (r) => !r.exit && !r.asleep && r.agents.some((x) => x.id === s.id),
      );
      // Not in the list (it names the newest conversations per folder only): the terminal
      // manager, where every built-in session can be ended, opens instead.
      if (!row) {
        await terminals.manager?.();
        return notify(t.sessionActions.endMissing);
      }
      const said = await terminals.act(row.id, 'end');
      if (typeof said === 'string' && said) notify(said);
      refreshTargets();
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const runAction = (id: SessionActionId) => {
    const fail = (e: unknown) => notify((e as Error).message);
    switch (id) {
      case 'resume':
        return void resume();
      case 'wake': {
        // The card's own wake button, which asks where beside the other card actions: picking
        // bubbles stops so they show; choices already open take the keys instead.
        setRange(null);
        requestAnimationFrame(() => {
          const actionsRow = panelRef.current?.querySelector('.card-actions');
          const start = actionsRow?.querySelector<HTMLButtonElement>('[data-remote-wake]');
          if (start) return start.click();
          const host = actionsRow?.querySelector<HTMLButtonElement>('[data-remote-wake-host]');
          host?.scrollIntoView({ block: 'nearest' });
          host?.focus();
        });
        return;
      }
      case 'shell':
        return void openMiniShell({ id: s.id, cwd: s.cwd! }).catch(fail);
      case 'jump':
        return void jumpOrCopy(s.id, notify).catch(fail);
      case 'continue':
        return setLaunching('resume');
      case 'fork':
        return setLaunching('fork');
      case 'expand':
        return onExpand?.();
      case 'brief':
        return briefPanel.toggle();
      case 'tab-history':
        return setTab('history');
      case 'tab-overview':
        return setTab('overview');
      case 'tab-notes':
        return setTab('notes');
      case 'tab-outputs':
        return setTab('outputs');
      case 'reveal':
        return void api.reveal(s.id).catch(fail);
      case 'veil':
        if (ownVeil?.veil) onVeil!(ownVeil.veil.ids, !ownVeil.veil.veiled);
        return;
      case 'veil-project':
        if (ownVeil?.projectVeil?.length) onVeil!([...ownVeil.projectVeil], true);
        return;
      case 'pin':
        return onPin(colleague);
      case 'return':
        return onReturn(s.id);
      case 'archive':
        return void patch({ archived: !s.archived });
      case 'zone':
        return setZoneOpen(true);
      case 'rename':
        setRetitling(false);
        return setEditing(true);
      case 'retitle':
        return openRetitle();
      case 'pet':
        return setPetOpen(true);
      case 'desk':
        return setDeskOpen(true);
      case 'handoff':
        return void handoff();
      case 'copy-resume':
        return void api
          .resume(s.id)
          .then((value) => copy(value))
          .catch(fail);
      case 'copy-path':
        return void copy(s.cwd ?? '');
      case 'card-position':
        if (!windowBusy) onPositionRemember?.(!positionRemembered);
        return;
      case 'card-pin':
        if (!windowBusy) changeCardPin(nextCardPin(cardPin));
        return;
      case 'card-window':
        if (!windowBusy) changeCardPin(cardWindowToggle(cardPin));
        return;
      case 'end':
        return void endTerminal();
    }
  };
  /** The chat box the keys go back to once the menu closes (else the menu's button). */
  // Not while bubbles are picked (the bar takes its place and the box is out of sight).
  const composerBox = () => (panelRef.current ? cardComposerBox(panelRef.current) : null);
  const calling = state === 'attention';
  // Who picked bubbles can go to: another office colleague whose card has a chat box.
  const shareTargets = range ? handTargets(colleagues, [...members, s.id], demo) : [];
  return (
    <>
      <aside
        className="inspector inspector-card"
        aria-label={t.inspector.label}
        ref={panelRef}
        tabIndex={-1}
        // Another colleague in this card starts over: what is typed here would be gone.
        {...unsaved(
          (notesDirty && notes !== session.notes) ||
            (editing && alias !== session.alias) ||
            (retitling && titleDraft !== (s.title ?? '')),
        )}
      >
        <div
          ref={headRef}
          className="card-head"
          // In the card window, pressing the header's empty space moves it (the desktop follows
          // the cursor). In the big office the header is the window's own drag region (CSS).
          onPointerDown={(e) => {
            if (e.button !== 0 || !movable || !api.card) return;
            if ((e.target as Element).closest('button, input, form, a, .card-menu')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            moving.current = true;
            void api.card('drag-start');
          }}
          onPointerUp={endMove}
          onPointerCancel={endMove}
          onLostPointerCapture={endMove}
        >
          {onBack && (
            <button
              className="icon-btn card-back"
              aria-label={t.inspector.backToList}
              title={t.inspector.backToList}
              onClick={onBack}
            >
              <ChevronLeft size={17} />
            </button>
          )}
          <div className={`card-avatar face-${s.provider} status-${s.status}`}>
            <Sprite session={s} provider={s.provider} mood={s.status} size={36} />
          </div>
          <div className="card-title">
            {retitling ? (
              <form
                className="name-editor"
                title={t.inspector.sessionTitle.hint}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!retitleBusy) void sendTitle();
                }}
              >
                <label className="sr-only" htmlFor="session-title">
                  {t.inspector.sessionTitle.label}
                </label>
                <input
                  autoFocus
                  id="session-title"
                  value={titleDraft}
                  maxLength={SESSION_TITLE_MAX}
                  disabled={retitleBusy}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) setRetitling(false);
                  }}
                  placeholder={t.inspector.sessionTitle.placeholder}
                />
                <button
                  className="icon-btn"
                  type="submit"
                  disabled={retitleBusy}
                  aria-label={t.inspector.sessionTitle.send}
                >
                  <Check size={15} />
                </button>
                <button
                  className="icon-btn"
                  type="button"
                  disabled={retitleBusy}
                  aria-label={t.inspector.sessionTitle.cancel}
                  onClick={() => setRetitling(false)}
                >
                  <X size={15} />
                </button>
              </form>
            ) : editing ? (
              <form
                className="name-editor"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await patch({ alias });
                  setEditing(false);
                }}
              >
                <label className="sr-only" htmlFor="nickname">
                  {t.inspector.nicknameLabel}
                </label>
                <input
                  autoFocus
                  id="nickname"
                  value={alias}
                  maxLength={60}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder={t.inspector.nicknamePlaceholder}
                />
                <button className="icon-btn" type="submit" aria-label={t.inspector.saveNickname}>
                  <Check size={15} />
                </button>
              </form>
            ) : (
              <h2 title={privacy ? undefined : sessionName(s)}>
                {privacy ? t.inspector.hiddenTeammate : sessionName(s)}
                {!privacy && <small> · {s.area ? s.area.name : s.project}</small>}
              </h2>
            )}
            <span className={`card-status ${calling ? 'is-calling' : ''}`}>
              <i style={{ background: MOODS[s.status].color }} />
              {MOODS[s.status].label} · {ago(s.updatedAt)}
              {colleague.pinned && <Pin size={10} />}
            </span>
          </div>
          <div className="card-head-tools">
            {handoffDrawn && (
              <button
                className="icon-btn"
                aria-label={busy ? t.inspector.gathering : t.inspector.packHandoff}
                data-tip={handoffDrawn.off ?? t.inspector.packHandoff}
                disabled={!!handoffDrawn.off}
                onClick={handoff}
              >
                <PackageOpen size={15} />
              </button>
            )}
            {drawn('pin') && (
              <button
                className={`icon-btn ${colleague.pinned ? 'gold' : ''}`}
                aria-label={colleague.pinned ? t.inspector.unpin : t.inspector.pin}
                aria-pressed={colleague.pinned}
                data-tip={colleague.pinned ? t.inspector.unpin : t.inspector.pinTitle}
                onClick={() => onPin(colleague)}
              >
                <Pin size={15} />
              </button>
            )}
            {onPositionRemember && positionDrawn && (
              <button
                className={`icon-btn ${positionRemembered ? 'is-on' : ''}`}
                aria-label={t.inspector.card.rememberPosition}
                aria-pressed={positionRemembered}
                data-tip={
                  positionDrawn.off ??
                  (positionRemembered ? t.inspector.card.positionOn : t.inspector.card.positionOff)
                }
                disabled={!!positionDrawn.off}
                onClick={() => onPositionRemember(!positionRemembered)}
              >
                <MapPin size={15} />
              </button>
            )}
            {pinDrawn && (
              <button
                className={`icon-btn card-pin ${cardPin !== 'off' ? 'is-on' : ''} ${cardPin === 'top' ? 'is-top' : ''}`}
                aria-label={t.inspector.card.pinLabel(
                  t.inspector.card.pinStates[cardPin],
                  t.inspector.card.pinStates[nextCardPin(cardPin)],
                )}
                aria-pressed={cardPin !== 'off'}
                data-pin={cardPin}
                data-tip={
                  pinDrawn.off ??
                  `${t.inspector.card.pinStates[cardPin]} → ${
                    t.inspector.card.pinStates[nextCardPin(cardPin)]
                  } · ${t.inspector.card.pinHints[cardPin]}`
                }
                disabled={!!pinDrawn.off}
                onClick={() => changeCardPin(nextCardPin(cardPin))}
              >
                <CardPinIcon pin={cardPin} />
              </button>
            )}
            {windowDrawn && (
              <button
                className={`icon-btn card-own-window ${cardOwnWindow(cardPin) ? 'is-on' : ''}`}
                aria-label={t.inspector.card.windowLabel(
                  t.inspector.card.pinStates[cardPin],
                  t.inspector.card.pinStates[cardWindowToggle(cardPin)],
                )}
                aria-pressed={cardOwnWindow(cardPin)}
                data-tip={
                  windowDrawn.off ??
                  `${t.inspector.card.pinStates[cardPin]} → ${
                    t.inspector.card.pinStates[cardWindowToggle(cardPin)]
                  } · ${t.inspector.card.pinHints[cardWindowToggle(cardPin)]}`
                }
                disabled={!!windowDrawn.off}
                onClick={() => changeCardPin(cardWindowToggle(cardPin))}
              >
                <AppWindow size={15} />
              </button>
            )}
            {drawn('brief') && (
              <BriefToggle placement={movable ? 'drawer' : 'beside'} settings={sessionBrief} />
            )}
            {drawn('expand') && (
              <button
                className="icon-btn"
                aria-label={t.inspector.expand}
                data-tip={t.inspector.expandTitle}
                onClick={onExpand}
              >
                <Maximize2 size={15} />
              </button>
            )}
            <CardMenu
              label={t.inspector.card.more}
              className="session-actions"
              returnFocus={composerBox}
            >
              {(close) => (
                // While bubbles are picked their bar hides the action row: its actions are listed.
                <SessionActionsMenu
                  actions={cardMenuActions(actions, { rowHidden: !!range })}
                  onRun={runAction}
                  close={close}
                />
              )}
            </CardMenu>
            <button
              className="icon-btn"
              aria-label={t.inspector.close}
              title={t.inspector.closeTitle}
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </div>
        {s.remote && (
          <p className="remote-source" role="status">
            {s.remote.send ? t.federation.remoteOffice : t.federation.readOnly} ·{' '}
            {privacy ? t.inspector.hiddenTeammate : s.remote.label}
            {s.remote.stale && (
              <>
                {' '}
                · {t.federation.stale} ({ago(s.remote.receivedAt)})
              </>
            )}
            {!privacy && s.remote.tags.length > 0 && <> · {s.remote.tags.join(' · ')}</>}
            <br />
            {s.remote.conversation
              ? s.remote.send
                ? t.federation.remoteChat
                : t.federation.recentOnly
              : t.federation.summaryOnly}
          </p>
        )}
        {petEditor}
        {zoneEditor}
        {personaPicker}
        {!privacy && (
          <div className="card-recent">
            <ArtifactCards
              id={s.id}
              urls={s.artifacts}
              demo={demo}
              privacy={privacy}
              notify={notify}
              variant="list"
            />
          </div>
        )}
        <div className="card-tabs-row">
          {tabBar}
          {tab === 'history' && !privacy && (
            <button
              className={`card-filter-button card-find-button ${find ? 'active' : ''}`}
              aria-label={t.conversation.find.label}
              aria-expanded={!!find}
              data-tip={t.conversation.find.openTip(isMac ? '⌘F' : 'Ctrl+F')}
              onClick={() => (find ? closeFind() : openFind())}
            >
              <Search size={14} />
            </button>
          )}
          {tab === 'history' && (
            <button
              className={`card-filter-button ${filtersOpen ? 'active' : ''}`}
              aria-label={t.inspector.card.filters}
              aria-expanded={filtersOpen}
              data-tip={t.inspector.card.filters}
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <ListFilter size={14} />
            </button>
          )}
          {tab === 'history' && (
            <label className="card-progress-switch">
              <span>{t.inspector.card.progress}</span>
              <input
                type="checkbox"
                role="switch"
                aria-label={t.inspector.card.progressLabel}
                checked={showProgress}
                onChange={(e) => {
                  setShowProgress(e.target.checked);
                  try {
                    localStorage.setItem('office:card-progress', e.target.checked ? 'on' : 'off');
                  } catch {
                    // Remembering is a convenience.
                  }
                }}
              />
            </label>
          )}
        </div>
        {scrollArea}
        {/* While bubbles are picked, their bar stands where the chat box is; the box stays as it
            was underneath (a draft, a send under way) and is back once picking stops. */}
        <div className={`card-composer${range ? ' is-picking' : ''}`}>
          {range && (
            <BubbleShareBar
              bubbles={picked}
              waiting={range.start === range.end}
              finding={find?.id === s.id}
              from={sessionName(s)}
              targets={shareTargets}
              handBlock={
                // A browser has no chat boxes; the desktop app, once typing is turned on.
                !api.send
                  ? t.conversation.share.noTargets
                  : !terminalSend
                    ? t.conversation.share.handOff
                    : !shareTargets.length
                      ? t.conversation.share.noTargets
                      : ''
              }
              demo={demo}
              notify={notify}
              onHanded={onHandTo ?? onSelect}
              onDone={stopPicking}
            />
          )}
          {/* What a calling colleague asks, answerable here where the desktop app sees it. */}
          {calling && !privacy && !s.remote && (
            <div className="card-request">
              <RequestCard
                session={s}
                target={live}
                notify={notify}
                demo={demo}
                onAnswerable={setAnswersHere}
              />
            </div>
          )}
          <div className="card-actions">
            {/* A remote Codex chat that cannot be reached can be woken on the office that exported
                it; any other remote colleague keeps the disabled resume button (no local launch). */}
            {wakes ? (
              <RemoteWake key={s.id} id={s.id} notify={notify} refresh={refreshTargets} />
            ) : (
              <button
                className={`card-action ${calling ? 'primary' : ''}`}
                // Whether it can run, and why not, is the menu's rule for the same action.
                disabled={!!resumeOff}
                title={resumeOff}
                onClick={resume}
              >
                <Terminal size={13} />
                {resumeLabel}
              </button>
            )}
            {live && jumpDrawn && (
              <button
                className="card-action"
                disabled={!!jumpDrawn.off}
                title={jumpDrawn.off}
                onClick={() => void jumpOrCopy(s.id, notify).catch((e) => notify(e.message))}
              >
                <Terminal size={13} />
                {t.terminal.jumpTo(focusName(live))}
              </button>
            )}
            {/* Continuing in a terminal, unless the main action already does (it opens the sheet)
                or the conversation runs where the main action goes (continuing it again only
                says it is open). A fork is always offered: it never touches the original. */}
            {continueDrawn && (
              <button
                className="card-action"
                data-solid
                disabled={!!continueDrawn.off}
                title={continueDrawn.off}
                onClick={() => setLaunching('resume')}
              >
                <Terminal size={13} />
                {t.launchSheet.cardContinue}
              </button>
            )}
            {forkDrawn && (
              <button
                className="card-action"
                data-solid
                disabled={!!forkDrawn.off}
                title={forkDrawn.off}
                onClick={() => setLaunching('fork')}
              >
                <GitFork size={13} />
                {t.launchSheet.cardFork}
              </button>
            )}
            {launching && canLaunch && (
              <LaunchSheet
                key={s.id + launching}
                entry={{ from: 'card', session: s, kind: launching }}
                privacy={privacy}
                notify={notify}
                onClose={() => setLaunching(null)}
              />
            )}
            {shellDrawn && (
              <CardShellButton
                session={s}
                privacy={privacy}
                demo={demo}
                notify={notify}
                off={shellDrawn.off}
              />
            )}
            {/* Nothing to answer here (no question, plan or prompt read): it happens where it runs. */}
            {calling && !openRequest(s) && (
              <span className="card-calling-note">{t.inspector.card.callingNote}</span>
            )}
          </div>
          {/* Always open to writing where a terminal can exist; the send checks again. */}
          {locatable && api.send ? (
            <TerminalSend
              key={s.id}
              draftKey={replyDraftKey(s.id, demo)}
              chat
              target={live}
              onRefresh={refreshTargets}
              remoteOffice={
                s.remote ? (privacy ? t.federation.remoteOffice : s.remote.label) : undefined
              }
              enabled={terminalSend}
              privacy={privacy}
              answersHere={answersHere && calling && !privacy && !s.remote}
              onJump={!s.remote && api.jump ? () => void resume() : undefined}
              // What sits in its terminal input box: shown here and sent as is on request.
              draftPreview={
                !s.remote && !demo && api.composerDraft
                  ? {
                      id: s.id,
                      notify,
                      onSubmitted: (text, startedAt, logical) => {
                        markSent(s.id);
                        // A slash command runs; it is not recorded as a request to wait for.
                        if ((logical ?? text).trimStart().startsWith('/')) return;
                        // The text as typed when the screen could tell; else as read off the
                        // box, whose wrapping may split words (matched loosely, see pendingSends).
                        if (logical !== undefined) remember(s.id, logical, startedAt);
                        else remember(s.id, text, startedAt, 0, { wrapped: true });
                      },
                    }
                  : undefined
              }
              onSend={async (text, replaceDraft, allowPartialDraft, images, exactDraft) => {
                const id = s.id;
                const startedAt = Date.now();
                const result = await sendFollowUp(
                  id,
                  text,
                  replaceDraft,
                  notify,
                  allowPartialDraft,
                  images,
                  exactDraft,
                );
                if (result.status === 'sent') {
                  markSent(id);
                  remember(id, text, startedAt, images?.length ?? 0, {
                    unrecorded: result.unrecorded,
                  });
                }
                return result;
              }}
            />
          ) : (
            // In a browser nothing is typed into terminals: no note about it either.
            api.send && (
              <p className="terminal-send-hint">
                <Terminal size={12} />
                {t.inspector.card.noTarget}
              </p>
            )
          )}
        </div>
      </aside>
      {handoffModal}
    </>
  );
}
