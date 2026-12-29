import {
  Fragment,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MessageMarkdown } from './MessageMarkdown';
import { FilesHere } from './WebLink';
import {
  ChevronDown,
  Check,
  Copy,
  Terminal,
  Clock3,
  MessageSquare,
  ArrowDown,
  Bookmark,
  BookmarkCheck,
  ListChecks,
} from 'lucide-react';
import type {
  OfficeEvent,
  OfficeNotice,
  Session,
  SessionDetail,
  SessionOutput,
} from '../shared/types';
import { CHIPS_AT_END, placeOutputChips } from '../shared/outputs';
import { OutputChips } from './Outputs';
import { BubbleMenu } from './BubbleMenu';
import { isRemoteId } from '../shared/federation';
import { clipMarkdown } from '../shared/activity';
import { eventText } from '../shared/agent-messages';
import { PROVIDERS } from '../shared/types';
import {
  conversationGroups,
  conversationKind,
  loadedConversation,
  messageShown,
  CONVERSATION_LABELS,
  type ConversationFilter,
} from '../shared/conversation';
import { findEntries, sameSpot, type FindEntry, type FindSpot } from '../shared/conversation-find';
import type { FindOlder } from '../lib/useFindBack';
import {
  bubbleSpeaker,
  pickInRange,
  rangeIds,
  startRange,
  type BubbleRange,
  type SharedBubble,
  type SpeakerLabels,
} from '../shared/bubble-share';
import { time, date } from '../lib/format';
import { writeClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { intlLocale } from '../shared/i18n';
import { expandedNow, latestMessageId, messageFold } from '../shared/latest-expand';
import { ownKeys, reconcileLive, type LiveBubble, type LiveReply } from '../shared/live-reply';
import { useHeldText } from '../lib/useHeldText';
import { drawnMatches, liveRange } from '../lib/find-marks';
import { api } from '../lib/api';
import { ConversationFind } from './ConversationFind';
const NOTHING_PICKED: SharedBubble[] = [];
const NO_ENTRIES: FindEntry[] = [];
/** Kept clear under a found match: the "new entries" button sits there. */
const FIND_FOOT = 44;
const NO_BUBBLES: LiveBubble[] = [];
/** Scrolls the boxes a match sits in sideways (a long line of code, a wide table) to show it. */
function showAcross(range: Range, scroller: Element) {
  for (
    let box = range.startContainer.parentElement;
    box && box !== scroller;
    box = box.parentElement
  ) {
    if (box.scrollWidth <= box.clientWidth || getComputedStyle(box).overflowX === 'visible')
      continue;
    const at = range.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (at.left < view.left || at.right > view.right)
      box.scrollLeft += at.left - view.left - Math.max(0, view.width - at.width) / 2;
  }
}
function Message({
  event,
  speakers,
  notify,
  expanded,
  onExpand,
  latest = false,
  openLatest = false,
  group,
  marked = false,
  onMark,
  focused = false,
  continued = false,
  onStartHere,
  onMenu,
  pick,
  writing = false,
}: {
  event: OfficeEvent;
  /** What the bubbles call each side (the copy's speaker lines read the same). */
  speakers: SpeakerLabels;
  notify: (s: string) => void;
  /** The person's own toggle (true: opened, false: folded); absent: the default below. */
  expanded: boolean | undefined;
  onExpand: (open: boolean) => void;
  /** The newest message, which starts open when `openLatest` (a very long one folds longer). */
  latest?: boolean;
  openLatest?: boolean;
  /** Set on a message shown on its own: where the reading position is kept. */
  group?: string;
  /** The message is bookmarked; `onMark` (absent where nothing is kept) toggles it. */
  marked?: boolean;
  onMark?: (on: boolean) => void;
  /** Just opened from its bookmark. */
  focused?: boolean;
  /** Follows a message from the same side and kind: who and when only show on hover. */
  continued?: boolean;
  /** "Select from here" (#377): a hover button, and in the right-click menu (`onMenu`). */
  onStartHere?: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
  /**
   * Bubbles are being picked: whether this one is in the run or starts it, and picking it (any
   * click on the bubble, Shift+click too, moves the run's end here).
   */
  pick?: { picked: boolean; start: boolean; onPick: () => void };
  /** Still being written: not in the record yet, so only its text so far can be taken. */
  writing?: boolean;
}) {
  const { t } = useI18n();
  const work = event.kind === 'tool' || event.kind === 'result';
  const limit = work ? 200 : 300;
  // Folded at about `limit` characters (never through a link); "more" only if anything is left.
  const { command, line, body } = messageShown(event);
  const fold = messageFold({
    latest,
    enabled: openLatest,
    length: body.length,
    baseLimit: limit,
  });
  const folded = clipMarkdown(body, fold.limit, fold.lines);
  const long = folded !== body;
  const isOpen = expandedNow(expanded, fold);
  const box = useRef<HTMLDivElement>(null);
  const text = useHeldText(isOpen || !long ? body : folded, writing, box);
  const label = bubbleSpeaker(event.kind, speakers, event.agent?.from);
  return (
    <article
      className={`conversation-message message-${event.kind} category-${conversationKind(event)}${marked ? ' is-bookmarked' : ''}${focused ? ' is-focused' : ''}${continued ? ' is-continued' : ''}${pick ? ' is-pickable' : ''}${pick?.picked ? ' is-picked' : ''}${pick?.start ? ' is-pick-start' : ''}${writing ? ' message-writing' : ''}`}
      aria-busy={writing || undefined}
      data-message-category={conversationKind(event)}
      data-group-id={group}
      data-event-id={event.id}
      // While picking, a click anywhere on the bubble picks it: no link opens, no button runs.
      onClickCapture={
        pick &&
        ((e) => {
          e.preventDefault();
          e.stopPropagation();
          pick.onPick();
        })
      }
      onContextMenu={
        onMenu &&
        ((e) => {
          // A link, or text chosen in this bubble, keeps the system's own menu (open, copy).
          if ((e.target as Element).closest('a[href]')) return;
          const chosen = window.getSelection();
          if (
            chosen &&
            !chosen.isCollapsed &&
            chosen.toString().trim() &&
            chosen.containsNode(e.currentTarget, true)
          )
            return;
          e.preventDefault();
          onMenu({ x: e.clientX, y: e.clientY });
        })
      }
    >
      {pick && (
        <button
          type="button"
          className="bubble-pick"
          aria-pressed={pick.picked}
          aria-label={
            pick.start
              ? `${t.conversation.share.pick} · ${t.conversation.share.start}`
              : t.conversation.share.pick
          }
        >
          {pick.picked && <Check size={11} strokeWidth={3} />}
          {pick.start && <span className="bubble-pick-start">{t.conversation.share.start}</span>}
        </button>
      )}
      <div className="message-meta">
        <b>{label}</b>
        {/* An agent message's own label already says what it is. */}
        {event.kind !== 'agent' && (
          <span className={`message-category category-${conversationKind(event)}`}>
            {writing ? t.conversation.writing : CONVERSATION_LABELS[conversationKind(event)]}
          </span>
        )}
        <time title={date(event.at)}>{time(event.at)}</time>
        <button
          aria-label={t.conversation.copyMessage}
          onClick={() =>
            writeClipboard(eventText(event))
              .then(() => notify(t.conversation.copied))
              .catch(() => notify(t.conversation.copyFailed))
          }
        >
          <Copy size={12} />
        </button>
        {onStartHere && !pick && (
          <button
            className="message-start-here"
            aria-label={t.conversation.share.startHere}
            title={t.conversation.share.startHere}
            onClick={onStartHere}
          >
            <ListChecks size={12} />
          </button>
        )}
        {onMark && event.kind !== 'lifecycle' && (
          <button
            className={`message-bookmark ${marked ? 'is-on' : ''}`}
            aria-pressed={marked}
            aria-label={marked ? t.conversation.unbookmark : t.conversation.bookmark}
            title={marked ? t.conversation.unbookmark : t.conversation.bookmark}
            onClick={() => onMark(!marked)}
          >
            {marked ? <BookmarkCheck size={12} /> : <Bookmark size={12} />}
          </button>
        )}
      </div>
      <div className="message-bubble">
        {event.excerpt && (
          <small
            className="retained-excerpt"
            title={isRemoteId(event.id) ? t.federation.excerptTitle : t.conversation.excerptTitle}
          >
            {isRemoteId(event.id) ? t.federation.excerpt : t.conversation.excerpt}
          </small>
        )}
        <div className="message-text" ref={box}>
          {command && (
            <code className="message-command" title={command}>
              {command}
            </code>
          )}
          {line && (
            <p className={`message-agent-line${expanded ? ' is-open' : ''}`} title={line}>
              {line}
            </p>
          )}
          {text && (
            <FilesHere.Provider value={!isRemoteId(event.id)}>
              <MessageMarkdown text={text} notify={notify} />
            </FilesHere.Provider>
          )}
        </div>
        {long && (
          <button
            className="message-expand"
            aria-expanded={isOpen}
            onClick={() => onExpand(!isOpen)}
          >
            {isOpen
              ? t.conversation.showLess
              : t.conversation.showMore(body.length.toLocaleString(intlLocale()))}
            <ChevronDown size={13} />
          </button>
        )}
      </div>
    </article>
  );
}
export function Conversation({
  session,
  notices,
  notify,
  older = false,
  loadingOlder = false,
  onOlder,
  newer = false,
  onLatest,
  bookmarked = [],
  onBookmark,
  focus,
  onFocused,
  compact = false,
  hideProgress = false,
  onShowProgress,
  name,
  filtersOpen,
  sent = [],
  onDismissSent,
  outputs,
  privacy = false,
  demo = false,
  selection,
  openLatest = false,
  writing,
  find,
}: {
  session: Session;
  notices: OfficeNotice[];
  notify: (s: string) => void;
  /** Older messages wait to be read: `onOlder` reads the page before the first one. */
  older?: boolean;
  loadingOlder?: boolean;
  onOlder?: () => void;
  newer?: boolean;
  onLatest?: () => void;
  /** Ids of the bookmarked messages; `onBookmark` (absent where nothing is kept) toggles one. */
  bookmarked?: string[];
  onBookmark?: (eventId: string, on: boolean) => void;
  /** A message to bring into view and mark for a moment (a bookmark being opened). */
  focus?: { eventId: string; at: number; key: number; ready: boolean } | null;
  /** The focused message was brought into view (or found missing): the opening is done. */
  onFocused?: () => void;
  /** The card's chat: filters fold behind a small button, the range note goes away. */
  compact?: boolean;
  /** Progress notes left out of the whole conversation (the card's switch). */
  hideProgress?: boolean;
  /** A bookmarked progress note is being opened while they are left out: show them again. */
  onShowProgress?: () => void;
  /** Who answers, as the office calls them (the card's chat); else the tool's name. */
  name?: string;
  /** The card opens its filters from a button beside its tabs. */
  filtersOpen?: boolean;
  /**
   * What the person just sent that the record does not show yet (a busy Claude reads queued
   * input only when it gets to it): drawn as their own bubbles, marked as waiting.
   */
  sent?: {
    id: string;
    text: string;
    at: number;
    images?: number;
    unrecorded?: boolean;
    restored?: boolean;
  }[];
  /** Hides a temporary local receipt only; never cancels a submitted message. */
  onDismissSent?: (id: string) => void;
  /**
   * This conversation's outputs (#358), drawn as a chip row under the message that made them
   * (`placeOutputChips`); absent where the chat shows none.
   */
  outputs?: SessionOutput[];
  privacy?: boolean;
  demo?: boolean;
  /** The newest message reads open (Settings: "latest message open"); older ones stay folded. */
  openLatest?: boolean;
  /** What the agent is writing now, before the record has it (`reconcileLive`). */
  writing?: LiveReply[];
  /**
   * Picking a run of bubbles to copy or hand on (#377), held by the card: `range` while picking,
   * `onRange` to start, move or stop it, `onPicked` told the run's bubbles as shown (the kinds
   * the filters, the tool switch and the progress switch leave out are never in it).
   */
  selection?: {
    range: BubbleRange | null;
    onRange: (range: BubbleRange | null) => void;
    onPicked: (bubbles: SharedBubble[]) => void;
  };
  /**
   * The find row is open (#576), held by the card: `asked` changes each time it is asked for, and
   * `older` reads back for a page that holds the words, showing nothing before one does.
   */
  find?: {
    asked: number;
    older?: FindOlder;
    onClose: () => void;
  };
}) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [count, setCount] = useState(24);
  const [newBelow, setNewBelow] = useState(false);
  const [filter, setFilter] = useState<ConversationFilter>('all');
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const [tools, setTools] = useState(false);
  // The person's own toggles; a message without one follows the default (the newest reads open).
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  const events = useMemo(
    () => loadedConversation(session.events, notices, { provider: session.provider, older, newer }),
    [session.events, notices, older, newer, session.provider],
  );
  // Replies being written, less what the record already shows. The message of the record that
  // takes a live bubble's place keeps that bubble's key: the same element goes on, so nothing
  // blinks or jumps and a selection stays. Kept for as long as the conversation is open.
  const live = useMemo(() => reconcileLive(writing, session.events), [writing, session.events]);
  const bubbles = newer || filter !== 'all' ? NO_BUBBLES : live.bubbles;
  const drawnLive = useRef(new Set<string>());
  const liveKeys = useRef(new Map<string, string>());
  for (const b of bubbles) drawnLive.current.add(b.key);
  liveKeys.current = ownKeys(liveKeys.current, writing, live, drawnLive.current);
  const keyOf = (id: string) => liveKeys.current.get(id) ?? id;
  useEffect(() => {
    const ids = new Set(events.map((e) => keyOf(e.id)));
    setExpanded((old) => {
      const kept = new Map([...old].filter(([id]) => ids.has(id) || drawnLive.current.has(id)));
      return kept.size === old.size ? old : kept;
    });
  }, [events]);
  const counts = Object.fromEntries(
    ['request', 'progress', 'reply', 'message', 'agent', 'work'].map((kind) => [
      kind,
      events.filter((e) => conversationKind(e) === kind).length,
    ]),
  );
  const view = useMemo(() => ({ filter, tools, hideProgress }), [filter, tools, hideProgress]);
  const groups = useMemo(() => conversationGroups(events, view), [events, view]);
  // The match finding is at stays drawn, however many messages come in below it.
  const current = useRef<FindSpot | null>(null);
  const reachOf = (key: string | undefined) => {
    const at = key ? groups.findIndex((g) => g.events.some((e) => keyOf(e.id) === key)) : -1;
    return at < 0 ? 0 : groups.length - at;
  };
  const reach = reachOf(current.current?.key);
  if (reach > count) setCount(reach);
  const shown = useMemo(() => groups.slice(-count), [groups, count]);
  // What is drawn: the record's, then what is still being written.
  const rows: ((typeof shown)[number] & { writing?: boolean })[] = [
    ...shown,
    ...bubbles.map((b) => ({
      id: b.key,
      events: [{ id: b.key, kind: 'assistant' as const, at: b.at, text: b.text, sourceRef: '' }],
      work: false,
      writing: true,
    })),
  ];
  const speakers = useMemo<SpeakerLabels>(
    () => ({
      you: t.conversation.you,
      name: name ?? PROVIDERS[session.provider].name,
      agent: t.conversation.agentFrom,
      tool: t.conversation.toolUse,
      result: t.conversation.toolResult,
      other: t.conversation.progressUpdate,
    }),
    [t, name, session.provider],
  );
  // The bubbles being picked (#377): the run between its start and end among those shown, each
  // as its bubble names who spoke. The card hears of every change, before it is drawn.
  const range = selection?.range ?? null;
  const shownEvents = useMemo(() => {
    const seen = new Set<string>();
    return shown.flatMap((g) => g.events).filter((e) => !seen.has(e.id) && !!seen.add(e.id));
  }, [shown]);
  const pickedIds = useMemo(
    () =>
      new Set(
        rangeIds(
          shownEvents.map((e) => e.id),
          range,
        ),
      ),
    [shownEvents, range],
  );
  const picked = useMemo(
    () =>
      range
        ? shownEvents
            .filter((e) => pickedIds.has(e.id))
            .map((e) => ({
              speaker: bubbleSpeaker(e.kind, speakers, e.agent?.from),
              text: eventText(e),
            }))
        : NOTHING_PICKED,
    [range, shownEvents, pickedIds, speakers],
  );
  // Told only when the run reads differently: the card hands new notices each render, and
  // telling it every time would draw the card again and again.
  const onPicked = selection?.onPicked;
  const told = useRef<SharedBubble[]>(NOTHING_PICKED);
  useLayoutEffect(() => {
    const before = told.current;
    if (
      before.length === picked.length &&
      before.every((b, i) => b.speaker === picked[i].speaker && b.text === picked[i].text)
    )
      return;
    told.current = picked;
    onPicked?.(picked);
  }, [onPicked, picked]);
  const [menu, setMenu] = useState<{ x: number; y: number; event: OfficeEvent } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Under the reply that made them; not among only the requests or progress notes.
  const chips = useMemo(
    () =>
      outputs?.length && (filter === 'all' || filter === 'reply')
        ? placeOutputChips(events, groups, outputs, { older, newer })
        : new Map<string, SessionOutput[]>(),
    [events, groups, outputs, filter, older, newer],
  );
  const chipRow = (key: string) => {
    const row = chips.get(key);
    return row?.length ? (
      <OutputChips outputs={row} privacy={privacy} demo={demo} notify={notify} />
    ) : null;
  };
  // In the card's chat a run from the same side and kind reads as one, like a messenger: only
  // its first message says who and when. A long pause, or a new day, gets a time line between.
  const runs = useMemo(() => {
    const info = new Map<string, { continued: boolean; pause: number | null }>();
    if (!compact) return info;
    let prev: { side: string; kind: string; at: number } | null = null;
    for (const g of shown) {
      const e = g.events[0];
      const pause =
        prev &&
        (e.at - prev.at >= 15 * 60_000 ||
          new Date(e.at).toDateString() !== new Date(prev.at).toDateString())
          ? e.at
          : null;
      if (g.work) {
        // Folded work sits inside a run without breaking it.
        info.set(g.id, { continued: false, pause });
        // After a pause the next message starts afresh.
        if (pause) prev = null;
        else if (prev) prev.at = g.events.at(-1)!.at;
        continue;
      }
      const side =
        e.kind === 'user'
          ? 'you'
          : e.kind === 'agent'
            ? `agent:${e.agent?.from ?? ''}`
            : e.kind === 'lifecycle'
              ? 'system'
              : 'agent';
      const kind = conversationKind(e);
      info.set(g.id, {
        continued: !pause && !!prev && prev.side === side && prev.kind === kind,
        pause,
      });
      prev = { side, kind, at: e.at };
    }
    return info;
  }, [compact, shown]);
  const pauseLabel = (at: number) =>
    new Date(at).toDateString() === new Date().toDateString()
      ? time(at)
      : `${date(at)} ${time(at)}`;
  const toggleMessage = (id: string, open: boolean) =>
    setExpanded((old) => new Map(old).set(id, open));
  // Only the real end of the conversation has a newest message (not a page read back in time).
  const latestId = useMemo(
    () => (newer ? null : latestMessageId(shown.filter((g) => !g.work).map((g) => g.events[0]))),
    [shown, newer],
  );
  const lastEvent = groups.at(-1)?.events.at(-1)?.id;
  const last = `${bubbles.at(-1)?.key ?? (lastEvent && keyOf(lastEvent))}:${sent.length}`;
  // A delayed scroll event belongs to us only while it still matches the position we set.
  // Time-based grace periods also swallow the person's first wheel/keyboard input.
  const programmaticTop = useRef<number | null>(null);
  const programmaticHeight = useRef(0);
  const moveScroll = (scroller: Element, top: number) => {
    scroller.scrollTop = top;
    programmaticTop.current = scroller.scrollTop;
    programmaticHeight.current = scroller.scrollHeight;
  };
  const scrollBottom = () => {
    const scroller = root.current?.closest('.inspector-scroll');
    if (!scroller) return;
    if (filterRef.current === 'all') {
      moveScroll(scroller, scroller.scrollHeight);
      return;
    }
    const messages = root.current?.querySelectorAll('.conversation-message');
    const lastMessage = messages?.[messages.length - 1];
    // The sticky filters cover the top; folded away (the card's chat), nothing does.
    // The filter row covers the top while open (the card's folded filters cover nothing).
    const toolbar = root.current?.querySelector('.conversation-toolbar');
    if (lastMessage)
      moveScroll(
        scroller,
        scroller.scrollTop +
          lastMessage.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top -
          (toolbar?.getBoundingClientRect().height ?? 0) -
          12,
      );
  };
  // Finding is at a match: new messages come in below without moving to them.
  const holding = useRef(false);
  /** The conversation followed its end when finding took over, and nobody has moved it since. */
  const stayed = useRef(false);
  const following = () => follow.current && !holding.current;
  // Showing older messages keeps the one the person was reading where it was.
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const keepPosition = () => {
    const scroller = root.current?.closest('.inspector-scroll');
    const top = scroller?.getBoundingClientRect().top ?? 0;
    const el = Array.from(
      root.current?.querySelectorAll<HTMLElement>('[data-group-id]') ?? [],
    ).find((el) => el.getBoundingClientRect().bottom > top);
    anchor.current = el ? { id: el.dataset.groupId!, top: el.getBoundingClientRect().top } : null;
  };
  /** The person goes to the end of what is shown: no place is kept. */
  const followEnd = () => {
    follow.current = true;
    holding.current = false;
    landing.current = null;
    anchor.current = null;
    setNewBelow(false);
  };
  /** To the newest (sent something, asked for it), also when it was let go of to read far back. */
  const toNewest = () => {
    followEnd();
    if (newer) onLatest?.();
  };
  const restorePosition = () => {
    const a = anchor.current;
    const scroller = root.current?.closest('.inspector-scroll');
    const el =
      a && root.current?.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(a.id)}"]`);
    if (!a || !el || !scroller) return;
    const moved = el.getBoundingClientRect().top - a.top;
    if (!moved) return;
    moveScroll(scroller, scroller.scrollTop + moved);
    a.top = el.getBoundingClientRect().top;
  };
  // A found message that just folded opens again first: until then the page is too short to keep
  // the position. Finding also folds the message it leaves: neither moves what is kept.
  const refolding = useRef(false);
  useLayoutEffect(() => {
    if (!unfold()) restorePosition();
  }, [groups, count]);
  useLayoutEffect(() => {
    if (!refolding.current) return;
    refolding.current = false;
    restorePosition();
  }, [expanded]);
  // Something the person just sent: follow it to the bottom.
  const sentCount = sent.length;
  const sentBefore = useRef(sentCount);
  useEffect(() => {
    if (sentCount > sentBefore.current) {
      toNewest();
      requestAnimationFrame(() => scrollBottom());
    }
    sentBefore.current = sentCount;
  }, [sentCount]);
  const canShowOlder = groups.length > count || older;
  const showOlder = () => {
    follow.current = false;
    keepPosition();
    // Shown ones first; the page before them once fewer than a step remain.
    if (groups.length - count < 24 && older) onOlder?.();
    setCount((previous) => previous + 24);
  };
  // Scrolling up to the top brings the earlier conversation in by itself (the button stays for
  // the keyboard and as the sign that there is more).
  // When the "earlier" button comes into view (scrolled up to it), the earlier part comes in by
  // itself — one step at a time: the page in flight and the kept position settle first.
  const olderButton = useRef<HTMLButtonElement>(null);
  const loadedAt = useRef(0);
  const topTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only after the person has scrolled: opening the card never reads further back by itself.
  const scrolledByPerson = useRef(false);
  const reachTop = useEffectEvent(() => {
    if (topTimer.current) clearTimeout(topTimer.current);
    topTimer.current = null;
    if (!scrolledByPerson.current || !canShowOlder || loadingOlder) return;
    const button = olderButton.current;
    const scroller = root.current?.closest('.inspector-scroll');
    if (!button || !scroller) return;
    const bounds = button.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    if (bounds.bottom < viewport.top - 400 || bounds.top > viewport.bottom) return;
    const wait = 800 - (performance.now() - loadedAt.current);
    if (wait > 0) {
      topTimer.current = setTimeout(() => reachTop(), wait + 20);
      return;
    }
    loadedAt.current = performance.now();
    showOlder();
  });
  // Still at the top once a page settled or the pause passed (the observer only tells changes):
  // look again, so staying up there keeps reading back.
  useEffect(() => {
    reachTop();
    return () => {
      if (topTimer.current) clearTimeout(topTimer.current);
      topTimer.current = null;
    };
  }, [loadingOlder, count, groups.length, canShowOlder, session.events[0]?.id]);
  useEffect(() => {
    const button = olderButton.current;
    const scroller = root.current?.closest('.inspector-scroll');
    if (!button || !scroller) return;
    const seen = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && reachTop(),
      { root: scroller, rootMargin: '400px 0px 0px 0px' },
    );
    seen.observe(button);
    return () => seen.disconnect();
  }, [canShowOlder]);
  useEffect(() => {
    const scroller = root.current?.closest('.inspector-scroll');
    if (!scroller) return;
    const onScroll = () => {
      const expected = programmaticTop.current;
      if (expected !== null && Math.abs(scroller.scrollTop - expected) < 1) return;
      // At the end of what was there when we followed it, and more was drawn since: the observer
      // below follows that next. A slow machine tells of a one-pixel shift only now, which is not
      // the person leaving the end.
      if (
        following() &&
        expected !== null &&
        scroller.scrollHeight > programmaticHeight.current &&
        programmaticHeight.current - scroller.scrollTop - scroller.clientHeight < 120
      )
        return;
      // The same where less is drawn than then (the newest page alone, read again): that alone
      // moves the view, to the very top if it is short for a moment.
      if (following() && expected !== null && scroller.scrollHeight < programmaticHeight.current)
        return;
      programmaticTop.current = null;
      // The person scrolls on their own: their position is theirs again.
      scrolledByPerson.current = true;
      follow.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
      stayed.current = false;
      if (follow.current) setNewBelow(false);
      if (following()) anchor.current = null;
      else keepPosition();
      reachTop();
    };
    const readBack = () => {
      programmaticTop.current = null;
      stayed.current = false;
      follow.current = false;
      scrolledByPerson.current = true;
      keepPosition();
      // A short/filtered page cannot emit a scroll event, but upward input still reads back.
      reachTop();
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) readBack();
    };
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, [contenteditable="true"]')) return;
      if (
        ['ArrowUp', 'PageUp', 'Home'].includes(event.key) ||
        (event.key === ' ' && event.shiftKey)
      )
        readBack();
    };
    const onTouch = () => {
      programmaticTop.current = null;
      stayed.current = false;
      follow.current = false;
    };
    scroller.addEventListener('scroll', onScroll);
    scroller.addEventListener('wheel', onWheel as EventListener, { passive: true });
    scroller.addEventListener('keydown', onKey as EventListener);
    scroller.addEventListener('touchstart', onTouch, { passive: true });
    const observer = new ResizeObserver(() => {
      if (following()) scrollBottom();
    });
    observer.observe(scroller);
    // Context cards above the conversation mount asynchronously; follow them too.
    const observeChildren = () => {
      for (const child of Array.from(scroller.children)) observer.observe(child);
    };
    observeChildren();
    const mutations = new MutationObserver(observeChildren);
    mutations.observe(scroller, { childList: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel as EventListener);
      scroller.removeEventListener('keydown', onKey as EventListener);
      scroller.removeEventListener('touchstart', onTouch);
      observer.disconnect();
      mutations.disconnect();
    };
  }, []);
  const drawnLast = useRef<string | null>(null);
  useEffect(() => {
    // Opened at a found match: what is below it is not new.
    const opening = drawnLast.current === null;
    drawnLast.current = last;
    if (pending.current) return;
    const raf = requestAnimationFrame(() => {
      if (following()) scrollBottom();
      else if (!opening) setNewBelow(true);
    });
    return () => cancelAnimationFrame(raf);
  }, [last]);
  // Opening a bookmark: once its message is loaded, it is shown (all kinds, its work group
  // open, enough older ones listed) and brought into view, marked for a moment. Until then
  // nothing else moves the reading position.
  const pending = useRef<{ eventId: string; at: number } | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const drawnFilter = useRef(filter);
  useEffect(() => {
    const changed = drawnFilter.current !== filter;
    drawnFilter.current = filter;
    if (pending.current) return;
    const raf = requestAnimationFrame(() => {
      if (changed || !holding.current) scrollBottom();
    });
    return () => cancelAnimationFrame(raf);
  }, [filter]);
  const marks = useMemo(() => new Set(bookmarked), [bookmarked]);
  useEffect(() => {
    // Done elsewhere or given up (its page could not be read): nothing waits any more.
    if (!focus) {
      pending.current = null;
      return;
    }
    pending.current = { eventId: focus.eventId, at: focus.at };
    follow.current = false;
    setNewBelow(false);
    setFilter('all');
  }, [focus?.key]);
  useEffect(() => {
    const want = pending.current;
    // Only once the page reaching back to it is in: what the card holds before may be dropped
    // by the newest page arriving after it.
    if (!want || filter !== 'all' || !focus?.ready) return;
    const exact = events.find((e) => e.id === want.eventId);
    // Re-read under another id, or gone from the record: near its time once the reached page
    // is in, without marking another message as it.
    const target = exact ?? events.find((e) => e.at >= want.at);
    if (!target) {
      pending.current = null;
      notify(t.conversation.bookmarkMissing);
      onFocused?.();
      return;
    }
    if (conversationKind(target) === 'work' && !tools) return setTools(true);
    if (conversationKind(target) === 'progress' && hideProgress && onShowProgress)
      return onShowProgress();
    const index = groups.findIndex((g) => g.events.some((e) => e.id === target.id));
    if (index < 0) return;
    if (groups.length - index > count) return setCount(groups.length - index + 4);
    const raf = requestAnimationFrame(() => {
      const el = root.current?.querySelector<HTMLElement>(
        `[data-event-id="${CSS.escape(target.id)}"]`,
      );
      if (!el || pending.current !== want) return;
      pending.current = null;
      const group = el.closest('details');
      if (group) group.open = true;
      follow.current = false;
      anchor.current = null;
      el.scrollIntoView({ block: 'center' });
      programmaticTop.current = root.current?.closest('.inspector-scroll')?.scrollTop ?? null;
      setNewBelow(false);
      if (exact) setFocused(target.id);
      else notify(t.conversation.bookmarkNear);
      onFocused?.();
    });
    return () => cancelAnimationFrame(raf);
  }, [events, groups, count, tools, hideProgress, filter, focus?.ready, focus?.key]);
  useEffect(() => {
    if (!focused) return;
    const timer = setTimeout(() => setFocused(null), 2400);
    return () => clearTimeout(timer);
  }, [focused]);
  // Finding words (#576): all the conversation shows, also what its button, a fold or a folded
  // group keeps out of sight, the reply being written and what was just sent.
  const finding = !!find;
  const entries = useMemo(
    () =>
      finding
        ? [
            ...findEntries(groups, keyOf),
            ...bubbles.map((b) => ({ key: b.key, id: b.key, at: b.at, lead: [], body: b.text })),
            ...(filter === 'all' ? sent : [])
              .filter((p) => p.text)
              .map((p) => ({ key: p.id, id: p.id, at: p.at, lead: [p.text], body: '' })),
          ]
        : NO_ENTRIES,
    [finding, groups, bubbles, filter, sent],
  );
  const messageOf = (id: string) =>
    root.current?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(id)}"]`);
  /** The match to bring into view, until its message is drawn and open. */
  const landing = useRef<{ spot: FindSpot; words: string } | null>(null);
  /** The match last brought into view, while it is the current one. */
  const landed = useRef<{ spot: FindSpot; words: string } | null>(null);
  /**
   * What finding opened to show its match, to fold again once it goes on to another: a message
   * (and the person's own toggle before that), a group of folded work. Toggled by the person
   * since, it is theirs.
   */
  const opened = useRef<{ key: string; was: boolean | undefined; el: Element } | null>(null);
  const openedGroup = useRef<HTMLDetailsElement | null>(null);
  const toggleByHand = (key: string, open: boolean) => {
    if (opened.current?.key === key) opened.current = null;
    toggleMessage(key, open);
  };
  /** Folds what was opened for the match before, opens `key`; the kept place stays. */
  const openFor = (key: string, el: Element | null) => {
    const left = opened.current?.key === key ? null : opened.current;
    const was = expanded.get(key);
    if (left) opened.current = null;
    if (el) opened.current = { key, was, el };
    refolding.current = true;
    setExpanded((old) => {
      const next = new Map(old);
      if (left?.was !== undefined) next.set(left.key, left.was);
      else if (left) next.delete(left.key);
      if (el) next.set(key, true);
      return next;
    });
  };
  const settle = () => {
    const scroller = root.current?.closest('.inspector-scroll');
    const want = landing.current;
    if (!want || !scroller) return;
    const { spot, words } = want;
    const id = entries.find((e) => e.key === spot.key)?.id;
    if (id === undefined) return void (landing.current = null);
    const reach = reachOf(spot.key);
    if (reach > count) return setCount(reach + 4);
    const el = messageOf(id);
    const text = el?.querySelector('.message-text');
    if (!el || !text) return;
    const own = el.closest<HTMLElement>('[data-group-id]');
    const keep = () => {
      anchor.current = own && {
        id: own.dataset.groupId!,
        top: own.getBoundingClientRect().top,
      };
    };
    const group = el.closest('details');
    if (openedGroup.current && openedGroup.current !== group) {
      keep();
      openedGroup.current.open = false;
      openedGroup.current = null;
      restorePosition();
    }
    if (group && !group.open) {
      group.open = true;
      openedGroup.current = group;
    }
    const drawn = drawnMatches(text, words)[spot.n];
    const range = drawn && liveRange(drawn);
    // Behind "show more", or past the lines an agent's one line keeps: opened.
    const folded = el.querySelector('.message-expand[aria-expanded="false"]');
    const line = range?.startContainer.parentElement?.closest('.message-agent-line');
    const cut =
      !!line && range!.getBoundingClientRect().bottom > line.getBoundingClientRect().bottom + 1;
    const open = ((!!folded && !range) || cut) && !expanded.get(spot.key);
    if (open || (opened.current && opened.current.key !== spot.key)) {
      keep();
      return openFor(spot.key, open ? el : null);
    }
    landing.current = null;
    landed.current = want;
    if (!holding.current) stayed.current = follow.current;
    holding.current = true;
    follow.current = false;
    if (range) showAcross(range, scroller);
    const at = (range ?? el).getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    const cover = root.current!.querySelector('.conversation-sticky')?.getBoundingClientRect();
    const top = Math.max(view.top, cover?.bottom ?? 0) + 8;
    const bottom = view.bottom - FIND_FOOT;
    if (at.top < top || at.bottom > bottom) {
      const room = Math.max(0, bottom - top - at.height) / 2;
      moveScroll(scroller, scroller.scrollTop + at.top - top - room);
      stayed.current = false;
      // Being taken there is not scrolling there: it reads no earlier page by itself.
      scrolledByPerson.current = false;
    }
    keep();
  };
  useLayoutEffect(settle);
  /**
   * The newest message reads open (or keeps a longer preview) only until the next one arrives: it
   * does not fold over the match gone to then. Folded by hand, it stays folded.
   */
  const unfold = () => {
    if (!landed.current) return false;
    const { spot, words } = landed.current;
    const id = entries.find((e) => e.key === spot.key)?.id;
    if (id === undefined || expanded.has(spot.key)) return false;
    const el = messageOf(id);
    const text = el?.querySelector('.message-text');
    if (!text || !el!.querySelector('.message-expand[aria-expanded="false"]')) return false;
    if (drawnMatches(text, words)[spot.n]) return false;
    openFor(spot.key, el!);
    return true;
  };
  const hold = (spot: FindSpot | null) => {
    current.current = spot;
    if (!sameSpot(landed.current?.spot ?? null, spot)) landed.current = null;
    const reach = reachOf(spot?.key);
    if (reach <= count) return;
    // Drawn above what is being read, which stays where it is.
    if (!anchor.current && !following()) keepPosition();
    setCount(reach);
  };
  const land = (spot: FindSpot, words: string) => {
    current.current = spot;
    landing.current = { spot, words };
    settle();
  };
  /** Finding lets go: the end is followed again if the reader is there, or never left it. */
  const release = () => {
    landing.current = null;
    landed.current = null;
    current.current = null;
    if (!holding.current) return;
    holding.current = false;
    const scroller = root.current?.closest('.inspector-scroll');
    if (!scroller) return;
    follow.current =
      stayed.current || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
    if (!follow.current) return;
    anchor.current = null;
    setNewBelow(false);
    scrollBottom();
  };
  // The row takes its room at the top without moving what is being read.
  const sticky = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = sticky.current;
    const scroller = root.current?.closest('.inspector-scroll');
    if (!finding || !el || !scroller) return;
    let height = 0;
    const make = (next: number) => {
      if (next === height) return;
      // A kept place is measured, not added to: the same commit may have restored it already.
      if (anchor.current && !following()) restorePosition();
      else {
        moveScroll(scroller, scroller.scrollTop + next - height);
        if (!following()) keepPosition();
      }
      height = next;
    };
    make(el.offsetHeight);
    const watch = new ResizeObserver(() => make(el.offsetHeight));
    watch.observe(el);
    return () => {
      watch.disconnect();
      make(0);
      const at = current.current;
      release();
      // Closed at its match, or with it still in sight, what finding opened is being read; out of
      // sight and with no match left, it folds.
      const view = scroller.getBoundingClientRect();
      const left = (el?: Element | null) => {
        const place = el?.getBoundingClientRect();
        return !at && !!place && (place.bottom <= view.top || place.top >= view.bottom);
      };
      if (left(openedGroup.current)) {
        if (!following()) keepPosition();
        openedGroup.current!.open = false;
        restorePosition();
      }
      if (left(opened.current?.el)) {
        if (!following()) keepPosition();
        openFor('', null);
      }
      opened.current = null;
      openedGroup.current = null;
    };
  }, [finding]);
  const markOf = (e: OfficeEvent) => ({
    marked: marks.has(e.id),
    onMark: onBookmark && ((on: boolean) => onBookmark(e.id, on)),
    focused: focused === e.id,
    ...(selection && {
      onStartHere: () => selection.onRange(startRange(e.id)),
      onMenu: (at: { x: number; y: number }) => setMenu({ ...at, event: e }),
      pick: range
        ? {
            picked: pickedIds.has(e.id),
            start: range.start === e.id,
            onPick: () => selection.onRange(pickInRange(range, e.id)),
          }
        : undefined,
    }),
  });
  const copyMessage = (text: string) =>
    writeClipboard(text)
      .then(() => notify(t.conversation.copied))
      .catch(() => notify(t.conversation.copyFailed));
  return (
    <div
      className={`conversation${range ? ' is-selecting' : ''}`}
      ref={root}
      onClick={(e) => {
        const toggle = (e.target as HTMLElement).closest('.message-expand, summary');
        if (toggle) follow.current = false;
        if (toggle && openedGroup.current === toggle.parentElement) openedGroup.current = null;
      }}
    >
      {/* One sticky block: the folded filters and, opened, the filters themselves. */}
      <div
        ref={sticky}
        className={`${compact ? 'conversation-sticky' : 'conversation-filters-block'}${finding ? ' is-finding' : ''}`}
      >
        {find && (
          <ConversationFind
            entries={entries}
            paths={!api.openFile || isRemoteId(session.id)}
            asked={find.asked}
            older={older}
            oldest={session.events[0]?.id}
            view={view}
            findOlder={find.older}
            entriesOf={(page) =>
              findEntries(
                conversationGroups(
                  loadedConversation(page.events, page.notices ?? [], {
                    provider: session.provider,
                    older: page.olderEvents,
                  }),
                  view,
                ),
              )
            }
            notify={notify}
            onLand={land}
            onHold={hold}
            onRelease={release}
            onClose={find.onClose}
          />
        )}
        {(!compact || filtersOpen) && (
          <div className="conversation-toolbar">
            <div
              className="conversation-filters"
              role="group"
              aria-label={t.conversation.filtersLabel}
            >
              {(
                [
                  'all',
                  'request',
                  'progress',
                  'reply',
                  ...(counts.message ? ['message'] : []),
                  ...(counts.agent ? ['agent'] : []),
                ] as ConversationFilter[]
              ).map((kind) => (
                <button
                  key={kind}
                  aria-pressed={filter === kind}
                  className={filter === kind ? 'active' : ''}
                  onClick={() => {
                    followEnd();
                    setCount(24);
                    // A fresh filter starts at the newest again: no reading back until scrolled.
                    scrolledByPerson.current = false;
                    setFilter(kind);
                  }}
                >
                  {kind === 'all' ? t.conversation.all : CONVERSATION_LABELS[kind]}
                  <span>
                    {kind === 'all'
                      ? events.filter((e) => conversationKind(e) !== 'work').length
                      : counts[kind]}
                  </span>
                </button>
              ))}
            </div>
            <label className="conversation-tools-toggle">
              <input
                type="checkbox"
                checked={tools}
                disabled={filter !== 'all'}
                onChange={(e) => setTools(e.target.checked)}
              />
              {t.conversation.includeTools}
              <span>{counts.work}</span>
            </label>
          </div>
        )}
      </div>
      {hideProgress && filter === 'all' && counts.progress > 0 && (
        <p className="conversation-hidden-note">
          {t.inspector.card.progressHidden(counts.progress)}
        </p>
      )}
      {!compact && (
        <div className="conversation-range">
          <Clock3 size={12} />
          {session.partial ? t.conversation.rangePartial : t.conversation.rangeFull}
          <span>{t.conversation.readOnly}</span>
        </div>
      )}
      {(groups.length > count || older) && (
        <button
          ref={olderButton}
          className="older-messages"
          disabled={loadingOlder}
          onClick={showOlder}
        >
          {loadingOlder
            ? t.conversation.loadingOlder
            : groups.length > count
              ? t.conversation.older(Math.min(24, groups.length - count))
              : t.conversation.loadOlder}
        </button>
      )}
      {rows.map((g) => (
        <Fragment key={keyOf(g.id)}>
          {runs.get(g.id)?.pause != null && (
            <div className="conversation-pause">
              <time title={date(runs.get(g.id)!.pause!)}>{pauseLabel(runs.get(g.id)!.pause!)}</time>
            </div>
          )}
          {g.work ? (
            <details
              className={`work-group${g.events.some((e) => pickedIds.has(e.id)) ? ' has-picked' : ''}`}
              key={g.id}
              data-group-id={g.id}
            >
              <summary>
                <Terminal size={14} />
                <span>
                  {g.events.find((e) => e.kind === 'tool')?.tool?.replace(/^.*__/, '') ||
                    t.conversation.workLog}
                </span>
                <small>{t.conversation.entries(g.events.length)}</small>
                <ChevronDown size={13} />
              </summary>
              <div>
                {g.events.map((e, i) => (
                  <Message
                    event={e}
                    speakers={speakers}
                    notify={notify}
                    key={e.id + i}
                    expanded={expanded.get(e.id)}
                    onExpand={(open) => toggleByHand(e.id, open)}
                    {...markOf(e)}
                  />
                ))}
              </div>
            </details>
          ) : (
            <Message
              key="message"
              event={g.events[0]}
              speakers={speakers}
              notify={notify}
              // Read while it was written: open as it was until something newer is recorded.
              expanded={
                expanded.get(keyOf(g.id)) ??
                (g.writing || (g.id === latestId && liveKeys.current.has(g.id)) || undefined)
              }
              onExpand={(open) => toggleByHand(keyOf(g.id), open)}
              latest={g.events[0].id === latestId}
              openLatest={openLatest}
              group={keyOf(g.id)}
              continued={runs.get(g.id)?.continued && !liveKeys.current.has(g.id)}
              writing={g.writing}
              {...(!g.writing && markOf(g.events[0]))}
            />
          )}
          {chipRow(g.id)}
        </Fragment>
      ))}
      {chipRow(CHIPS_AT_END)}
      {!groups.length && !bubbles.length && (
        <div className="empty-small">
          <MessageSquare size={26} />
          <p>
            {filter === 'all'
              ? t.conversation.empty
              : t.conversation.emptyFiltered(CONVERSATION_LABELS[filter])}
          </p>
          {filter === 'reply' && <small>{t.conversation.replyHint}</small>}
        </div>
      )}
      {filter === 'all' &&
        sent.map((p) => (
          <article
            key={p.id}
            className="conversation-message message-user message-pending"
            data-message-category="request"
            data-event-id={p.id}
          >
            <div className="message-meta">
              <span>{t.conversation.you}</span>
              <small>{p.unrecorded ? t.conversation.sentUnrecorded : t.conversation.pending}</small>
              {onDismissSent && (
                <button
                  aria-label={t.conversation.hideSent}
                  title={t.conversation.hideSentHint}
                  onClick={() => onDismissSent(p.id)}
                >
                  ×
                </button>
              )}
            </div>
            <div className="message-bubble">
              <div className="message-text">
                {p.text && <p>{p.text}</p>}
                {p.restored && <p>{t.conversation.restoredSend}</p>}
                {!!p.images && (
                  <p className="message-pending-images">{t.conversation.pendingImages(p.images)}</p>
                )}
              </div>
            </div>
          </article>
        ))}
      <div className="conversation-end" ref={bottom}>
        {['work', 'think'].includes(session.status) ? (
          <>
            <span className="typing-dots">
              <i />
              <i />
              <i />
            </span>{' '}
            {t.conversation.working}
          </>
        ) : (
          <>
            {t.conversation.lastEntry} · {time(session.updatedAt)}
          </>
        )}
      </div>
      {(newBelow || newer) && (
        <button
          className="new-messages"
          onClick={() => {
            toNewest();
            scrollBottom();
          }}
        >
          {t.conversation.newEntries} <ArrowDown size={14} />
        </button>
      )}
      {menu && selection && (
        <BubbleMenu at={menu} label={t.conversation.share.menuLabel} onClose={closeMenu}>
          {(close) => (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  close();
                  selection.onRange(startRange(menu.event.id));
                }}
              >
                {t.conversation.share.startHere}
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  close();
                  void copyMessage(menu.event.text);
                }}
              >
                {t.conversation.copyMessage}
              </button>
            </>
          )}
        </BubbleMenu>
      )}
    </div>
  );
}
