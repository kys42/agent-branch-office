import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { LoaderCircle } from 'lucide-react';
import { clearMarks, drawnMatches, markMatches } from '../lib/find-marks';
import { markdownText } from '../lib/markdown-text';
import { useI18n } from '../lib/i18n';
import { isMac } from '../lib/platform';
import {
  FindIndex,
  findStepKey,
  holdSpot,
  matchCount,
  newestSpot,
  olderSpot,
  retypedSpot,
  sameSpot,
  spotIndex,
  stepSpot,
  type BackResult,
  type FindEntry,
  type FindHit,
  type FindSpot,
} from '../shared/conversation-find';
import { searchNorm } from '../shared/search-match';
import type { SessionDetail } from '../shared/types';
import { intlLocale } from '../shared/i18n';
import { FindBar } from './FindBar';

/** A pause this long after the last key looks the words up. */
const TYPING_PAUSE = 120;
/** Reading the messages takes turns this long, so typing and scrolling go on between them. */
const READ_TURN = 8;
const NONE: FindHit[] = [];
/** The words last looked for in this window: the row opens on them, selected. */
let lastWords = '';

/**
 * The find row of a card's conversation (#576): every message the conversation shows is searched
 * as its bubble reads, folded ones too; the matches on screen are marked and the current one is
 * brought into view by the conversation (`onLand`). The current match stays itself while the
 * conversation goes on. Earlier messages not loaded yet are read only when asked for
 * (`findOlder`). Typing draws this row alone, never the messages.
 */
export function ConversationFind({
  entries,
  paths,
  asked,
  older,
  findOlder,
  entriesOf,
  notify,
  onLand,
  onRelease,
  onClose,
}: {
  entries: FindEntry[];
  /** File links show their path beside the label (`markdownText`). */
  paths: boolean;
  /** Changes each time ⌘F asks for the row: the words are selected again. */
  asked: number;
  /** Earlier messages wait to be read. */
  older: boolean;
  findOlder?: (
    holds: (page: SessionDetail) => Promise<boolean>,
    signal: AbortSignal,
  ) => Promise<BackResult>;
  /** A page of earlier messages as this conversation would show it. */
  entriesOf: (page: SessionDetail) => FindEntry[];
  notify: (message: string) => void;
  /** Brings a match into view: its message drawn and opened where folded. */
  onLand: (spot: FindSpot, words: string) => void;
  /** No current match any more: the conversation follows new messages as before. */
  onRelease: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const f = t.conversation.find;
  const bar = t.shell.view;
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(lastWords);
  const [query, setQuery] = useState(text);
  const words = searchNorm(query);
  const [index] = useState(() => new FindIndex((body) => markdownText(body, { paths })));
  const [turn, nextTurn] = useReducer((n: number) => n + 1, 0);
  const { hits, done } = useMemo(() => {
    const done = index.readSome(entries, READ_TURN);
    if (done) index.tidy(entries);
    return { hits: words ? index.hits(entries, words) : NONE, done };
  }, [index, entries, words, turn]);
  useEffect(() => {
    if (done) return;
    const timer = setTimeout(nextTurn, 0);
    return () => clearTimeout(timer);
  }, [done, turn, entries]);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [asked]);
  useEffect(() => {
    lastWords = text;
    if (text === query) return;
    if (!text.trim()) return setQuery(text);
    const timer = setTimeout(() => setQuery(text), TYPING_PAUSE);
    return () => clearTimeout(timer);
  }, [text, query]);

  // Where finding is in the messages not loaded yet: reading them, or how that ended.
  const [back, setBack] = useState<BackResult | 'reading' | null>(null);
  const reading = useRef<AbortController | null>(null);
  const stopReading = () => {
    reading.current?.abort();
    reading.current = null;
    setBack(null);
  };
  // Other words, or the row closed: what was being read is no longer wanted.
  useEffect(() => stopReading, [words]);

  const [spot, setSpot] = useState<FindSpot | null>(null);
  /** The words the current match is of. */
  const spotWords = useRef('');
  /** The words are new and none of their matches was gone to yet. */
  const due = useRef(false);
  /** The match above which earlier messages were found to hold the words, until they show. */
  const above = useRef<FindSpot | null>(null);
  const land = (to: FindSpot) => {
    if (!sameSpot(to, spot)) setSpot(to);
    onLand(to, words);
  };
  useLayoutEffect(() => {
    const was = spotWords.current;
    if (was !== words) {
      spotWords.current = words;
      due.current = !!words;
      above.current = null;
    }
    if (!hits.length) {
      if (spot) {
        setSpot(null);
        onRelease();
      }
      // Nothing to go to: a match arriving later is counted, but never moves the reader.
      if (done) due.current = false;
      return;
    }
    if (above.current) {
      const to = olderSpot(hits, above.current);
      if (to) {
        above.current = null;
        return land(to);
      }
    }
    if (due.current) {
      due.current = false;
      const from = entries.find((e) => e.key === spot?.key);
      return land(
        retypedSpot(hits, was === words ? null : spot, {
          lines: from ? index.lines(from) : [],
          was,
          words,
        })!,
      );
    }
    const held = spot ? holdSpot(hits, spot) : newestSpot(hits);
    if (!sameSpot(held, spot)) setSpot(held);
  }, [hits, done, words]);

  // Marks follow what is drawn: a message opened, one still being written, a page added.
  const mark = useEffectEvent(() => {
    const conversation = row.current?.closest('.conversation');
    if (!conversation) return;
    const found = new Set(hits.map((h) => h.key));
    const ids = new Map(entries.filter((e) => found.has(e.key)).map((e) => [e.id, e.key]));
    const all: StaticRange[] = [];
    let current: StaticRange | undefined;
    for (const el of conversation.querySelectorAll<HTMLElement>('[data-event-id]')) {
      const key = ids.get(el.dataset.eventId!);
      const box = key !== undefined && el.querySelector('.message-text');
      if (!box) continue;
      ids.delete(el.dataset.eventId!);
      const ranges = drawnMatches(box, words);
      if (key === spot?.key) current = ranges[spot.n];
      for (const range of ranges) all.push(range);
    }
    markMatches(all, current);
  });
  useLayoutEffect(() => mark(), [hits, spot]);
  useLayoutEffect(() => {
    const own = row.current;
    const conversation = own?.closest('.conversation');
    if (!own || !conversation) return;
    const watch = new MutationObserver((changes) => {
      if (changes.some((c) => !own.contains(c.target))) mark();
    });
    watch.observe(conversation, { childList: true, characterData: true, subtree: true });
    return () => {
      watch.disconnect();
      clearMarks();
    };
  }, []);

  const ended = typeof back === 'object' && back?.result === 'end';
  const canLookBack = older && !!findOlder && !ended && !!words;
  const lookBack = async () => {
    if (!findOlder || !words || back === 'reading') return;
    const run = new AbortController();
    reading.current = run;
    setBack('reading');
    input.current?.focus();
    // Every match of theirs is above the oldest one here.
    const from = { key: hits[0]?.key ?? '', at: hits[0]?.at ?? Infinity, n: 0 };
    const holds = async (page: SessionDetail) => {
      const earlier = entriesOf(page);
      while (!index.readSome(earlier, READ_TURN)) {
        await new Promise((next) => setTimeout(next, 0));
        if (run.signal.aborted) return false;
      }
      if (!index.hits(earlier, words).length) return false;
      above.current = from;
      return true;
    };
    try {
      const result = await findOlder(holds, run.signal);
      if (!run.signal.aborted) setBack(result.result === 'found' ? null : result);
    } catch (e) {
      if (run.signal.aborted) return;
      setBack(null);
      notify((e as Error).message);
    }
  };
  const step = (dir: 1 | -1) => {
    // Pressed before the words were looked up: that goes to a match by itself.
    if (text !== query) return setQuery(text);
    if (back === 'reading' || !words) return;
    above.current = null;
    let all = hits;
    if (!done) {
      // Which match comes next is only known once every message is read.
      index.readSome(entries, Infinity);
      all = index.hits(entries, words);
      nextTurn();
    }
    const next = stepSpot(all, spot, dir);
    // Past the oldest one (or none at all): the messages before the loaded ones come first.
    if ((!next || (next.wrapped && dir < 0)) && canLookBack) return void lookBack();
    if (next) land(next.spot);
  };
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented) return;
    const at = e.target instanceof Element ? e.target : null;
    // A terminal's keys are its own (Ctrl+G rings there).
    if (at?.closest('.mini-shell, [role="menu"]') || document.querySelector('[role="dialog"]'))
      return;
    const dir = findStepKey(e, isMac);
    if (dir) {
      e.preventDefault();
      return step(dir);
    }
    // Esc in a text box leaves that box first (the row's own box closes the row, FindBar).
    if (e.key !== 'Escape' || at?.closest('input, textarea, select, [contenteditable="true"]'))
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onClose();
  });
  useEffect(() => {
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const total = matchCount(hits);
  const chars = (n: number) => n.toLocaleString(intlLocale());
  const keys = isMac ? { next: '⌘G', prev: '⇧⌘G' } : { next: 'Ctrl+G', prev: 'Ctrl+Shift+G' };
  return (
    <div className="term-find conversation-find" role="search" ref={row}>
      <div className="conversation-find-row">
        <FindBar
          inputRef={input}
          value={text}
          onChange={setText}
          onStep={(backward) => step(backward ? -1 : 1)}
          onClose={onClose}
          label={f.label}
          placeholder={f.label}
          count={
            !words
              ? ''
              : total
                ? bar.matches(spotIndex(hits, spot), total)
                : done
                  ? bar.noMatch
                  : ''
          }
          names={{ prev: f.prev(keys.prev), next: f.next(keys.next), close: bar.findClose }}
        />
      </div>
      {!!words && older && !!findOlder && (
        <div className="conversation-find-back" role="status">
          {back === 'reading' ? (
            <>
              <LoaderCircle size={12} className="now-spin" aria-hidden />
              <span>{f.reading}</span>
              <button type="button" onClick={stopReading}>
                {f.stop}
              </button>
            </>
          ) : ended ? (
            <span>{f.end}</span>
          ) : (
            <>
              {back?.result === 'more' && <span>{f.notIn(chars(back.read))}</span>}
              <button type="button" onClick={() => void lookBack()}>
                {back?.result === 'more' ? f.goOn : f.older}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
